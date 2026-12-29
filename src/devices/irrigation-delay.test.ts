/**
 * The switch that delays watering, when the controller does not answer.
 *
 * The library does not throw then. It logs it, and says that the delay is 0 days,
 * so the switch showed "off" while watering was delayed. The real library is used
 * here, as a new version that logs another text would hide it again.
 */
import * as hap from '@homebridge/hap-nodejs'
import { RainBirdService } from 'rainbird'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { RainbirdMatterPlatform } from '../Platform.Matter.js'
import { DelayIrrigationSwitch } from './DelayIrrigationSwitch.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/** The real library, with nothing behind this address. A number of days is what the controller answers. */
function makeRainbird(days?: number) {
  const rainbird: any = new RainBirdService({
    address: '127.0.0.1:1',
    password: 'x',
    refreshRate: 0,
    showRequestResponse: false,
    syncTime: false,
  })
  rainbird._metadata = {
    model: 'ESP',
    serialNumber: 'a1b2',
    version: '2.9',
    zones: [],
  }
  const answer = (value?: number) => {
    rainbird._client.getIrrigationDelay = vi.fn(async () => value === undefined
      ? undefined // what the client gives after a failed request
      : { days: value })
  }
  if (days !== undefined) {
    answer(days)
  }
  return { rainbird, answer }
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

describe('the delay switch in homekit', () => {
  function setUp(rainbird: any) {
    const accessory: any = Object.assign(new hap.Accessory('Delay', hap.uuid.generate('Delay')), { context: {} })
    const platform: any = {
      api: { hap },
      log: makeLog(),
      config: { options: {} },
      platformLogging: 'standard',
      commands: () => [],
    }
    void new DelayIrrigationSwitch(platform, accessory, { irrigationDelay: 2 } as any, rainbird)
    return accessory.getService(hap.Service.Switch).getCharacteristic(hap.Characteristic.On)
  }

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setInterval'],
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows if there is a delay', async () => {
    const { rainbird, answer } = makeRainbird(2)
    const on = setUp(rainbird)

    expect(await on.handleGetRequest()).toBe(true)
    answer(0)
    expect(await on.handleGetRequest()).toBe(false)
    expect(rainbird.listenerCount('log')).toBe(0)
  })

  it('does not say "off" when the controller does not answer', async () => {
    const { rainbird } = makeRainbird()
    const on = setUp(rainbird)

    await expect(on.handleGetRequest()).rejects.toBe(hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE)
    expect(rainbird.listenerCount('log')).toBe(0)
  })

  it('sets and ends the delay, and says so when that does not work', async () => {
    const { rainbird } = makeRainbird()
    const on = setUp(rainbird)

    await expect(on.handleSetRequest(true)).rejects.toBe(hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE)
    await expect(on.handleSetRequest(false)).rejects.toBe(hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE)

    rainbird._client.setIrrigstionDelay = vi.fn(async () => {})
    await on.handleSetRequest(true)
    await on.handleSetRequest(false)
    expect(rainbird._client.setIrrigstionDelay.mock.calls).toEqual([
      [2],
      [0],
    ])
    expect(rainbird.listenerCount('log')).toBe(0)
  })

  it('keeps what it shows when the hourly update fails', async () => {
    const { rainbird, answer } = makeRainbird(2)
    const on = setUp(rainbird)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(on.value).toBe(true)

    answer(undefined)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(on.value).toBe(true)

    answer(0)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(on.value).toBe(false)
  })
})

it('the delay switch in matter refuses a command that did not reach the controller', async () => {
  const { rainbird } = makeRainbird()
  const platform: any = new RainbirdMatterPlatform(makeLog(), {
    platform: 'Rainbird',
    devices: [],
    options: { logging: 'standard' },
  } as any, {
    hap,
    on: vi.fn(),
    matter: {
      uuid: {
        generate: (seed: string) => seed,
      },
      deviceTypes: {},
      registerPlatformAccessories: vi.fn(async () => {}),
      updateAccessoryState: vi.fn(async () => {}),
    },
  } as any)
  await platform.registerMatterDelayIrrigationSwitch({ ipaddress: '10.0.0.1', showDelayIrrigationSwitch: true, irrigationDelay: 3 }, rainbird)
  const [[, , [{ handlers }]]] = platform.matterApi.registerPlatformAccessories.mock.calls

  await expect(handlers.onOff.on()).rejects.toThrow('Failed Request')
  await expect(handlers.onOff.off()).rejects.toThrow('Failed Request')

  rainbird._client.setIrrigstionDelay = vi.fn(async () => {})
  await handlers.onOff.on()
  await handlers.onOff.off()
  expect(rainbird._client.setIrrigstionDelay.mock.calls).toEqual([
    [3],
    [0],
  ])
  platform.handlers.forEach((handler: any) => handler.shutdown())
})

