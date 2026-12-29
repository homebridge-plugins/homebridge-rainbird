/**
 * Matter valves and switches after a restart.
 *
 * Homebridge restores a Matter accessory without its command handlers, as
 * functions cannot be saved, and an update does not take them. Tapping a valve
 * in Home then showed it as open while the controller was never told.
 */
import { EventEmitter } from 'node:events'

import { describe, expect, it, vi } from 'vitest'

import { RainbirdMatterPlatform } from './Platform.Matter.js'

const device: any = { ipaddress: '192.168.1.5' }

/** A stand-in for Homebridge, with its rules on what each call takes */
function makeMatterApi() {
  const registered = new Map<string, any>()
  return {
    registered,
    uuid: {
      generate: (seed: string) => seed,
    },
    deviceTypes: { OnOffSwitch: 'switch' },
    state: new Map<string, any>(),
    registerPlatformAccessories: vi.fn(async (_plugin: string, _platform: string, accessories: any[]) => {
      for (const accessory of accessories) {
        if (registered.has(accessory.UUID)) {
          throw new Error('already registered')
        }
        registered.set(accessory.UUID, accessory)
      }
    }),
    unregisterPlatformAccessories: vi.fn(async (_plugin: string, _platform: string, accessories: any[]) => {
      accessories.forEach(accessory => registered.delete(accessory.UUID))
    }),
    updatePlatformAccessories: vi.fn(async () => {}),
    async updateAccessoryState(uuid: string, cluster: string, attributes: any) {
      this.state.set(`${uuid} ${cluster}`, attributes)
    },
    publishExternalAccessories: vi.fn(async () => {}),
  }
}

function makePlatform(cached: any[] = []) {
  const matter = makeMatterApi()
  const platform: any = Object.create(RainbirdMatterPlatform.prototype)
  Object.assign(platform, {
    api: { matter },
    matterAccessories: new Map(),
    savedAddresses: new Set(),
    registeredMatterUuids: new Set(),
    wantedMatterAccessories: new Map(),
    matterSubscriptions: new Map(),
    heldMatterSwitches: new Map(),
    debugLog: vi.fn(),
    debugWarnLog: vi.fn(),
    infoLog: vi.fn(),
    warnLog: vi.fn(),
    errorLog: vi.fn(),
  })
  cached.forEach(accessory => platform.configureMatterAccessory(accessory))
  return { platform, matter }
}

const cachedValve = () => ({ UUID: 'valve', displayName: 'Old name', clusters: {} })

function valve(open = vi.fn()) {
  return {
    UUID: 'valve',
    displayName: 'Front garden',
    clusters: {},
    handlers: {
      valveConfigurationAndControl: { open },
    },
  }
}

