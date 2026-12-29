/**
 * What happens after a valve is tapped in HomeKit.
 *
 * The command is sent a moment later, when HomeKit already has its answer. So
 * every zone has to be sent, and when that does not work the tile has to go back
 * and the log has to say so: it is about water that runs, or does not.
 */
import { EventEmitter } from 'node:events'

import * as hap from '@homebridge/hap-nodejs'
import { RainBirdService } from 'rainbird'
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
    deactivateAllZones: vi.fn(() => {
      zones.forEach(zone => Object.assign(zone, { active: false, queued: false }))
    }),
    stopIrrigation: vi.fn(async () => {}),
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
    /** The main on/off of the irrigation system */
    main: system.getService(hap.Service.IrrigationSystem).getCharacteristic(Active),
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

describe('a valve command that does not work', () => {
  const errors = (log: any) => log.error.mock.calls.map(([, message]: string[]) => message)
  const failLog = (rainbird: ReturnType<typeof makeRainbird>, message: string) => rainbird.emit('log', { level: 'warn', message })

  /** Taps a valve and lets the command go out */
  async function tap(valve: any, value: number) {
    await valve.handleSetRequest(value)
    await vi.advanceTimersByTimeAsync(200)
  }

  function running(rainbird: ReturnType<typeof makeRainbird>, zone: number) {
    Object.assign(rainbird.state.get(zone)!, { active: true, running: true })
    rainbird.emit('status')
  }

  it.each(['systemValve', 'zoneValve'] as const)('turns the %s back off when the zone in the queue does not start', async (which) => {
    const rainbird = makeRainbird()
    const { log, systemValve, zoneValve } = setUp(rainbird)
    const valve = which === 'zoneValve'
      ? zoneValve
      : systemValve(1)

    await tap(valve, 1)
    failLog(rainbird, 'Zone 11: Failed to start [Error: offline]') // another zone
    expect(valve.value).toBe(1)
    failLog(rainbird, 'Zone 1: Failed to start [Error: offline]')
    await vi.advanceTimersByTimeAsync(0)

    expect(valve.value).toBe(0)
    expect(errors(log)).toEqual([
      expect.stringContaining('Zone 1 could not be turned on'),
    ])
    // Not left as waiting in the library, which a later status would bring back
    rainbird.emit('status')
    expect(valve.value).toBe(0)
  })

  it('turns the valve back off when the controller does not take a stacked zone', async () => {
    const rainbird = makeRainbird()
    const { log, systemValve } = setUp(rainbird, true)
    rainbird.stackRunZone.mockImplementation(async () => {
      failLog(rainbird, 'Failed to stack run zone 2: offline')
    })

    await tap(systemValve(2), 1)

    expect(systemValve(2).value).toBe(0)
    expect(errors(log)).toEqual([
      expect.stringContaining('Zone 2 could not be turned on'),
    ])
  })

  it.each(['systemValve', 'zoneValve'] as const)('turns the %s back on when the zone was not stopped', async (which) => {
    const rainbird = makeRainbird()
    const { log, systemValve, zoneValve } = setUp(rainbird)
    const valve = which === 'zoneValve'
      ? zoneValve
      : systemValve(1)
    running(rainbird, 1)
    rainbird.deactivateZone.mockImplementationOnce(async (zone: number) => {
      rainbird.state.get(zone)!.active = false // as the library does, before it sends anything
      throw new Error('refused')
    })

    await tap(valve, 0)

    expect(valve.value).toBe(1)
    expect(errors(log)).toEqual(['Zone 1 could not be turned off: refused'])
    expect(rainbird.refreshStatus).toHaveBeenCalled()
  })

  it('turns the valve back on when the controller does not answer, and sends the stop only once', async () => {
    const rainbird = makeRainbird()
    const { log, systemValve } = setUp(rainbird)
    const valve = systemValve(1)
    running(rainbird, 1)
    let answer!: () => void
    rainbird.deactivateZone.mockImplementation((zone: number) => {
      rainbird.state.get(zone)!.active = false
      return new Promise<void>(resolve => answer = resolve)
    })

    await tap(valve, 0)
    expect(valve.value).toBe(0)
    expect(errors(log)).toEqual([])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(valve.value).toBe(1)
    expect(errors(log)).toEqual([
      expect.stringContaining('Zone 1 could not be turned off'),
    ])

    await tap(valve, 0)
    expect(rainbird.deactivateZone).toHaveBeenCalledTimes(1)
    answer()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(valve.value).toBe(0)
    expect(errors(log)).toHaveLength(1)

    // Once it is confirmed, the next stop is a new one
    running(rainbird, 1)
    await tap(valve, 0)
    expect(rainbird.deactivateZone).toHaveBeenCalledTimes(2)
  })

  it('says nothing about a zone that was turned off again before it started', async () => {
    const rainbird = makeRainbird()
    const { log, systemValve } = setUp(rainbird)

    await tap(systemValve(1), 1)
    await tap(systemValve(1), 0)
    failLog(rainbird, 'Zone 1: Failed to start [Error: offline]')
    await vi.advanceTimersByTimeAsync(0)

    expect(errors(log)).toEqual([])
    expect(systemValve(1).value).toBe(0)
  })

  // The library only logs a failed start, so a new version with another text would hide it again
  it.each([false, true])('is noticed with the real library (stacked: %s)', async (stacked) => {
    const rainbird: any = new RainBirdService({
      address: '10.0.0.1',
      password: 'x',
      refreshRate: 0,
      showRequestResponse: false,
      syncTime: false,
    })
    rainbird._metadata = {
      model: 'ESP-Me',
      serialNumber: 'a1b2',
      version: '2.9',
      zones: [1],
    }
    rainbird._zones = {
      1: {
        active: false,
        queued: false,
        running: false,
        remainingDuration: 0,
      },
    }
    const offline = async () => {
      throw new Error('offline')
    }
    rainbird._client = { getProgramZoneState: offline, stackRunZone: offline }
    const { log, systemValve } = setUp(rainbird, stacked)

    await tap(systemValve(1), 1)

    expect(systemValve(1).value).toBe(0)
    expect(rainbird.isActive(1)).toBe(false)
    expect(errors(log)).toEqual([
      expect.stringContaining('Zone 1 could not be turned on'),
    ])
  })
})

