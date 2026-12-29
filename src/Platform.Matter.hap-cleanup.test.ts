/**
 * What happens to the HomeKit accessories when Matter is turned on.
 *
 * They are duplicates once the Matter ones are there (#586), but removing them
 * also removes their rooms and automations. So they have to stay when there is
 * no Matter accessory to take over.
 */
import * as hap from '@homebridge/hap-nodejs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { RainbirdPlatform } from './Platform.HAP.js'
import { RainbirdMatterPlatform } from './Platform.Matter.js'

const { init, serials } = vi.hoisted(() => ({
  init: vi.fn(),
  serials: {
    of: (address: string) => `serial-${address}`,
  },
}))

vi.mock('rainbird', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    LogLevel: {},
    RainBirdService: class extends EventEmitter {
      model = 'ESP-Me'
      version = '2.9'
      zones = []
      serialNumber: string
      address: string
      constructor(options: { address: string }) {
        super()
        this.serialNumber = serials.of(options.address)
        this.address = options.address
      }

      init = async () => {
        await init(this.serialNumber, this.address)
        return {
          model: this.model,
          version: this.version,
          serialNumber: this.serialNumber,
          zones: [],
        }
      }

      getCommandSupport = async () => false
      isInUse = () => false
    },
  }
})

function cachedHapAccessory(ip: string) {
  const accessory: any = new hap.Accessory('ESP-Me', hap.uuid.generate(ip))
  accessory.context = { deviceID: `serial-${ip}` }
  return accessory
}

