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

const { controller, firmware } = vi.hoisted(() => ({
  /** The controller that was started last */
  controller: { current: undefined as any },
  firmware: vi.fn(async () => '2.9'),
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

      constructor() {
        super()
        controller.current = this
      }

      init = async () => this
      getCommandSupport = async (command: number) => command === 0x3A // test zone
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

function setUp(Platform: typeof RainbirdPlatform, extra: any = {}) {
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
    devices: [
      { ...everything },
    ],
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
