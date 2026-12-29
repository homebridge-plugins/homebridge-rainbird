/* Copyright(C) 2021-2024, donavanbecker (https://github.com/donavanbecker) & mantorok1 (https://github.com/mantorok1). All rights reserved.
 *
 * DelayIrrigationSwitch.ts: @homebridge-plugins/homebridge-rainbird.
 */
import type { CharacteristicValue, PlatformAccessory, Service } from 'homebridge'
import type { RainBirdService } from 'rainbird'

import type { RainbirdPlatform } from '../Platform.HAP.js'
import type { devicesConfig } from '../settings.js'

import { DeviceBase } from './DeviceBase.js'

/**
 * The library does not throw when a request for the delay fails. It only logs it, and a
 * read then gives 0 days, as if there is no delay. So this throws what it logs.
 */
async function orThrow<T>(rainbird: RainBirdService, failed: RegExp, request: () => Promise<T>): Promise<T> {
  let failure: string | undefined
  const watch = ({ message }: { message: string }) => {
    if (failed.test(message)) {
      failure = message
    }
  }
  rainbird.on('log', watch)
  try {
    const result = await request()
    if (failure) {
      throw new Error(failure)
    }
    return result
  } finally {
    rainbird.off('log', watch)
  }
}

/** The number of days that watering is delayed. Throws when the controller does not say. */
export function readIrrigationDelay(rainbird: RainBirdService): Promise<number> {
  return orThrow(rainbird, /^Failed to get irrigation delay/, () => rainbird.getIrrigationDelay())
}

/** Delay watering for a number of days. Throws when that did not reach the controller. */
export function writeIrrigationDelay(rainbird: RainBirdService, days: number): Promise<void> {
  return orThrow(rainbird, /^Failed to set irrigation delay|^Failed Request:.*\[IrrigationDelaySetRequest\]/, () => rainbird.setIrrigationDelay(days))
}

export class DelayIrrigationSwitch extends DeviceBase {
  // Service
  private service: Service

  constructor(
    readonly platform: RainbirdPlatform,
    accessory: PlatformAccessory,
    device: devicesConfig,
    rainbird: RainBirdService,
  ) {
    super(platform, accessory, device, rainbird)

    // Delay Irrigation Switch Service
    this.debugLog(`Load Switch Service for ${accessory.displayName}`)
    this.service = this.accessory.getService(this.hap.Service.Switch) ?? this.accessory.addService(this.hap.Service.Switch)

    // Add Switch's Characteristics
    this.service
      .setCharacteristic(this.hap.Characteristic.On, false)
      .setCharacteristic(this.hap.Characteristic.Name, accessory.displayName)

    this.service
      .getCharacteristic(this.hap.Characteristic.On)
      .onGet(async () => {
        const state = await this.readState().catch(() => {
          // The library has logged why. Not "off", as that is not known
          throw new this.hap.HapStatusError(this.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE)
        })
        this.debugLog(`${this.constructor.name}: ${this.accessory.displayName} On: ${state}`)
        return state
      })
      .onSet(async (value: CharacteristicValue) => {
        this.debugLog(`${this.constructor.name}: ${this.accessory.displayName}, Set On: ${value}`)
        try {
          await writeIrrigationDelay(this.rainbird!, value
            ? this.device.irrigationDelay!
            : 0)
        } catch (e: any) {
          this.errorLog(`The irrigation delay could not be changed: ${e.message}`)
          throw new this.hap.HapStatusError(this.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE)
        }
      })

    // A rejection in a timer callback is unhandled and ends the process, so the
    // hourly refresh has to swallow its own failures
    setInterval(async () => {
      try {
        await this.updateHomeKitCharacteristics()
      } catch (e: any) {
        this.debugWarnLog(`Hourly refresh failed: ${e?.message ?? e}`)
      }
    }, 3600000) // every hour
  }

  private async readState(): Promise<boolean> {
    return await readIrrigationDelay(this.rainbird!) > 0
  }

  /**
   * Updates the status for each of the HomeKit Characteristics
   */
  private async updateHomeKitCharacteristics(): Promise<void> {
    const state = await this.readState()
    this.service.updateCharacteristic(this.hap.Characteristic.On, state)
    this.debugLog(`${this.constructor.name}: ${this.accessory.displayName} updateCharacteristic On: ${state}`)
  }
}
