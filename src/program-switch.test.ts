/**
 * Turning off a program while zones wait.
 *
 * Zones that were started by hand wait in the library until the program is done. Off
 * means that no more water runs, so they must not start after it. The real library is
 * used here, as that is what keeps the zones that wait.
 */
import { Buffer } from 'node:buffer'

import * as hap from '@homebridge/hap-nodejs'
import { RainBirdService } from 'rainbird'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { IrrigationSystem } from './devices/IrrigationSystem.js'
import { ProgramSwitch } from './devices/ProgramSwitch.js'
import { RainbirdMatterPlatform } from './Platform.Matter.js'

const device: any = {
  ipaddress: '10.0.0.1',
  password: 'x',
  showProgramASwitch: true,
  showZoneValve: true,
  includeZones: '',
  minValueRemainingDuration: 0,
  maxValueRemainingDuration: 3600,
}

/** The real library with a stand-in for the controller, where a program waters zone 1 */
async function makeRainbird() {
  const rainbird: any = new RainBirdService({
    address: '10.0.0.1',
    password: 'x',
    refreshRate: 0,
    showRequestResponse: false,
    syncTime: false,
  })
  const zones = [1, 2, 3]
  rainbird._metadata = {
    model: 'ESP',
    serialNumber: 'a1b2',
    version: '2.9',
    zones,
  }
  rainbird._zones = Object.fromEntries(zones.map(zone => [
    zone,
    {
      active: false,
      queued: false,
      running: false,
      remainingDuration: 0,
    },
  ]))
  let running = 0
  /** The zones that were started one by one, so not by the program */
  const started: number[] = []
  rainbird._client = {
    async getProgramZoneState() {
      const page = Buffer.alloc(10)
      page[3] = running && 1
      page[6] = running
      page.writeUInt16BE(running && 60, 8)
      return {
        toBuffer: () => page,
      }
    },
    getRainSensorState: async () => ({ setPointReached: false }),
    async runProgram() {
      running = 1
    },
    async stopIrrigation() {
      running = 0
    },
    async runZone(zone: number) {
      started.push(zone)
      running = zone
    },
  }
  await rainbird.updateStatus()
  return { rainbird, started }
}

function makeLog(): any {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    success: vi.fn(),
  }
}

const stops: (() => void)[] = []

/** The switch of program A and the valves of the zones, as a user has them */
const modes = {
  async homekit(rainbird: any) {
    const platform: any = {
      api: { hap },
      log: makeLog(),
      config: { options: {} },
      platformLogging: 'standard',
      commands: () => [],
      supportsStackRunZone: () => false,
    }
    const accessory = (name: string): any => Object.assign(new hap.Accessory(name, hap.uuid.generate(name)), {
      context: { programId: 'A' },
    })
    const [system, program] = [
      accessory('Garden'),
      accessory('Program A'),
    ]
    for (const handler of [
      new IrrigationSystem(platform, system, device, rainbird),
      new ProgramSwitch(platform, program, device, rainbird),
    ]) {
      stops.push(() => handler.shutdown())
    }
    const valve = (zone: number) => system.getServiceById(hap.Service.Valve, `${zone}`).getCharacteristic(hap.Characteristic.Active)
    return {
      program: (on: boolean) => program.getService(hap.Service.Switch).getCharacteristic(hap.Characteristic.On).handleSetRequest(on),
      open: (zone: number) => valve(zone).handleSetRequest(1),
      isOpen: (zone: number) => valve(zone).value === 1,
    }
  },

  async matter(rainbird: any) {
    const registered = new Map<string, any>()
    const state = new Map<string, any>()
    const platform: any = new RainbirdMatterPlatform(makeLog(), {
      platform: 'Rainbird',
      devices: [device],
      options: { logging: 'standard' },
    } as any, {
      hap,
      on: vi.fn(),
      matter: {
        uuid: {
          generate: (seed: string) => seed,
        },
        deviceTypes: {},
        registerPlatformAccessories: async (_plugin: string, _platform: string, [accessory]: any[]) => registered.set(accessory.model, accessory),
        updateAccessoryState: async (uuid: string, _cluster: string, attributes: any) => state.set(uuid, attributes),
      },
    } as any)
    await platform.registerMatterProgramSwitch(device, rainbird, 'A')
    for (const zone of rainbird.zones) {
      await platform.registerMatterZoneValve(device, rainbird, zone)
    }
    const valve = (zone: number) => registered.get(`ESP-valve-${zone}`)
    return {
      program: (on: boolean) => registered.get('ESP-pgm-A').handlers.onOff[on
        ? 'on'
        : 'off'](),
      open: (zone: number) => valve(zone).handlers.valveConfigurationAndControl.open({}),
      isOpen: (zone: number) => state.get(valve(zone).UUID)?.currentState === 1,
    }
  },
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  stops.splice(0).forEach(stop => stop())
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe.each(['homekit', 'matter'] as const)('the switch of a program in %s', (mode) => {
  it('also cancels the zones that were started by hand and still wait', async () => {
    const { rainbird, started } = await makeRainbird()
    const { program, open, isOpen } = await modes[mode](rainbird)
    await program(true)
    expect(rainbird.isInUse(1)).toBe(true)
    await open(2)
    await open(3)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(started).toEqual([])
    expect([
      rainbird.isActive(2),
      rainbird.isActive(3),
    ]).toEqual([true, true])

    await program(false)
    await vi.advanceTimersByTimeAsync(10_000)

    expect(started).toEqual([])
    expect(rainbird.isInUse()).toBe(false)
    expect([1, 2, 3].map(isOpen)).toEqual([false, false, false])

    // A zone that is opened after it still starts
    await open(2)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(started).toEqual([2])
    expect(isOpen(2)).toBe(true)
  })

  it('cancels nothing when it is turned on', async () => {
    const { rainbird, started } = await makeRainbird()
    const { program, open } = await modes[mode](rainbird)
    await program(true)
    await open(2)
    await vi.advanceTimersByTimeAsync(2_000)

    await program(true)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(rainbird.isActive(2)).toBe(true)

    // The program is done, so it is the turn of the zone that waits
    await rainbird._client.stopIrrigation()
    rainbird.refreshStatus()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(started).toEqual([2])
  })
})