describe('a matter accessory restored from the cache', () => {
  it('is registered again, so its commands reach the controller', async () => {
    const { platform, matter } = makePlatform([
      cachedValve(),
    ])
    const open = vi.fn()

    await platform.registerOrUpdateMatterAccessory(device, 'valve', () => valve(open))

    const accessory = matter.registered.get('valve')
    expect(accessory?.displayName).toBe('Front garden')
    accessory.handlers.valveConfigurationAndControl.open()
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('stays on the bridge it was restored on', async () => {
    const { platform, matter } = makePlatform([
      cachedValve(),
    ])

    await platform.registerOrUpdateMatterAccessory({ ...device, external: true }, 'valve', () => valve())

    expect(matter.registered.has('valve')).toBe(true)
    expect(matter.publishExternalAccessories).not.toHaveBeenCalled()
  })

  it('can be tried again when the registration failed', async () => {
    const { platform, matter } = makePlatform([
      cachedValve(),
    ])
    matter.registerPlatformAccessories.mockRejectedValueOnce(new Error('still starting'))

    await platform.registerOrUpdateMatterAccessory(device, 'valve', () => valve())
    expect(platform.errorLog).toHaveBeenCalledTimes(1)
    await platform.registerOrUpdateMatterAccessory(device, 'valve', () => valve())

    expect(matter.registered.has('valve')).toBe(true)
  })
})

describe('a matter accessory that is set up twice in one run', () => {
  it('is only updated the second time, for a new and for a restored one', async () => {
    for (const cached of [
      [],
      [
        cachedValve(),
      ],
    ]) {
      const { platform, matter } = makePlatform(cached)

      await platform.registerOrUpdateMatterAccessory(device, 'valve', () => valve())
      await platform.registerOrUpdateMatterAccessory(device, 'valve', () => valve())

      expect(matter.registerPlatformAccessories).toHaveBeenCalledTimes(1)
      expect(matter.updatePlatformAccessories).toHaveBeenCalledTimes(1)
      expect(platform.errorLog).not.toHaveBeenCalled()
    }
  })

  it('is registered again after it was removed', async () => {
    const { platform, matter } = makePlatform([
      cachedValve(),
    ])

    await platform.registerOrUpdateMatterAccessory(device, 'valve', () => valve())
    platform.unregisterMatterAccessory('valve')
    await platform.registerOrUpdateMatterAccessory(device, 'valve', () => valve())

    expect(matter.registerPlatformAccessories).toHaveBeenCalledTimes(2)
    expect(matter.registered.has('valve')).toBe(true)
  })
})

describe('a restored matter accessory while its controller does not answer', () => {
  const cachedSwitch = () => ({
    UUID: 'program',
    displayName: 'Program A',
    clusters: {
      onOff: { onOff: false },
    },
  })
  const program = (on = vi.fn()) => ({
    UUID: 'program',
    displayName: 'Program A',
    clusters: {
      onOff: { onOff: true },
    },
    handlers: {
      onOff: {
        on,
        off: vi.fn(),
      },
    },
  })

  /** As in a real start: the controller answers with nothing until it is there */
  async function start(cached: any[], options: any = {}) {
    const { platform, matter } = makePlatform(cached)
    platform.config = { devices: [], options: {} }
    platform.accessories = []
    platform.api.isMatterExternalsOnly = () => options.externalsOnly === true
    await platform.discoverDevices()
    return { platform, matter }
  }

  it('refuses a switch command, and is shown as not reachable', async () => {
    const { matter } = await start([
      cachedSwitch(),
      cachedValve(),
    ])

    const { handlers } = matter.registered.get('program')
    await expect(handlers.onOff.on()).rejects.toThrow('not connected')
    await expect(handlers.onOff.off()).rejects.toThrow('not connected')
    expect(matter.state.get('program bridgedDeviceBasicInformation')).toEqual({ reachable: false })
    expect(matter.state.get('valve bridgedDeviceBasicInformation')).toEqual({ reachable: false })
  })

  it('works once the controller answers, without a second registration', async () => {
    const { platform, matter } = await start([
      cachedSwitch(),
      cachedValve(),
    ])
    const on = vi.fn()

    await platform.registerOrUpdateMatterAccessory(device, 'program', () => program(on))
    await platform.registerOrUpdateMatterAccessory(device, 'valve', () => valve())

    expect(platform.errorLog).not.toHaveBeenCalled()
    await matter.registered.get('program').handlers.onOff.on()
    expect(on).toHaveBeenCalledTimes(1)
    expect(matter.state.get('program onOff')).toEqual({ onOff: true })
    expect(matter.state.get('program bridgedDeviceBasicInformation')).toEqual({ reachable: true })
    expect(matter.state.get('valve bridgedDeviceBasicInformation')).toEqual({ reachable: true })
  })

  it('can be registered again after it was removed', async () => {
    const { platform, matter } = await start([
      cachedSwitch(),
    ])
    await platform.registerOrUpdateMatterAccessory(device, 'program', () => program())
    platform.unregisterMatterAccessory('program')
    const on = vi.fn()

    await platform.registerOrUpdateMatterAccessory(device, 'program', () => program(on))
    await matter.registered.get('program').handlers.onOff.on()

    expect(on).toHaveBeenCalledTimes(1)
  })
})

describe('a matter switch that does something once', () => {
  it('goes back to off after a stop, so that the next tap stops the water again', async () => {
    vi.useFakeTimers()
    try {
      const { platform, matter } = makePlatform()
      platform.config = { devices: [], options: {} }
      platform.api.isMatterExternalsOnly = () => false
      const rainbird: any = {
        model: 'ESP',
        serialNumber: '1',
        version: '1',
        deactivateAllZones: vi.fn(),
        stopIrrigation: vi.fn(async () => {}),
      }
      await platform.registerMatterStopIrrigationSwitch({ ...device, showStopIrrigationSwitch: true }, rainbird)
      const [[uuid, accessory]] = matter.registered
      const { on } = accessory.handlers.onOff

      await on()
      matter.state.set(`${uuid} onOff`, { onOff: true }) // Homebridge does this after the handler
      await vi.advanceTimersByTimeAsync(500)
      expect(rainbird.stopIrrigation).toHaveBeenCalledTimes(1)
      expect(matter.state.get(`${uuid} onOff`)).toEqual({ onOff: false })

      matter.state.clear()
      rainbird.stopIrrigation.mockRejectedValueOnce(new Error('offline'))
      await expect(on()).rejects.toThrow('offline')
      await vi.advanceTimersByTimeAsync(500)
      expect(matter.state.size).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

/** Everything that can be turned on for a controller with one zone */
const everything = {
  showRainSensor: true,
  showZoneValve: true,
  includeZones: '',
  showValveSensor: true,
  showTestZoneSwitch: true,
  showProgramASwitch: true,
  showStopIrrigationSwitch: true,
  showDelayIrrigationSwitch: true,
}

async function setUpController(platform: any, options: any) {
  const controller: any = {
    ...device,
    ...options,
  }
  const rainbird: any = Object.assign(new EventEmitter(), {
    model: 'ESP',
    serialNumber: options.serialNumber ?? 'a1b2',
    version: '1',
    rainSetPointReached: false,
    isInUse: () => false,
    isActive: () => false,
    isProgramRunning: () => false,
    getIrrigationDelay: async () => 0,
  })
  platform.config ??= {
    devices: [controller],
    options: {},
  }
  await platform.registerMatterIrrigationSystem(controller, rainbird)
  await platform.registerMatterLeakSensor(controller, rainbird)
  await platform.registerMatterZoneValve(controller, rainbird, 1)
  await platform.registerMatterContactSensor(controller, rainbird, 1)
  await platform.registerMatterTestZoneSwitch(controller, rainbird, 1, true)
  await platform.registerMatterProgramSwitch(controller, rainbird, 'A')
  await platform.registerMatterStopIrrigationSwitch(controller, rainbird)
  await platform.registerMatterDelayIrrigationSwitch(controller, rainbird)
  return rainbird
}

/** What Homebridge hands back after a restart: everything but the handlers */
async function savedAccessories(options: any) {
  const { platform, matter } = makePlatform()
  await setUpController(platform, options)
  return [
    ...matter.registered.values(),
  ].map(accessory => ({ ...accessory, handlers: undefined }))
}

describe('a matter accessory that is turned off in the settings', () => {
  const removed = (matter: any) => matter.unregisterPlatformAccessories.mock.calls.flatMap((call: any[]) => call[2].map(({ model }: any) => model))

  it('is removed, and the others stay', async () => {
    const saved = await savedAccessories(everything)
    expect(saved).toHaveLength(8)
    for (const [option, value, model] of [
      ['showRainSensor', false, 'WR2'],
      ['showZoneValve', false, 'ESP-valve-1'],
      ['includeZones', '2', 'ESP-valve-1'],
      ['showValveSensor', false, 'ESP-1'],
      ['showTestZoneSwitch', false, 'ESP-test-1'],
      ['showProgramASwitch', false, 'ESP-pgm-A'],
      ['showStopIrrigationSwitch', false, 'ESP-stop'],
      ['showDelayIrrigationSwitch', false, 'ESP-delay'],
    ] as const) {
      const { platform, matter } = makePlatform(saved)
      await setUpController(platform, { ...everything, [option]: value })
      expect(removed(matter), option).toEqual([model])
      expect(platform.matterAccessories.size, option).toBe(7)
    }
  })

  it('is removed with all others when "Delete Device" is on', async () => {
    const saved = await savedAccessories(everything)
    const { platform, matter } = makePlatform(saved)

    await setUpController(platform, { ...everything, hide_device: true })

    expect(removed(matter)).toHaveLength(8)
    expect(platform.matterAccessories.size).toBe(0)
    expect(matter.registerPlatformAccessories).not.toHaveBeenCalled()
  })

  it('only gives an error when Homebridge refuses to remove it', async () => {
    const { platform, matter } = makePlatform(await savedAccessories(everything))
    matter.unregisterPlatformAccessories.mockRejectedValue(new Error('shutting down'))

    await setUpController(platform, { ...everything, hide_device: true })

    expect(platform.errorLog).toHaveBeenCalledWith(expect.stringContaining('shutting down'))
  })
})

describe('a controller that moved to a new ip address, with matter (#613)', () => {
  const uuids = (accessories: Iterable<any>) => [...accessories].map(({ UUID }) => UUID).sort()

  it('keeps every accessory, and still does after the next restart', async () => {
    const saved = await savedAccessories({ ...everything, ipaddress: '192.168.1.20' })
    let cached = saved
    for (const ipaddress of ['10.0.0.5', '10.0.0.5', '10.0.0.6']) {
      const { platform, matter } = makePlatform(cached)
      await setUpController(platform, { ...everything, ipaddress })

      expect(uuids(matter.registered.values())).toEqual(uuids(saved))
      expect(platform.errorLog).not.toHaveBeenCalled()
      cached = [
        ...matter.registered.values(),
      ].map(accessory => ({ ...accessory, handlers: undefined }))
    }
  })

  it('still updates them, and removes one that is turned off', async () => {
    const { platform, matter } = makePlatform(await savedAccessories({ ...everything, ipaddress: '192.168.1.20' }))
    const rainbird = await setUpController(platform, { ...everything, ipaddress: '10.0.0.5', showRainSensor: false })

    rainbird.isActive = () => true
    rainbird.emit('status')

    expect(matter.state.get('192.168.1.20-ESP-valve-1-a1b2 valveConfigurationAndControl')).toEqual({ currentState: 1, targetState: 1 })
    expect([
      ...matter.registered.values(),
    ].map(({ model }) => model)).not.toContain('WR2')
    expect(matter.unregisterPlatformAccessories).toHaveBeenCalledTimes(1)
  })

  it('does not take the accessories of another controller', async () => {
    const saved = await savedAccessories({ ...everything, ipaddress: '192.168.1.20', serialNumber: 'other' })
    const { platform, matter } = makePlatform(saved)

    await setUpController(platform, { ...everything, ipaddress: '10.0.0.5' })

    expect(matter.registered.size).toBe(8)
    expect(uuids(matter.registered.values()).every(uuid => uuid.startsWith('10.0.0.5-'))).toBe(true)
  })

  it('does not mix up two controllers that both report no serial number', async () => {
    const serialNumber = '00000000000000'
    const first = { ...everything, ipaddress: '192.168.1.20', serialNumber }
    const second = { ...everything, ipaddress: '192.168.1.21', serialNumber }
    const { platform, matter } = makePlatform(await savedAccessories(first))
    platform.config = {
      devices: [first, second],
      options: {},
    }

    await setUpController(platform, second)
    await setUpController(platform, first)

    expect(matter.registered.size).toBe(16)
    expect(platform.errorLog).not.toHaveBeenCalled()
  })
})

describe('two controllers that both report only zeros as serial number, with matter', () => {
  const serialNumber = '00000000000000'
  const nothing = { includeZones: '' }

  /** Sets up all controllers with what the run before it left in the cache of Homebridge */
  async function restart(devices: Record<string, any>, cached: any[] = []) {
    const { platform, matter } = makePlatform(cached.map(accessory => ({
      ...accessory,
      context: { ...accessory.context },
      handlers: undefined,
    })))
    const controllers = Object.entries(devices).map(([ipaddress, options]) => ({ ...options, ipaddress, serialNumber }))
    platform.config = { devices: controllers, options: {} }
    await Promise.all(controllers.map(controller => setUpController(platform, controller)))
    expect(platform.errorLog).not.toHaveBeenCalled()
    const accessories: any[] = [
      ...platform.matterAccessories.values(),
    ]
    return {
      accessories,
      /** Id of what a controller has */
      of: (address: string) => accessories.filter(({ context }) => context.address === address).map(({ UUID }) => UUID).sort(),
      removed: matter.unregisterPlatformAccessories.mock.calls.flatMap((call: any[]) => call[2].map(({ UUID }: any) => UUID)).sort(),
    }
  }

  it('lose nothing when one moved and the other one has them turned off', async () => {
    const first = await restart({ '10.0.0.1': everything, '10.0.0.2': nothing })
    let cached = first.accessories

    // Twice, as the id of what moved still has the old address
    for (let run = 1; run <= 2; run++) {
      const { accessories, of, removed } = await restart({ '10.0.0.2': nothing, '10.0.0.9': everything }, cached)
      expect(removed).toEqual([])
      expect(of('10.0.0.9')).toEqual(first.of('10.0.0.1'))
      expect(of('10.0.0.2')).toEqual(first.of('10.0.0.2'))
      cached = accessories
    }
  })

  it('still lose what is turned off after a move', async () => {
    const first = await restart({ '10.0.0.1': everything, '10.0.0.2': everything })

    const { of, removed } = await restart({ '10.0.0.2': everything, '10.0.0.9': nothing }, first.accessories)

    expect(removed).toEqual(first.of('10.0.0.1').filter(uuid => uuid !== `10.0.0.1-ESP-${serialNumber}`))
    expect(of('10.0.0.2')).toEqual(first.of('10.0.0.2'))
  })

  it('lose nothing when both moved, and do not share them', async () => {
    const first = await restart({ '10.0.0.1': everything, '10.0.0.2': nothing })
    // As an older version saved it
    let cached = first.accessories.map(accessory => ({
      ...accessory,
      context: { ...accessory.context, address: undefined },
    }))

    for (let run = 1; run <= 2; run++) {
      const { accessories, of, removed } = await restart({ '10.0.1.2': nothing, '10.0.1.1': everything }, cached)
      expect(removed).toEqual([])
      expect(of('10.0.1.1')).toHaveLength(8)
      expect(of('10.0.1.2')).toHaveLength(1)
      expect([
        ...of('10.0.1.1'),
        ...of('10.0.1.2'),
      ].sort()).toEqual(first.accessories.map(({ UUID }) => UUID).sort())
      cached = accessories
    }
  })

  it('lose what is turned off, also for a single controller that moved', async () => {
    const first = await restart({ '10.0.0.1': everything })

    const { removed } = await restart({ '10.0.0.9': nothing }, first.accessories)

    expect(removed).toHaveLength(7)
  })
})
