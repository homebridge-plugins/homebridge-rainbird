/**
 * Restored HomeKit accessories while their controller has not answered yet.
 *
 * The rainbird library keeps trying until the controller answers, so this can
 * take long after a power cut. HomeKit must not say that the water was stopped
 * when nothing was sent, and everything has to work once the controller is there.
 */
import * as hap from '@homebridge/hap-nodejs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { RainbirdPlatform } from './Platform.HAP.js'

const { answers } = vi.hoisted(() => ({
  answers: new Map<string, Promise<void>>(),
}))

vi.mock('rainbird', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    LogLevel: {},
    RainBirdService: class extends EventEmitter {
      model = 'ESP-Me'
      version = '2.9'
      zones = [1, 2]
      serialNumber: string

      constructor(private options: { address: string }) {
        super()
        this.serialNumber = `serial-${options.address}`
      }

      async init() {
        await answers.get(this.options.address)
        return this
      }

      getCommandSupport = async (command: number) => command === 0x3A // test zone
      getControllerFirmwareVersion = async () => '2.9'
      getIrrigationDelay = async () => 0
      setIrrigationDelay = async () => {}
      isActive = () => false
      isInUse = () => false
      isProgramRunning = () => false
      remainingDuration = () => 0
      refreshStatus = () => {}
      activateZone = () => {}
      deactivateZone = async () => {}
      deactivateAllZones = () => {}
      startProgram = async () => {}
      stopIrrigation = async () => {}
      testZone = async () => {}
      toJSON = () => ({})
    },
  }
})

const { SERVICE_COMMUNICATION_FAILURE, SUCCESS } = hap.HAPStatus

/** A HAP accessory with the `context` that Homebridge adds to it. */
class PluginAccessory extends hap.Accessory {
  context: any = {}
}

function start(ips: string[], cached: PluginAccessory[] = []) {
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
  }
  const config: any = {
    platform: 'Rainbird',
    options: { logging: 'standard' },
    devices: ips.map(ipaddress => ({
      ipaddress,
      password: 'x',
      showZoneValve: true,
      includeZones: '0',
      showProgramASwitch: true,
      showStopIrrigationSwitch: true,
      showDelayIrrigationSwitch: true,
      showTestZoneSwitch: true,
    })),
  }
  const platform = new RainbirdPlatform(log, config, api)
  cached.forEach(accessory => platform.configureAccessory(accessory as any))
  void (platform as any).discoverDevices()
  return { log, platform, accessories: platform.accessories as unknown as PluginAccessory[] }
}

/** Every valve and switch, as "accessory / service" and its characteristic */
function commands(accessories: PluginAccessory[]) {
  return accessories.flatMap(accessory => accessory.services.flatMap(service =>
    [hap.Characteristic.Active, hap.Characteristic.On]
      .filter(command => service.testCharacteristic(command))
      .map(command => ({
        name: `${accessory.displayName} / ${service.displayName}`,
        command: service.getCharacteristic(command),
      }))))
}

/** What HomeKit gets back when it uses each of them */
async function press(accessories: PluginAccessory[]) {
  return Promise.all(commands(accessories).map(({ name, command }) => command.handleSetRequest(command.value === true)
    .then(() => [name, SUCCESS], (status: number) => [name, status])))
}

const names = (accessories: PluginAccessory[]) => commands(accessories).map(({ name }) => name)
const all = (accessories: PluginAccessory[], status: number) => names(accessories).map(name => [name, status])

describe('a controller that does not answer yet', () => {
  let saved: PluginAccessory[]

  beforeEach(async () => {
    vi.useFakeTimers()
    answers.clear()
    // What an earlier run left in the cache of Homebridge
    const { accessories } = start(['10.0.0.1'])
    await vi.advanceTimersByTimeAsync(100)
    saved = accessories.map((accessory) => {
      const copy = hap.Accessory.deserialize(hap.Accessory.serialize(accessory)) as PluginAccessory
      copy.context = accessory.context
      return copy
    })
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('has its commands refused, and accepted once it is set up', async () => {
    let answer!: () => void
    answers.set('10.0.0.1', new Promise(resolve => answer = resolve))
    const { accessories } = start(['10.0.0.1'], saved)
    await vi.advanceTimersByTimeAsync(100)

    // The irrigation system, its 2 zones, 2 valves, 2 zone tests, 1 program, stop and delay
    expect(names(accessories)).toHaveLength(10)
    expect(await press(accessories)).toEqual(all(accessories, SERVICE_COMMUNICATION_FAILURE))

    answer()
    await vi.advanceTimersByTimeAsync(100)
    expect(accessories).toHaveLength(saved.length)
    // Not even the first values that the plugin sets itself were refused
    expect(commands(accessories).map(({ command }) => command.statusCode)).toEqual(names(accessories).map(() => SUCCESS))
    // Each of them now has the handler of its device class
    expect(commands(accessories).every(({ command }) => (command as any).setHandler)).toBe(true)
    expect(await press(accessories)).toEqual(all(accessories, SUCCESS))
  })

  it('does not keep the controllers after it from being set up', async () => {
    answers.set('10.0.0.1', new Promise(() => {}))
    const { accessories } = start(['10.0.0.1', '10.0.0.2'])
    await vi.advanceTimersByTimeAsync(100)

    expect(new Set(accessories.map(accessory => accessory.context.deviceID))).toEqual(new Set(['serial-10.0.0.2']))
    expect(accessories).toHaveLength(8)
  })
})
