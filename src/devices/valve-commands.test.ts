/**
 * What happens after a valve is tapped in HomeKit.
 *
 * The command is sent a moment later, when HomeKit already has its answer. So
 * every zone has to be sent, and when that does not work the tile has to go back
 * and the log has to say so: it is about water that runs, or does not.
 */
import { EventEmitter } from 'node:events'

import * as hap from '@homebridge/hap-nodejs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { IrrigationSystem } from './IrrigationSystem.js'
import { ZoneValve } from './ZoneValve.js'

const { Active } = hap.Characteristic
const devices: any[] = []

/** Stands in for the library, with the zone state that it keeps */
function makeRainbird() {
  const zones = new Map([1, 2, 11].map(zone => [
    zone,
    { active: false, queued: false, running: false },
  ]))
  return Object.assign(new EventEmitter(), {
    zones: [
      ...zones.keys(),
    ],
    state: zones,
    model: 'ESP-Me',
    serialNumber: 'a1b2',
    version: '2.9',
    isActive: (zone?: number) => [...zones].some(([id, { active, queued }]) => (zone ?? id) === id && (active || queued)),
    isInUse: (zone?: number) => [...zones].some(([id, { running }]) => (zone ?? id) === id && running),
    remainingDuration: () => 0,
    refreshStatus: vi.fn(),
    activateZone: vi.fn((zone: number) => {
      zones.get(zone)!.queued = true
    }),
    deactivateZone: vi.fn(async (zone: number) => {
      Object.assign(zones.get(zone)!, { active: false, queued: false })
    }),
    stackRunZone: vi.fn(async () => {}),
  })
}

function setUp(rainbird: ReturnType<typeof makeRainbird>, supportsStackRunZone = false) {
  const log: any = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    success: vi.fn(),
  }
  const platform: any = {
    api: { hap },
    log,
    config: { options: {} },
    platformLogging: 'standard',
    commands: () => [],
    supportsStackRunZone: () => supportsStackRunZone,
  }
  const device: any = { minValueRemainingDuration: 0, maxValueRemainingDuration: 3600 }
  const makeAccessory = (name: string) => Object.assign(new hap.Accessory(name, hap.uuid.generate(name)), {
    context: { zoneId: 1 } as any,
  }) as any

  const system = makeAccessory('Garden')
  devices.push(new IrrigationSystem(platform, system, device, rainbird as any))
  const zone = makeAccessory('Zone 1')
  devices.push(new ZoneValve(platform, zone, device, rainbird as any, system.context))

  return {
    log,
    /** A zone of the irrigation system */
    systemValve: (id: number) => system.getServiceById(hap.Service.Valve, `${id}`).getCharacteristic(Active),
    /** Zone 1 as an accessory of its own */
    zoneValve: zone.getService(hap.Service.Valve).getCharacteristic(Active),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  devices.splice(0).forEach(device => device.shutdown())
  vi.useRealTimers()
})

describe('valves that are tapped shortly after each other', () => {
  it('are all sent', async () => {
    const rainbird = makeRainbird()
    const { systemValve } = setUp(rainbird)

    await Promise.all([1, 2, 11].map(zone => systemValve(zone).handleSetRequest(1)))
    await vi.advanceTimersByTimeAsync(200)

    expect(rainbird.activateZone.mock.calls.map(([zone]) => zone)).toEqual([1, 2, 11])
  })

  it('send only the last of quick taps on the same zone', async () => {
    const rainbird = makeRainbird()
    const { systemValve, zoneValve } = setUp(rainbird)

    for (const valve of [
      systemValve(1),
      zoneValve,
    ]) {
      rainbird.activateZone.mockClear()
      rainbird.deactivateZone.mockClear()
      for (const value of [1, 0, 1]) {
        await valve.handleSetRequest(value)
        await vi.advanceTimersByTimeAsync(20)
      }
      await vi.advanceTimersByTimeAsync(200)

      expect(rainbird.activateZone).toHaveBeenCalledTimes(1)
      expect(rainbird.deactivateZone).not.toHaveBeenCalled()
    }
  })

  it('are sent as asked when a status update comes in between', async () => {
    const rainbird = makeRainbird()
    const { systemValve, zoneValve } = setUp(rainbird)

    for (const valve of [
      systemValve(1),
      zoneValve,
    ]) {
      rainbird.activateZone.mockClear()
      rainbird.state.get(1)!.queued = false
      await valve.handleSetRequest(1)
      rainbird.emit('status')
      await vi.advanceTimersByTimeAsync(200)

      expect(rainbird.activateZone).toHaveBeenCalledTimes(1)
      expect(rainbird.deactivateZone).not.toHaveBeenCalled()
    }
  })
})