describe('the delay switch in matter', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function setUp(rainbird: any, saved?: boolean, options: any = {}) {
    const state = new Map<string, any>()
    const matter: any = {
      uuid: {
        generate: (seed: string) => seed,
      },
      deviceTypes: {},
      registerPlatformAccessories: vi.fn(async (_plugin: string, _platform: string, [accessory]: any[]) => {
        state.set('onOff', accessory.clusters.onOff)
      }),
      unregisterPlatformAccessories: vi.fn(async () => {}),
      publishExternalAccessories: vi.fn(async () => {}),
      updateAccessoryState: vi.fn(async (_uuid: string, cluster: string, attributes: any) => {
        state.set(cluster, attributes)
      }),
    }
    const events = new Map<string, () => void>()
    const device: any = {
      ipaddress: '10.0.0.1',
      password: 'x',
      showDelayIrrigationSwitch: true,
      ...options,
    }
    const platform: any = new RainbirdMatterPlatform(makeLog(), {
      platform: 'Rainbird',
      devices: [device],
      options: { logging: 'standard' },
    } as any, {
      hap,
      matter,
      on: (event: string, listener: () => void) => events.set(event, listener),
    } as any)
    if (saved !== undefined) {
      platform.configureMatterAccessory({
        UUID: '10.0.0.1-ESP-delay-a1b2',
        displayName: 'Delay',
        model: 'ESP-delay',
        serialNumber: 'a1b2',
        clusters: {
          onOff: { onOff: saved },
        },
        context: { deviceId: '10.0.0.1-ESP-delay-a1b2' },
      })
    }
    await platform.registerMatterDelayIrrigationSwitch(device, rainbird)
    return {
      matter,
      platform,
      device,
      shutdown: events.get('shutdown')!,
      on: () => state.get('onOff')?.onOff,
      reachable: () => state.get('bridgedDeviceBasicInformation')?.reachable ?? true,
    }
  }

  it('goes off when the days are over', async () => {
    const { rainbird, answer } = makeRainbird(2)
    const { on, reachable } = await setUp(rainbird)
    expect(on()).toBe(true)
    expect(reachable()).toBe(true)

    answer(0)
    await vi.advanceTimersByTimeAsync(HOUR - 1)
    expect(rainbird._client.getIrrigationDelay).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(on()).toBe(false)

    answer(1)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(on()).toBe(true)
  })

  it.each([true, false])('keeps what was saved (%s) when the first read fails, and asks again soon', async (saved) => {
    const { rainbird, answer } = makeRainbird()
    answer(undefined)
    const { on, reachable } = await setUp(rainbird, saved)
    expect(on()).toBe(saved)
    expect(reachable()).toBe(false)

    // Longer waits each time
    await vi.advanceTimersByTimeAsync(3 * MINUTE)
    expect(rainbird._client.getIrrigationDelay).toHaveBeenCalledTimes(3)
    expect(reachable()).toBe(false)

    answer(saved
      ? 0
      : 3)
    await vi.advanceTimersByTimeAsync(5 * MINUTE)
    expect(on()).toBe(!saved)
    expect(reachable()).toBe(true)
    // And then every hour again
    await vi.advanceTimersByTimeAsync(HOUR - 1)
    expect(rainbird._client.getIrrigationDelay).toHaveBeenCalledTimes(1)
  })

  it('keeps what it shows when a later read fails', async () => {
    const { rainbird, answer } = makeRainbird(2)
    const { on, reachable } = await setUp(rainbird)

    answer(undefined)
    await vi.advanceTimersByTimeAsync(HOUR + 10 * MINUTE)

    expect(on()).toBe(true)
    expect(reachable()).toBe(true)
  })

  it.each([
    [
      'it is turned off in the settings',
      ({ platform, device, rainbird }: any) => platform.registerMatterDelayIrrigationSwitch({ ...device, showDelayIrrigationSwitch: false }, rainbird),
    ],
    [
      'homebridge stops',
      ({ shutdown }: any) => shutdown(),
    ],
  ])('asks nothing any more when %s', async (_name, stop) => {
    const { rainbird } = makeRainbird(2)
    const parts = await setUp(rainbird)
    rainbird._client.getIrrigationDelay.mockClear()

    await stop({ ...parts, rainbird })
    await vi.advanceTimersByTimeAsync(3 * HOUR)

    expect(rainbird._client.getIrrigationDelay).not.toHaveBeenCalled()
  })
})
