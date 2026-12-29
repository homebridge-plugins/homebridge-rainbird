/**
 * Errors while a controller is set up.
 *
 * Homebridge stops on an error that nothing catches, and one accessory that cannot
 * be made must not cost the user all the others.
 */
import * as hap from '@homebridge/hap-nodejs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { RainbirdPlatform } from './Platform.HAP.js'
import { RainbirdMatterPlatform } from './Platform.Matter.js'

const { controller, firmware, init, support } = vi.hoisted(() => ({
  /** The controller that was started last */
  controller: { current: undefined as any },
  firmware: vi.fn(async () => '2.9'),
  init: vi.fn<(address: string) => Promise<void>>(async () => {}),
  support: vi.fn(async (command: number) => command === 0x3A), // test zone
}))

vi.mock('rainbird', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    LogLevel: {},
    RainBirdService: class extends EventEmitter {
      model = 'ESP-Me'
      version = '2.9'
      zones = [1]
      serialNumber = 'a1b2'

      constructor(private options: { address: string }) {
        super()
        controller.current = this
      }

      init = async () => {
        await init(this.options.address)
        return this
      }

      getCommandSupport = support
      getControllerFirmwareVersion = firmware
      getIrrigationDelay = async () => 0
      isActive = () => false
      isInUse = () => false
      isProgramRunning = () => false
      remainingDuration = () => 0
      refreshStatus = () => {}
      toJSON = () => ({})
    },
  }
})

class PluginAccessory extends hap.Accessory {
  context: any = {}
}

const everything = {
  ipaddress: '10.0.0.1',
  password: 'x',
  showRainSensor: true,
  showZoneValve: true,
  includeZones: '0',
  showValveSensor: true,
  showTestZoneSwitch: true,
  showProgramASwitch: true,
  showStopIrrigationSwitch: true,
  showDelayIrrigationSwitch: true,
}

const uncaught = vi.fn()

beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'setInterval',
      'clearTimeout',
      'clearInterval',
      'Date',
    ],
  })
  firmware.mockReset().mockResolvedValue('2.9')
  init.mockReset()
  support.mockReset().mockImplementation(async command => command === 0x3A)
  uncaught.mockReset()
  process.on('unhandledRejection', uncaught)
})

afterEach(() => {
  process.off('unhandledRejection', uncaught)
  vi.clearAllTimers()
  vi.useRealTimers()
})

/** Long enough for Node to report an error that nothing caught */
async function settle() {
  await vi.advanceTimersByTimeAsync(100)
  await new Promise(resolve => setImmediate(resolve))
}

function setUp(Platform: typeof RainbirdPlatform, extra: any = {}, addresses = ['10.0.0.1']) {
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
    unregisterPlatformAccessories: vi.fn(),
    ...extra,
  }
  const platform: any = new Platform(log, {
    platform: 'Rainbird',
    options: { logging: 'standard' },
    devices: addresses.map(ipaddress => ({ ...everything, ipaddress })),
  } as any, api)
  return {
    api,
    platform,
    errors: () => log.error.mock.calls.map(([message]: string[]) => message),
    models: () => platform.accessories.map(({ context }: any) => context.model).sort(),
  }
}

describe('an error while the accessories of a controller are made', () => {
  it('is only logged when it comes from the controller', async () => {
    const { platform, errors } = setUp(RainbirdPlatform)
    firmware.mockRejectedValue(new Error('no answer'))

    await platform.discoverDevices()
    await settle()

    expect(uncaught).not.toHaveBeenCalled()
    expect(errors()).toHaveLength(8)
    expect(errors()[0]).toContain('no answer')
  })

  it.each([
    'WR2',
    'ESP-Me-valve-1',
    'ESP-Me-1',
    'ESP-Me-test-1',
    'ESP-Me-pgm-A',
    'ESP-Me-stop',
    'ESP-Me-delay',
  ])('only costs %s when homebridge refuses it', async (model) => {
    const { api, platform, errors, models } = setUp(RainbirdPlatform)
    api.registerPlatformAccessories.mockImplementation((_plugin: string, _platform: string, [accessory]: PluginAccessory[]) => {
      if (accessory.context.model === model) {
        throw new Error('refused')
      }
    })

    await platform.discoverDevices()
    await settle()

    expect(uncaught).not.toHaveBeenCalled()
    expect(errors()).toEqual([
      expect.stringContaining('refused'),
    ])
    expect(models()).toHaveLength(7)
    expect(models()).not.toContain(model)
  })

  it('does not cost the switches and sensors when it is the irrigation system', async () => {
    const { api, platform, models } = setUp(RainbirdPlatform)
    api.registerPlatformAccessories.mockImplementationOnce(() => {
      throw new Error('refused')
    })

    await platform.discoverDevices()
    await settle()

    expect(uncaught).not.toHaveBeenCalled()
    expect(models()).toEqual(expect.arrayContaining(['WR2', 'ESP-Me-stop', 'ESP-Me-delay']))
  })

  it('is only logged when a zone is turned on or off in the Home app', async () => {
    const { api, platform, errors } = setUp(RainbirdPlatform)
    await platform.discoverDevices()
    await settle()
    api.unregisterPlatformAccessories.mockImplementation(() => {
      throw new Error('refused')
    })
    firmware.mockRejectedValue(new Error('no answer'))

    controller.current.emit('zone_enable', 1, false)
    controller.current.emit('zone_enable', 1, true)
    await settle()

    expect(uncaught).not.toHaveBeenCalled()
    expect(errors()).toHaveLength(4)
  })

  it('is only logged with matter when a zone is turned on or off', async () => {
    const { platform, errors } = setUp(RainbirdMatterPlatform, {
      matter: {
        uuid: hap.uuid,
        deviceTypes: {},
        registerPlatformAccessories: vi.fn(async () => {}),
        updateAccessoryState: vi.fn(async () => {}),
      },
    })
    await platform.discoverDevices()
    await settle()
    platform.registerMatterContactSensor = vi.fn(async () => {
      throw new Error('refused')
    })

    controller.current.emit('zone_enable', 1, true)
    await settle()

    expect(uncaught).not.toHaveBeenCalled()
    expect(errors()).toEqual([
      expect.stringContaining('refused'),
    ])
  })
})