describe('turning the whole irrigation system off', () => {
  const errors = (log: any) => log.error.mock.calls.map(([, message]: string[]) => message)

  /** Zone 1 runs and zone 2 waits for it */
  function watering() {
    const rainbird = makeRainbird()
    const parts = setUp(rainbird)
    Object.assign(rainbird.state.get(1)!, { active: true, running: true })
    rainbird.state.get(2)!.queued = true
    rainbird.emit('status')
    return { rainbird, ...parts }
  }

  it('stops all watering, also the zones that still wait', async () => {
    const { rainbird, log, main, systemValve } = watering()
    rainbird.stopIrrigation.mockImplementation(async () => {
      rainbird.state.get(1)!.running = false
      rainbird.emit('status')
    })

    await main.handleSetRequest(0)
    await vi.advanceTimersByTimeAsync(200)

    expect(rainbird.stopIrrigation).toHaveBeenCalledTimes(1)
    expect(rainbird.isActive()).toBe(false)
    expect(systemValve(1).value).toBe(0)
    expect(systemValve(2).value).toBe(0)
    expect(errors(log)).toEqual([])
  })

  it('goes out after a zone that was tapped just before', async () => {
    const rainbird = makeRainbird()
    const { main, systemValve } = setUp(rainbird)

    await systemValve(1).handleSetRequest(1)
    await vi.advanceTimersByTimeAsync(20)
    await main.handleSetRequest(0)
    await vi.advanceTimersByTimeAsync(200)

    expect(rainbird.activateZone.mock.invocationCallOrder[0]).toBeLessThan(rainbird.stopIrrigation.mock.invocationCallOrder[0])
    expect(rainbird.isActive()).toBe(false)
  })

  it('shows and logs it when the controller refuses', async () => {
    const { rainbird, log, main, systemValve } = watering()
    rainbird.stopIrrigation.mockRejectedValueOnce(new Error('refused'))

    await main.handleSetRequest(0)
    await vi.advanceTimersByTimeAsync(200)

    expect(main.value).toBe(1)
    expect(systemValve(1).value).toBe(1)
    expect(errors(log)).toEqual(['The irrigation system could not be turned off: refused'])
    expect(rainbird.refreshStatus).toHaveBeenCalled()
  })

  it('shows and logs it when the controller does not answer, and sends the stop only once', async () => {
    const { rainbird, log, main } = watering()
    rainbird.stopIrrigation.mockImplementation(() => new Promise<void>(() => {}))

    await main.handleSetRequest(0)
    await vi.advanceTimersByTimeAsync(10_200)
    expect(main.value).toBe(1)
    expect(errors(log)).toEqual([
      expect.stringContaining('did not confirm it within 10 seconds'),
    ])

    await main.handleSetRequest(0)
    await vi.advanceTimersByTimeAsync(200)
    expect(rainbird.stopIrrigation).toHaveBeenCalledTimes(1)
  })

  it('sends nothing when it is turned on', async () => {
    const rainbird = makeRainbird()
    const { main } = setUp(rainbird)

    await main.handleSetRequest(1)
    await vi.advanceTimersByTimeAsync(200)

    expect(rainbird.stopIrrigation).not.toHaveBeenCalled()
    expect(rainbird.activateZone).not.toHaveBeenCalled()
  })
})