describe('homekit accessories when matter is on', () => {
  let onMatter: Set<string>
  let matter: any
  let api: any

  beforeEach(() => {
    vi.useFakeTimers()
    init.mockReset()
    onMatter = new Set()
    matter = {
      uuid: hap.uuid,
      deviceTypes: {},
      registerPlatformAccessories: vi.fn(async (_plugin: string, _platform: string, accessories: any[]) => {
        accessories.forEach(accessory => onMatter.add(accessory.UUID))
      }),
      getAccessoryState: vi.fn(async (uuid: string) => onMatter.has(uuid)
        ? {}
        : undefined),
    }
    api = {
      hap,
      matter,
      on: vi.fn(),
      unregisterPlatformAccessories: vi.fn(),
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  async function start(devices: any[], cached: any[]) {
    const log: any = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
      success: vi.fn(),
    }
    const config: any = {
      platform: 'Rainbird',
      devices: devices.map(device => ({ password: 'x', ...device })),
      options: { logging: 'standard' },
    }
    const platform: any = new RainbirdMatterPlatform(log, config, api)
    cached.forEach(accessory => platform.configureAccessory(accessory))
    // Not awaited: it goes on for as long as a controller does not answer
    void platform.discoverDevices()
    await vi.advanceTimersByTimeAsync(10_000)
    return platform
  }

  const removed = () => api.unregisterPlatformAccessories.mock.calls.flatMap((call: any[]) => call[2])

  it('are removed after the matter ones are added', async () => {
    const old = cachedHapAccessory('10.0.0.1')
    api.unregisterPlatformAccessories.mockImplementation(() => expect(onMatter.size).toBe(1))

    const platform = await start([
      { ipaddress: '10.0.0.1' },
    ], [old])

    expect(removed()).toEqual([old])
    expect(platform.accessories).toEqual([])
  })

  it('are removed for a controller that is no longer in the config', async () => {
    const old = cachedHapAccessory('10.0.0.1')
    const gone = cachedHapAccessory('10.0.0.9')

    await start([
      { ipaddress: '10.0.0.1' },
    ], [old, gone])

    expect(removed()).toEqual([old, gone])
  })

  it('are removed when an older homebridge adds the matter ones a moment later', async () => {
    const old = cachedHapAccessory('10.0.0.1')
    matter.registerPlatformAccessories.mockImplementation(async (_plugin: string, _platform: string, [{ UUID }]: any[]) => {
      setTimeout(() => onMatter.add(UUID), 1_500)
    })

    await start([
      { ipaddress: '10.0.0.1' },
    ], [old])

    expect(removed()).toEqual([old])
  })

  it.each([
    [
      'the matter server did not start',
      () => matter.registerPlatformAccessories.mockRejectedValue(new Error('failed to start')),
    ],
    [
      'homebridge only logs that it failed',
      () => matter.registerPlatformAccessories.mockResolvedValue(undefined),
    ],
  ])('stay when %s', async (_name, fail) => {
    fail()
    const platform = await start([
      { ipaddress: '10.0.0.1' },
    ], [
      cachedHapAccessory('10.0.0.1'),
    ])

    expect(removed()).toEqual([])
    expect(platform.accessories).toHaveLength(1)
  })

  it('stay for the controller that could not be set up, and only for that one', async () => {
    const first = cachedHapAccessory('10.0.0.1')
    const second = cachedHapAccessory('10.0.0.2')
    init.mockImplementation(async (serialNumber: string) => {
      if (serialNumber === 'serial-10.0.0.1') {
        throw new Error('no answer')
      }
    })

    await start([
      { ipaddress: '10.0.0.1' },
      { ipaddress: '10.0.0.2' },
    ], [first, second])

    expect(removed()).toEqual([second])
  })

  it('stay for the controller that could not be set up, also when both report only zeros as serial number', async () => {
    vi.spyOn(serials, 'of').mockReturnValue('00000000000000')
    const zeros = (ip: string) => {
      const accessory = cachedHapAccessory(ip)
      accessory.context = {
        deviceID: '00000000000000',
        model: 'ESP-Me',
        device: { ipaddress: ip },
      }
      return accessory
    }
    const first = zeros('10.0.0.1')
    const second = zeros('10.0.0.2')
    init.mockImplementation(async (_serialNumber: string, address: string) => {
      if (address === '10.0.0.1') {
        throw new Error('no answer')
      }
    })

    const platform = await start([
      { ipaddress: '10.0.0.1' },
      { ipaddress: '10.0.0.2' },
    ], [first, second])

    expect(removed()).toEqual([second])
    expect(platform.accessories).toEqual([first])
  })

  it('stay for a controller that does not answer, until it does', async () => {
    const first = cachedHapAccessory('10.0.0.1')
    const second = cachedHapAccessory('10.0.0.2')
    const gone = cachedHapAccessory('10.0.0.9')
    let answer!: () => void
    init.mockImplementationOnce(() => new Promise<void>(resolve => answer = resolve))

    const platform = await start([
      { ipaddress: '10.0.0.1' },
      { ipaddress: '10.0.0.2' },
    ], [first, second, gone])

    // The other one is not kept waiting, and what is left can only go at the end
    expect(removed()).toEqual([second])

    answer()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(removed()).toEqual([second, first, gone])
    expect(platform.accessories).toEqual([])
  })

  it('stay for the controller that could not be added to matter, and only for that one', async () => {
    const first = cachedHapAccessory('10.0.0.1')
    const second = cachedHapAccessory('10.0.0.2')
    matter.registerPlatformAccessories.mockImplementation(async (_plugin: string, _platform: string, [accessory]: any[]) => {
      if (accessory.serialNumber === 'serial-10.0.0.1') {
        throw new Error('refused')
      }
      onMatter.add(accessory.UUID)
    })

    await start([
      { ipaddress: '10.0.0.1' },
      { ipaddress: '10.0.0.2' },
    ], [first, second])

    expect(removed()).toEqual([second])
  })

  it('are used when matter is on for external accessories only', async () => {
    api.isMatterExternalsOnly = () => true
    const discoverHap = vi.spyOn(RainbirdPlatform.prototype as any, 'discoverDevices').mockResolvedValue(undefined)

    await start([
      { ipaddress: '10.0.0.1' },
      { ipaddress: '10.0.0.2', external: true },
    ], [
      cachedHapAccessory('10.0.0.1'),
    ])

    // Also the external one, as Homebridge does not publish it with Matter
    expect(discoverHap).toHaveBeenCalledWith()
    expect(matter.registerPlatformAccessories).not.toHaveBeenCalled()
    expect(removed()).toEqual([])
  })

  it('refuse a command while nothing is behind them', async () => {
    matter.registerPlatformAccessories.mockRejectedValue(new Error('failed to start'))
    const old = cachedHapAccessory('10.0.0.1')
    const stop = old.addService(hap.Service.Switch).getCharacteristic(hap.Characteristic.On)

    await start([
      { ipaddress: '10.0.0.1' },
    ], [old])

    await expect(stop.handleSetRequest(true)).rejects.toBe(hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE)
  })
})