describe('a controller that gives an error when homebridge starts', () => {
  const MINUTE = 60_000
  const matter = () => ({
    matter: {
      uuid: hap.uuid,
      deviceTypes: {},
      registerPlatformAccessories: vi.fn(async () => {}),
      updateAccessoryState: vi.fn(async () => {}),
    },
  })
  const failTimes = (times: number) => {
    for (let i = 0; i < times; i++) {
      init.mockRejectedValueOnce(new Error('no usable answer'))
    }
  }

  it('is set up as soon as it works, in homekit', async () => {
    failTimes(2)
    const { platform, errors, models } = setUp(RainbirdPlatform)

    void platform.discoverDevices()
    await vi.advanceTimersByTimeAsync(3 * MINUTE - 1)
    expect(models()).toEqual([])
    expect(errors().filter((message: string) => message.startsWith('Failed to connect'))).toHaveLength(2)
    expect(errors()).toContain('Trying the controller at 10.0.0.1 again in 1 min. Its accessories do not work until then.')
    expect(errors()).toContain('Trying the controller at 10.0.0.1 again in 2 min. Its accessories do not work until then.')
    // The long help is not repeated each time
    expect(errors().filter((message: string) => message.startsWith('Connection error'))).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(100)
    expect(models()).toHaveLength(8)
    await vi.advanceTimersByTimeAsync(5 * 60 * MINUTE)
    expect(init).toHaveBeenCalledTimes(3)
  })

  it('refuses commands until then, and takes them after that', async () => {
    const first = setUp(RainbirdPlatform)
    await first.platform.discoverDevices()
    await settle()
    const saved = first.platform.accessories.find(({ context }: any) => context.model === 'ESP-Me-stop')
    const restored = hap.Accessory.deserialize(hap.Accessory.serialize(saved)) as PluginAccessory
    restored.context = saved.context
    const stop = restored.getService(hap.Service.Switch)!.getCharacteristic(hap.Characteristic.On)

    failTimes(1)
    const { platform } = setUp(RainbirdPlatform)
    platform.configureAccessory(restored)
    void platform.discoverDevices()
    await vi.advanceTimersByTimeAsync(MINUTE - 1)
    await expect(stop.handleSetRequest(true)).rejects.toBe(hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE)

    await vi.advanceTimersByTimeAsync(100)
    controller.current.deactivateAllZones = vi.fn()
    controller.current.stopIrrigation = vi.fn(async () => {})
    await stop.handleSetRequest(true)
    expect(controller.current.stopIrrigation).toHaveBeenCalledTimes(1)
  })

  it('is set up as soon as it works, in matter', async () => {
    failTimes(1)
    const { api, platform } = setUp(RainbirdMatterPlatform, matter())

    void platform.discoverDevices()
    await vi.advanceTimersByTimeAsync(MINUTE - 1)
    expect(api.matter.registerPlatformAccessories).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(100)
    expect(api.matter.registerPlatformAccessories).toHaveBeenCalledTimes(8)
  })

  it('does not keep another one waiting', async () => {
    init.mockImplementation(async (address) => {
      if (address === '10.0.0.1') {
        throw new Error('no usable answer')
      }
    })
    const { platform } = setUp(RainbirdPlatform, {}, ['10.0.0.1', '10.0.0.2'])

    void platform.discoverDevices()
    await vi.advanceTimersByTimeAsync(100)

    expect(platform.accessories).toHaveLength(8)
    expect(platform.accessories.every(({ context }: any) => context.device.ipaddress === '10.0.0.2')).toBe(true)
  })

  it('is tried less and less often, up to once an hour', async () => {
    init.mockRejectedValue(new Error('no usable answer'))
    const { platform } = setUp(RainbirdPlatform)
    void platform.discoverDevices()
    await vi.advanceTimersByTimeAsync(0)

    for (const minutes of [1, 2, 5, 10, 30, 60, 60]) {
      init.mockClear()
      await vi.advanceTimersByTimeAsync(minutes * MINUTE - 1)
      expect(init).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(init).toHaveBeenCalledTimes(1)
    }
  })

  it('is not connected twice when only a later step fails', async () => {
    support.mockRejectedValueOnce(new Error('no usable answer'))
    const { platform, models } = setUp(RainbirdPlatform)

    void platform.discoverDevices()
    await vi.advanceTimersByTimeAsync(MINUTE + 100)

    expect(models()).toHaveLength(8)
    expect(init).toHaveBeenCalledTimes(1)
  })

  it('is set up without the values that are only for the debug log', async () => {
    support.mockResolvedValue(true)
    const { platform, errors, models } = setUp(RainbirdPlatform)
    platform.logControllerEnhancements = vi.fn(async () => {
      throw new Error('invalid time')
    })

    await platform.discoverDevices()
    await settle()

    expect(errors()).toEqual([])
    expect(models()).toHaveLength(8)
  })
})
