/**
 * Two controllers of the same model that cannot be told apart by serial number.
 *
 * Some report only zeros, and one that does not know the command reports none. The
 * accessories of one must then not be used or removed for the other, as rooms and
 * automations go with them. What is turned off in the settings still has to go.
 */
import * as hap from '@homebridge/hap-nodejs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { RainbirdPlatform } from './Platform.HAP.js'

const { controllers, serials, withoutStacking } = vi.hoisted(() => ({
  /** Each controller that was started, by its address */
  controllers: new Map<string, any>(),
  /** What each address reports as its serial number */
  serials: {
    of: ((address: string) => address) as (address: string) => string | undefined,
  },
  /** The controllers that do not know the command to start a zone after the others */
  withoutStacking: new Set<string>(),
}))

vi.mock('rainbird', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    LogLevel: {},
    RainBirdService: class extends EventEmitter {
      model = 'ESP-Me'
      version = '2.9'
      zones = [1]
      serialNumber: string | undefined

      constructor(private options: { address: string }) {
        super()
        this.serialNumber = serials.of(options.address)
        controllers.set(options.address, this)
      }

      init = async () => this
      getCommandSupport = async (command: number) => command !== 0x4B || !withoutStacking.has(this.options.address)
      getWaterBudget = async () => undefined
      getZonesSeasonalAdjustFactor = async () => undefined
      getControllerEventTimestamp = async () => undefined
      getControllerFirmwareVersion = async () => '2.9'
      getIrrigationDelay = async () => 0
      isActive = () => false
      isInUse = () => false
      isProgramRunning = () => false
      remainingDuration = () => 0
      refreshStatus = () => {}
      deactivateAllZones = () => {}
      stopIrrigation = vi.fn(async () => {})
      activateZone = vi.fn()
      stackRunZone = vi.fn(async () => {})
      toJSON = () => ({})
    },
  }
})

class PluginAccessory extends hap.Accessory {
  context: any = {}
}

const everything = {
  showRainSensor: true,
  showZoneValve: true,
  includeZones: '0',
  showValveSensor: true,
  showTestZoneSwitch: true,
  showProgramASwitch: true,
  showStopIrrigationSwitch: true,
  showDelayIrrigationSwitch: true,
}
const nothing = { includeZones: '0' }

/** What turning off each setting has to remove, and nothing else */
const turnedOff = [
  ['showRainSensor', false, 'WR2'],
  ['showZoneValve', false, 'ESP-Me-valve-1'],
  ['includeZones', '2', 'ESP-Me-valve-1'],
  ['showValveSensor', false, 'ESP-Me-1'],
  ['showTestZoneSwitch', false, 'ESP-Me-test-1'],
  ['showProgramASwitch', false, 'ESP-Me-pgm-A'],
  ['showStopIrrigationSwitch', false, 'ESP-Me-stop'],
  ['showDelayIrrigationSwitch', false, 'ESP-Me-delay'],
] as const

const describeAccessory = ({ context }: PluginAccessory) => `${context.device.ipaddress} ${context.model}`

/** As Homebridge saves an accessory and restores it at the next start */
function restore(accessory: PluginAccessory) {
  const copy = hap.Accessory.deserialize(hap.Accessory.serialize(accessory)) as PluginAccessory
  copy.context = JSON.parse(JSON.stringify(accessory.context))
  return copy
}

/** Starts the plugin with what the run before it left in the cache of Homebridge */
async function start(devices: Record<string, any>, cached: PluginAccessory[] = []) {
  const removed: PluginAccessory[] = []
  const log: any = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    success: vi.fn(),
  }
  const api: any = {
    hap,
    platformAccessory: PluginAccessory,
    on: vi.fn(),
    registerPlatformAccessories: vi.fn(),
    updatePlatformAccessories: vi.fn(),
    unregisterPlatformAccessories: (_plugin: string, _platform: string, accessories: PluginAccessory[]) => removed.push(...accessories),
  }
  const platform = new RainbirdPlatform(log, {
    platform: 'Rainbird',
    options: { logging: 'standard' },
    devices: Object.entries(devices).map(([ipaddress, options]) => ({ ipaddress, password: 'x', ...options })),
  } as any, api)
  cached.forEach(accessory => platform.configureAccessory(restore(accessory) as any))
  await (platform as any).discoverDevices()
  await vi.advanceTimersByTimeAsync(100)
  expect(log.error).not.toHaveBeenCalled()

  const left = () => (platform.accessories as unknown as PluginAccessory[]).filter(accessory => !removed.includes(accessory))
  return {
    removed: () => removed.map(describeAccessory).sort(),
    /** UUIDs of what a controller has */
    of: (address: string) => left().filter(accessory => accessory.context.device.ipaddress === address).map(({ UUID }) => UUID).sort(),
    accessory: (address: string, model: string) => left().find(({ context }) => context.device.ipaddress === address && context.model === model)!,
    save: () => left().map(restore),
  }
}

