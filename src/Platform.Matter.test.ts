/**
 * Matter valves and switches after a restart.
 *
 * Homebridge restores a Matter accessory without its command handlers, as
 * functions cannot be saved, and an update does not take them. Tapping a valve
 * in Home then showed it as open while the controller was never told.
 */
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
    deviceTypes: {},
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
    publishExternalAccessories: vi.fn(async () => {}),
  }
}

function makePlatform(cached: any[] = []) {
  const matter = makeMatterApi()
  const platform: any = Object.create(RainbirdMatterPlatform.prototype)
  Object.assign(platform, {
    api: { matter },
    matterAccessories: new Map(),
    registeredMatterUuids: new Set(),
    wantedMatterAccessories: new Map(),
    matterSubscriptions: new Map(),
    debugLog: vi.fn(),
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