/** What the first run leaves behind */
const saved = async (devices: Record<string, any>) => (await start(devices)).save()

beforeEach(() => {
  vi.useFakeTimers()
  controllers.clear()
  withoutStacking.clear()
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe.each([
  ['only zeros', '00000000000000'],
  ['nothing', undefined],
])('two controllers that report %s as serial number', (_name, serialNumber) => {
  beforeEach(() => {
    serials.of = () => serialNumber
  })

  it('keep their accessories when the other one has them turned off', async () => {
    const devices = { '10.0.0.1': everything, '10.0.0.2': nothing }
    const cached = await saved(devices)

    const { removed, of } = await start(devices, cached)

    expect(removed()).toEqual([])
    expect(of('10.0.0.1')).toHaveLength(8)
    expect(of('10.0.0.2')).toHaveLength(1)
  })

  it('keep their accessories when the other one is deleted', async () => {
    const cached = await saved({ '10.0.0.1': everything, '10.0.0.2': nothing })

    const { removed, of } = await start({
      '10.0.0.1': everything,
      '10.0.0.2': { ...everything, hide_device: true },
    }, cached)

    expect(removed()).toEqual(['10.0.0.2 ESP-Me'])
    expect(of('10.0.0.1')).toHaveLength(8)
  })

  it.each(turnedOff)('only lose their own when %s is %s', async (option, value, model) => {
    const cached = await saved({ '10.0.0.1': everything, '10.0.0.2': everything })
    expect(cached).toHaveLength(16)

    for (const changed of ['10.0.0.1', '10.0.0.2']) {
      const { removed } = await start({
        '10.0.0.1': everything,
        '10.0.0.2': everything,
        [changed]: { ...everything, [option]: value },
      }, cached)

      expect(removed()).toEqual([`${changed} ${model}`])
    }
  })

  it('do not share accessories when the second one is added later', async () => {
    const cached = await saved({ '10.0.0.1': everything })
    const before = cached.map(({ UUID }) => UUID).sort()

    const { removed, of, accessory } = await start({ '10.0.0.1': everything, '10.0.0.2': everything }, cached)

    expect(removed()).toEqual([])
    expect(of('10.0.0.1')).toEqual(before)
    expect(of('10.0.0.2')).toHaveLength(8)
    await accessory('10.0.0.1', 'ESP-Me-stop').getService(hap.Service.Switch)!.getCharacteristic(hap.Characteristic.On).handleSetRequest(true)
    expect(controllers.get('10.0.0.1').stopIrrigation).toHaveBeenCalledTimes(1)
    expect(controllers.get('10.0.0.2').stopIrrigation).not.toHaveBeenCalled()
  })

  it('are separated again when an older version let them share accessories', async () => {
    const cached = await saved({ '10.0.0.1': everything })
    const before = cached.map(({ UUID }) => UUID).sort()
    cached.forEach(({ context }) => context.device.ipaddress = '10.0.0.2')

    const { removed, of } = await start({ '10.0.0.1': everything, '10.0.0.2': everything }, cached)

    expect(removed()).toEqual([])
    expect(of('10.0.0.1')).toEqual(before)
    expect(of('10.0.0.2')).toHaveLength(8)
  })

  it('only lose their own when a zone is turned off in the Home app', async () => {
    const { removed } = await start({ '10.0.0.1': everything, '10.0.0.2': nothing })

    controllers.get('10.0.0.2').emit('zone_enable', 1, false)
    expect(removed()).toEqual([])
    controllers.get('10.0.0.1').emit('zone_enable', 1, false)
    expect(removed()).toEqual(['10.0.0.1 ESP-Me-1', '10.0.0.1 ESP-Me-test-1'])
  })

  it('each get the start command that they know', async () => {
    for (const [without, other] of [
      ['10.0.0.1', '10.0.0.2'],
      ['10.0.0.2', '10.0.0.1'],
    ]) {
      withoutStacking.clear()
      withoutStacking.add(without)
      const { accessory } = await start({ '10.0.0.1': everything, '10.0.0.2': everything })
      for (const address of [without, other]) {
        await accessory(address, 'ESP-Me-valve-1').getService(hap.Service.Valve)!.getCharacteristic(hap.Characteristic.Active).handleSetRequest(1)
      }
      await vi.advanceTimersByTimeAsync(200)

      expect(controllers.get(without).activateZone).toHaveBeenCalledTimes(1)
      expect(controllers.get(without).stackRunZone).not.toHaveBeenCalled()
      expect(controllers.get(other).activateZone).not.toHaveBeenCalled()
      expect(controllers.get(other).stackRunZone).toHaveBeenCalledTimes(1)
    }
  })

  describe('after a move to a new address', () => {
    it('keep their accessories, also when the other one has them turned off', async () => {
      const cached = await saved({ '10.0.0.1': everything, '10.0.0.2': nothing })

      for (const devices of [
        { '10.0.0.9': everything, '10.0.0.2': nothing },
        { '10.0.0.2': nothing, '10.0.0.9': everything },
      ]) {
        const { removed, of, save } = await start(devices, cached)
        expect(removed()).toEqual([])
        expect(of('10.0.0.9')).toEqual(cached.filter(({ context }) => context.device.ipaddress === '10.0.0.1').map(({ UUID }) => UUID).sort())

        // And after the next restart
        const again = await start(devices, save())
        expect(again.removed()).toEqual([])
        expect(again.of('10.0.0.9')).toEqual(of('10.0.0.9'))
      }
    })

    it('still lose what is turned off', async () => {
      const cached = await saved({ '10.0.0.1': everything, '10.0.0.2': everything })

      const { removed } = await start({ '10.0.0.9': nothing, '10.0.0.2': everything }, cached)

      expect(removed()).toEqual(turnedOff.filter(([option]) => option !== 'includeZones').map(([, , model]) => `10.0.0.1 ${model}`).sort())
    })

    it('lose nothing when both moved, as it is not known which is which', async () => {
      const cached = await saved({ '10.0.0.1': everything, '10.0.0.2': nothing })

      for (const devices of [
        { '10.0.1.1': everything, '10.0.1.2': nothing },
        { '10.0.1.2': nothing, '10.0.1.1': everything },
      ]) {
        const { removed, of } = await start(devices, cached)
        expect(removed()).toEqual([])
        expect(of('10.0.1.1')).toHaveLength(8)
        expect(of('10.0.1.2')).toHaveLength(1)
        // Nothing new was made for either of them
        expect([
          ...of('10.0.1.1'),
          ...of('10.0.1.2'),
        ].sort()).toEqual(cached.map(({ UUID }) => UUID).sort())
      }
    })
  })

  it('is no reason to keep what is turned off for a single controller that moved', async () => {
    const cached = await saved({ '10.0.0.1': everything })

    const { removed, of } = await start({ '10.0.0.9': nothing }, cached)

    expect(removed()).toHaveLength(7)
    expect(of('10.0.0.9')).toHaveLength(1)
  })
})

describe('two controllers with a serial number that both moved', () => {
  it('keep what is theirs, and lose what is turned off', async () => {
    serials.of = address => `a1b2-${address.at(-1)}`
    const cached = await saved({ '10.0.0.1': everything, '10.0.0.2': everything })

    const { removed, of } = await start({ '10.0.1.1': everything, '10.0.1.2': nothing }, cached)

    expect(removed()).toHaveLength(7)
    expect(removed().every(name => name.startsWith('10.0.0.2 '))).toBe(true)
    expect(of('10.0.1.1')).toEqual(cached.filter(({ context }) => context.device.ipaddress === '10.0.0.1').map(({ UUID }) => UUID).sort())
  })
})
