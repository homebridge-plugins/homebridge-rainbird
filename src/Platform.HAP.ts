/* Copyright(C) 2021-2024, donavanbecker (https://github.com/donavanbecker) & mantorok1 (https://github.com/mantorok1). All rights reserved.
 *
 * Platform.HAP.ts: @homebridge-plugins/homebridge-rainbird.
 */
import type { API, Characteristic, DynamicPlatformPlugin, HAP, Logging, PlatformAccessory } from 'homebridge'

import type { devicesConfig, RainbirdPlatformConfig } from './settings.js'

import { readFileSync } from 'node:fs'

import { LogLevel, RainBirdService } from 'rainbird'

import { ContactSensor } from './devices/ContactSensor.js'
import { DelayIrrigationSwitch } from './devices/DelayIrrigationSwitch.js'
import { IrrigationSystem } from './devices/IrrigationSystem.js'
import { LeakSensor } from './devices/LeakSensor.js'
import { ProgramSwitch } from './devices/ProgramSwitch.js'
import { StopIrrigationSwitch } from './devices/StopIrrigationSwitch.js'
import { TestZoneSwitch } from './devices/TestZoneSwitch.js'
import { ZoneValve } from './devices/ZoneValve.js'
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js'
import { hasSerialNumber, retryDelayMs } from './utils.js'

interface ControllerCapabilities {
  supportsControllerFirmwareVersion: boolean
  supportsRetrieveSchedule: boolean
  supportsWaterBudget: boolean
  supportsZonesSeasonalAdjustFactor: boolean
  supportsTestZone: boolean
  supportsControllerEventTimestamp: boolean
  supportsStackRunZone: boolean
}

type ControllerMetaData = Awaited<ReturnType<RainBirdService['init']>>

const COMMAND_ID_CONTROLLER_FIRMWARE_VERSION = 0x0B
const COMMAND_ID_RETRIEVE_SCHEDULE = 0x20
const COMMAND_ID_WATER_BUDGET = 0x30
const COMMAND_ID_ZONES_SEASONAL_ADJUST_FACTOR = 0x32
const COMMAND_ID_TEST_ZONE = 0x3A
const COMMAND_ID_CONTROLLER_EVENT_TIMESTAMP = 0x4A
const COMMAND_ID_STACK_RUN_ZONE = 0x4B
const UNKNOWN_FIRMWARE_VERSION = 'Unknown'

/**
 * HomebridgePlatform
 * This class is the main constructor for your plugin, this is where you should
 * parse the user config and discover/register accessories with Homebridge.
 */
export class RainbirdPlatform implements DynamicPlatformPlugin {
  public accessories: PlatformAccessory[]
  private readonly handlers: object[] = []
  private readonly controllerCapabilities = new Map<RainBirdService, ControllerCapabilities>()
  /** The controller addresses that the restored accessories were last used for */
  protected readonly savedAddresses: Set<string | undefined> = new Set()
  public readonly api: API
  public readonly log: Logging
  protected readonly hap: HAP
  public config!: RainbirdPlatformConfig

  platformConfig!: RainbirdPlatformConfig
  platformLogging!: RainbirdPlatformConfig['logging']
  platformRefreshRate!: RainbirdPlatformConfig['refreshRate']
  platformPushRate!: RainbirdPlatformConfig['pushRate']
  version!: string

  constructor(
    log: Logging,
    config: RainbirdPlatformConfig,
    api: API,
  ) {
    this.accessories = []
    this.api = api
    this.hap = this.api.hap
    this.log = log
    // only load if configured
    if (!config) {
      return
    }

    // Plugin options into our config variables.
    this.config = {
      platform: 'Rainbird',
      name: config.name,
      devices: config.devices,
      options: config.options,
    }

    // Plugin Configuration
    this.getPlatformLogSettings()
    this.getPlatformRateSettings()
    this.getPlatformConfigSettings()
    this.getVersion()

    // Finish initializing the platform
    this.debugLog(`Finished initializing platform: ${config.name}`);

    // verify the config
    (async () => {
      try {
        this.verifyConfig()
        this.debugLog('Config OK')
      } catch (e: any) {
        this.errorLog(`Verify Config, Error Message: ${e.message}, Submit Bugs Here: https://bit.ly/homebridge-rainbird-bug-report`)
        this.debugErrorLog(`Verify Config, Error: ${e}`)
      }
    })()

    // When this event is fired it means Homebridge has restored all cached accessories from disk.
    // Dynamic Platform plugins should only register new accessories after this event was fired,
    // in order to ensure they weren't added to homebridge already. This event can also be used
    // to start discovery of new accessories.
    // Stop every device's polling and status subscriptions on the way out
    this.api.on('shutdown', () => {
      this.handlers.forEach((handler) => {
        (handler as { shutdown?: () => void }).shutdown?.()
      })
    })

    this.api.on('didFinishLaunching', async () => {
      this.debugLog('Executed didFinishLaunching callback')
      try {
        await this.discoverDevices()
      } catch (e: any) {
        this.errorLog(`Failed to Discover Devices, ${JSON.stringify(e.message)}`)
      }
    })
  }

  /**
   * This function is invoked when homebridge restores cached accessories from disk at startup.
   * It should be used to setup event handlers for characteristics and update respective values.
   */
  configureAccessory(accessory: PlatformAccessory) {
    this.infoLog(`Loading accessory from cache: ${accessory.displayName}`)

    this.refuseCommands(accessory)

    // add the restored accessory to the accessories cache so we can track if it has already been registered
    this.accessories.push(accessory)
    this.savedAddresses.add(accessory.context?.device?.ipaddress)
  }

  /**
   * Refuse commands to a restored accessory until its controller is set up, which
   * can take long when the controller does not answer. Without a handler, HomeKit
   * accepts a command to stop the water that never reaches the controller.
   * DeviceBase takes these handlers off again.
   */
  private refuseCommands(accessory: PlatformAccessory): void {
    const { HapStatusError, HAPStatus } = this.hap
    for (const command of this.commands(accessory)) {
      command.onSet(() => {
        throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
      })
    }
  }

  /** The valves and switches of an accessory: what its device class handles commands for */
  public commands(accessory: PlatformAccessory): Characteristic[] {
    return accessory.services.flatMap(service => [this.hap.Characteristic.Active, this.hap.Characteristic.On]
      .filter(command => service.testCharacteristic(command))
      .map(command => service.getCharacteristic(command)))
  }

  /**
   * Finds the cached accessory for an id. The id includes the controller's IP
   * address, so a controller that moves to a new address gets a new id, and the
   * Home app would get a second copy without its rooms or automations (#613).
   * So fall back to the cached accessory with the same serial number and model.
   * One that is not wanted will be removed, so then it has to be certain.
   */
  findCachedAccessory(uuid: string, device: devicesConfig, rainbird: RainBirdService, model: string, wanted: boolean): PlatformAccessory | undefined {
    const find = (answer: 'yes' | 'maybe') => this.accessories.find(accessory =>
      accessory.context?.model === model && this.isAccessoryOf(accessory, device, rainbird) === answer)
    const certain = this.accessories.find(accessory => accessory.UUID === uuid) ?? find('yes')
    if (certain || !wanted) {
      return certain
    }
    const moved = find('maybe')
    if (moved) {
      moved.context.device = device // at once, so that the other controller does not take it as well
    }
    return moved
  }

  /** Whether a HomeKit accessory belongs to a controller */
  protected isAccessoryOf(accessory: PlatformAccessory, device: devicesConfig, rainbird: RainBirdService): 'yes' | 'maybe' | 'no' {
    const { deviceID, model, device: savedDevice } = accessory.context ?? {}
    return this.belongsTo(device, rainbird.serialNumber, {
      uuid: accessory.UUID,
      serialNumber: deviceID,
      address: savedDevice?.ipaddress,
    }, address => this.api.hap.uuid.generate(`${address}-${model}-${rainbird.serialNumber}`))
  }

  /**
   * Whether something that was saved belongs to a controller. The serial number says
   * so, but not all controllers have one. Then the addresses decide: a controller
   * that has nothing saved for its address can be one that moved. It is only 'maybe'
   * when another controller can have moved as well.
   */
  protected belongsTo(
    device: devicesConfig,
    serialNumber: string,
    saved: { uuid: string, serialNumber?: string, address?: string },
    uuidFor: (address?: string) => string,
  ): 'yes' | 'maybe' | 'no' {
    if (saved.serialNumber !== serialNumber) {
      return 'no'
    }
    if (hasSerialNumber(serialNumber) || saved.uuid === uuidFor(device.ipaddress)) {
      return 'yes'
    }
    const others = this.config.devices!.map(({ ipaddress }) => ipaddress).filter(address => address !== device.ipaddress)
    if (others.some(address => saved.uuid === uuidFor(address) || saved.address === address)) {
      return 'no'
    }
    if (!others.length || saved.address === device.ipaddress) {
      return 'yes'
    }
    if (this.savedAddresses.has(device.ipaddress)) {
      return 'no'
    }
    return others.every(address => this.savedAddresses.has(address))
      ? 'yes'
      : 'maybe'
  }

  protected registerHandler<T extends object>(handler: T): T {
    this.handlers.push(handler)
    return handler
  }

  private createPlatformAccessory(displayName: string, uuid: string): PlatformAccessory {
    const PlatformAccessoryCtor = this.api.platformAccessory
    return new PlatformAccessoryCtor(displayName, uuid)
  }

  public supportsStackRunZone(rainbird: RainBirdService): boolean {
    return this.controllerCapabilities.get(rainbird)?.supportsStackRunZone ?? false
  }

  protected async detectControllerCapabilities(rainbird: RainBirdService): Promise<ControllerCapabilities> {
    const capabilities: ControllerCapabilities = {
      supportsControllerFirmwareVersion: await rainbird.getCommandSupport(COMMAND_ID_CONTROLLER_FIRMWARE_VERSION),
      supportsRetrieveSchedule: await rainbird.getCommandSupport(COMMAND_ID_RETRIEVE_SCHEDULE),
      supportsWaterBudget: await rainbird.getCommandSupport(COMMAND_ID_WATER_BUDGET),
      supportsZonesSeasonalAdjustFactor: await rainbird.getCommandSupport(COMMAND_ID_ZONES_SEASONAL_ADJUST_FACTOR),
      supportsTestZone: await rainbird.getCommandSupport(COMMAND_ID_TEST_ZONE),
      supportsControllerEventTimestamp: await rainbird.getCommandSupport(COMMAND_ID_CONTROLLER_EVENT_TIMESTAMP),
      supportsStackRunZone: await rainbird.getCommandSupport(COMMAND_ID_STACK_RUN_ZONE),
    }
    return capabilities
  }

  private async logControllerEnhancements(rainbird: RainBirdService, capabilities: ControllerCapabilities): Promise<void> {
    this.debugLog(`Controller capabilities: ${JSON.stringify(capabilities)}`)

    // Some controllers (e.g. the ST8x-WiFi2) answer getCommandSupport(...) with `true`
    // for an enhancement and then return `undefined` from the enhancement getter itself.
    // The rainbird library types these getters as always-defined (number / number[]), so
    // without these guards the seasonal-adjust branch dereferences `.length` on `undefined`
    // and throws. Discovery wraps this in a try/catch that reports any throw as "Failed to
    // connect to RainBird controller", so a fully reachable controller looks like a network
    // failure and no accessories are created (#595). Treat a missing value as "not reported".
    if (capabilities.supportsWaterBudget) {
      for (const program of [0, 1, 2, 3]) {
        const waterBudget: number | undefined = await rainbird.getWaterBudget(program)
        if (waterBudget !== undefined) {
          this.debugLog(`Program ${program} water budget: ${waterBudget}%`)
        }
      }
    }

    if (capabilities.supportsZonesSeasonalAdjustFactor) {
      for (const program of [0, 1, 2, 3]) {
        const seasonalAdjust: number[] | undefined = await rainbird.getZonesSeasonalAdjustFactor(program)
        if (seasonalAdjust !== undefined && seasonalAdjust.length > 0) {
          this.debugLog(`Program ${program} zones seasonal adjust: ${JSON.stringify(seasonalAdjust)}`)
        }
      }
    }

    if (capabilities.supportsControllerEventTimestamp) {
      const timestamp: number | undefined = await rainbird.getControllerEventTimestamp(0)
      if (timestamp !== undefined && timestamp > 0) {
        this.debugLog(`Controller event timestamp(0): ${new Date(timestamp * 1000).toISOString()}`)
      }
    }
  }

  /**
   * Verify the config passed to the plugin is valid
   */
  verifyConfig() {
    this.initialiseConfig()

    // Apply the defaults first. These used to come after the device checks, so a
    // single incomplete device entry - someone clicking Add Device and saving
    // before typing a password - threw past them and left refreshRate unset for
    // every controller. That either crashed discovery outright or produced
    // `interval(NaN)`, which emits once and never repeats, so polling stopped
    // silently for the whole session.
    this.config.options = this.config.options || {}

    if (!this.config.options.refreshRate) {
      // default 300 seconds (5 minutes)
      this.config.options!.refreshRate! = 300
      this.debugLog('Using Default Refresh Rate.')
    }

    if (!this.config.options.pushRate) {
      // default 100 milliseconds
      this.config.options!.pushRate! = 0.1
      this.debugLog('Using Default Push Rate.')
    }

    if (this.config.devices) {
      for (const device of this.config.devices!) {
        if (!device.ipaddress) {
          throw new Error('The devices config section is missing the "IP Address" in the config, and will be skipped.')
        }
        if (!device.password) {
          throw new Error('The devices config section is missing the "Password" in the config, and will be skipped.')
        }
      }
    } else {
      throw new Error('The devices config section is missing from the config. This device will be skipped.')
    }
  }

  private initialiseConfig(): void {
    for (const device of this.config.devices ?? []) {
      device.showRainSensor = device.showRainSensor ?? false
      device.showValveSensor = device.showValveSensor ?? false
      device.showProgramASwitch = device.showProgramASwitch ?? false
      device.showProgramBSwitch = device.showProgramBSwitch ?? false
      device.showProgramCSwitch = device.showProgramCSwitch ?? false
      device.showProgramDSwitch = device.showProgramDSwitch ?? false
      device.showStopIrrigationSwitch = device.showStopIrrigationSwitch ?? false
      device.showZoneValve = device.showZoneValve ?? false
      device.includeZones = device.includeZones ?? ''
      device.showDelayIrrigationSwitch = device.showDelayIrrigationSwitch ?? false
      device.irrigationDelay = device.irrigationDelay ?? 1
      device.showTestZoneSwitch = device.showTestZoneSwitch ?? false
      device.syncTime = device.syncTime ?? false
      device.showRequestResponse = device.showRequestResponse ?? false
      device.minValueRemainingDuration = device.minValueRemainingDuration ?? 0
      device.maxValueRemainingDuration = device.maxValueRemainingDuration ?? 3600
    }
  }

  /**
   * This method is used to discover the your location and devices.
   */
  protected async discoverDevices(): Promise<void> {
    // Side by side: the library waits until a controller answers, and one that is
    // offline must not keep the others from being set up
    await Promise.all(this.config.devices!.map(async (device) => {
      try {
        const rainbird = new RainBirdService({
          address: device.ipaddress!,
          password: device.password!,
          refreshRate: this.config.options!.refreshRate,
          showRequestResponse: device.showRequestResponse!,
          syncTime: device.syncTime!,
        })
        // Listen for log events
        rainbird.on('log', (log) => {
          switch (log.level) {
            case LogLevel.ERROR:
              this.errorLog(`From Rainbird Library: ${log.message}`)
              break
            case LogLevel.WARN:
              this.warnLog(`From Rainbird Library: ${log.message}`)
              break
            case LogLevel.DEBUG:
              this.debugLog(`From Rainbird Library: ${log.message}`)
              break
            case LogLevel.INFO:
            default:
              this.infoLog(`From Rainbird Library: ${log.message}`)
          }
        })
        const { metaData, capabilities } = await this.untilReady(device, rainbird)
        this.controllerCapabilities.set(rainbird, capabilities)
        // Only for the debug log, so no reason to go without the accessories
        await this.logControllerEnhancements(rainbird, capabilities)
          .catch((e: any) => this.debugLog(`Could not read the extra values of the controller: ${e.message}`))

        // Display device details
        this.infoLog(`Model: ${metaData.model}, [Version: ${metaData.version}, Serial Number: ${metaData.serialNumber}, Zones: ${JSON.stringify(metaData.zones)}]`)
        const irrigationAccessory = await this.runStep(device, () => this.createIrrigationSystem(device, rainbird))
        void this.runStep(device, () => this.createLeakSensor(device, rainbird))

        // With "Delete Device" ticked there is no irrigation accessory. This used
        // to be dereferenced anyway, and the TypeError was caught below and
        // reported as a controller connection failure - so the owner was told
        // their network was broken, and every other accessory for that controller
        // stayed in HomeKit for good, because the calls that remove them were
        // never reached. Each zone is still visited, so those calls can take
        // their own hide_device branch and clean up.
        for (const zoneId of metaData.zones) {
          const configured = irrigationAccessory
            ? irrigationAccessory.context.configured[zoneId] ?? this.hap.Characteristic.IsConfigured.CONFIGURED
            : this.hap.Characteristic.IsConfigured.CONFIGURED
          if (configured === this.hap.Characteristic.IsConfigured.CONFIGURED) {
            void this.runStep(device, () => this.createZoneValve(device, rainbird, zoneId))
            void this.runStep(device, () => this.createContactSensor(device, rainbird, zoneId))
            void this.runStep(device, () => this.createTestZoneSwitch(device, rainbird, zoneId, capabilities.supportsTestZone))
          }
        }
        for (const programId of ['A', 'B', 'C', 'D']) {
          void this.runStep(device, () => this.createProgramSwitch(device, rainbird, programId))
        }
        void this.runStep(device, () => this.createStopIrrigationSwitch(device, rainbird))
        void this.runStep(device, () => this.createDelayIrrigationSwitch(device, rainbird))

        // Handle zone enable/disable
        rainbird.on('zone_enable', (zoneId, enabled) => {
          if (enabled) {
            void this.runStep(device, () => this.createContactSensor(device, rainbird, zoneId))
            void this.runStep(device, () => this.createTestZoneSwitch(device, rainbird, zoneId, capabilities.supportsTestZone))
            // this.createZoneValve(device, rainbird, zoneId);
          } else {
            void this.runStep(device, () => this.removeContactSensor(device, rainbird, zoneId))
            void this.runStep(device, () => this.removeTestZoneSwitch(device, rainbird, zoneId))
            // this.removeZoneValve(device, rainbird, zoneId);
          }
        })
      } catch (e: any) {
        this.errorLog(`Could not set up the RainBird controller at ${device.ipaddress}: ${e.message}`)
      }
    }))
  }

  /**
   * Connect to a controller, and try again until it works. The library waits for one
   * that does not answer, but gives up on an answer that it cannot use, such as when
   * the controller is still starting after a power cut.
   */
  protected async untilReady(device: devicesConfig, rainbird: RainBirdService): Promise<{ metaData: ControllerMetaData, capabilities: ControllerCapabilities }> {
    let metaData: ControllerMetaData | undefined
    for (let failures = 1; ; failures++) {
      try {
        metaData ??= await rainbird.init()
        this.debugLog(JSON.stringify(metaData))
        return { metaData, capabilities: await this.detectControllerCapabilities(rainbird) }
      } catch (e: any) {
        this.errorLog(`Failed to connect to RainBird controller at ${device.ipaddress}: ${e.message}`)

        if (failures === 1) {
          // Provide specific troubleshooting guidance based on error type
          if (e.message?.includes('ECONNREFUSED')) {
            this.errorLog('Connection refused - Troubleshooting steps:')
            this.errorLog('  1. Verify the RainBird controller is powered on and connected to your network')
            this.errorLog('  2. Check that the IP address in your config matches your controller\'s actual IP')
            this.errorLog('  3. Ensure your controller is accessible from this device (try pinging the IP)')
            this.errorLog('  4. Verify the RainBird LNK WiFi module is properly installed and functioning')
            this.errorLog('  5. Check if your router has "Band Steering" enabled and try disabling it')
            this.errorLog('  6. Ensure your WiFi network is not using channel 13 (not supported by some RainBird modules)')
            this.errorLog('  7. Close the RainBird mobile app if it\'s running (can cause connectivity conflicts)')
          } else if (e.message?.includes('ETIMEDOUT') || e.message?.includes('timeout')) {
            this.errorLog('Connection timeout - The controller may be slow to respond or overloaded')
            this.errorLog('  Try restarting the RainBird controller and check your network connection')
          } else if (e.message?.includes('EHOSTUNREACH')) {
            this.errorLog('Host unreachable - Check your network configuration and firewall settings')
          } else {
            this.errorLog('Connection error - Please check your controller configuration and network settings')
          }
        }

        const wait = retryDelayMs(failures)
        this.errorLog(`Trying the controller at ${device.ipaddress} again in ${wait / 60_000} min. Its accessories do not work until then.`)
        // Not a reason to keep Homebridge from stopping
        await new Promise<void>(resolve => setTimeout(resolve, wait).unref())
      }
    }
  }

  /**
   * One step of the set-up of a controller. An error that nothing catches would stop
   * Homebridge, and it must not keep the other accessories from being set up either.
   */
  protected async runStep<T>(device: devicesConfig, step: () => T | Promise<T>): Promise<T | undefined> {
    try {
      return await step()
    } catch (e: any) {
      this.errorLog(`Could not set up an accessory of the RainBird controller at ${device.ipaddress}: ${e?.message ?? e}`)
      return undefined
    }
  }

  private async createIrrigationSystem(device: devicesConfig, rainbird: RainBirdService) {
    const uuid = this.api.hap.uuid.generate(`${device.ipaddress}-${rainbird!.model}-${rainbird!.serialNumber}`)
    // see if an accessory with the same uuid has already been registered and restored from
    // the cached devices we stored in the `configureAccessory` method above
    const existingAccessory = this.findCachedAccessory(uuid, device, rainbird, rainbird!.model, !device.hide_device)

    if (existingAccessory) {
      // the accessory already exists
      if (!device.hide_device) {
        this.infoLog(`Restoring existing accessory from cache: ${existingAccessory.displayName}`)

        // if you need to update the accessory.context then you should run `api.updatePlatformAccessories`. eg.:
        existingAccessory.displayName = device.configDeviceName
          ? await this.validateAndCleanDisplayName(device.configDeviceName, 'configDeviceName', device.configDeviceName)
          : await this.validateAndCleanDisplayName(rainbird.model, 'model', rainbird.model)
        existingAccessory.context.device = device
        existingAccessory.context.deviceID = rainbird!.serialNumber
        existingAccessory.context.model = rainbird!.model
        existingAccessory.context.FirmwareRevision = await this.FirmwareRevision(rainbird, device)
        this.api.updatePlatformAccessories([existingAccessory])
        // create the accessory handler for the restored accessory
        // this is imported from `platformAccessory.ts`
        this.registerHandler(new IrrigationSystem(this, existingAccessory, device, rainbird))
        this.debugLog(`Irrigation System uuid: ${device.ipaddress}-${rainbird!.model}-${rainbird!.serialNumber}, (${existingAccessory.UUID})`)
        return existingAccessory
      } else {
        this.unregisterPlatformAccessories(existingAccessory)
      }
    } else if (!device.hide_device) {
      // the accessory does not yet exist, so we need to create it
      this.infoLog(`Adding new accessory: ${rainbird!.model}`)

      // create a new accessory
      const accessory = this.createPlatformAccessory(rainbird!.model, uuid)

      // store a copy of the device object in the `accessory.context`
      // the `context` property can be used to store any data about the accessory you may need
      accessory.displayName = device.configDeviceName
        ? await this.validateAndCleanDisplayName(device.configDeviceName, 'configDeviceName', device.configDeviceName)
        : await this.validateAndCleanDisplayName(rainbird.model, 'model', rainbird.model)
      accessory.context.device = device
      accessory.context.deviceID = rainbird!.serialNumber
      accessory.context.model = rainbird!.model
      accessory.context.FirmwareRevision = await this.FirmwareRevision(rainbird, device)
      // create the accessory handler for the newly create accessory
      // this is imported from `platformAccessory.ts`
      this.registerHandler(new IrrigationSystem(this, accessory, device, rainbird))
      this.debugLog(`Irrigation System uuid: ${device.ipaddress}-${rainbird!.model}-${rainbird!.serialNumber}, (${accessory.UUID})`)

      // link the accessory to your platform
      await this.externalOrPlatform(device, accessory)
      this.accessories.push(accessory)
      return accessory
    } else {
      if (this.platformLogging === 'debug') {
        this.errorLog(`Unable to Register new device: ${rainbird!.model}`)
      }
    }
  }

  private async createLeakSensor(device: devicesConfig, rainbird: RainBirdService): Promise<void> {
    const model = 'WR2'
    const leakSensorModel = `${model} Leak Sensor`
    const leakSensorConfigName = device.configDeviceName
      ? `${device.configDeviceName} Leak Sensor`
      : 'Leak Sensor'
    const uuid = this.api.hap.uuid.generate(`${device.ipaddress}-${model}-${rainbird!.serialNumber}`)
    // see if an accessory with the same uuid has already been registered and restored from
    // the cached devices we stored in the `configureAccessory` method above
    const wanted = !device.hide_device && !!device.showRainSensor
    const existingAccessory = this.findCachedAccessory(uuid, device, rainbird, model, wanted)

    if (existingAccessory) {
      // the accessory already exists
      if (wanted) {
        this.infoLog(`Restoring existing accessory from cache: ${existingAccessory.displayName}`)

        // if you need to update the accessory.context then you should run `api.updatePlatformAccessories`. eg.:
        existingAccessory.displayName = leakSensorConfigName
          ? await this.validateAndCleanDisplayName(leakSensorConfigName, 'configDeviceName Leak Sensor', leakSensorConfigName)
          : await this.validateAndCleanDisplayName(leakSensorModel, leakSensorModel, leakSensorModel)
        existingAccessory.context.device = device
        existingAccessory.context.deviceID = rainbird!.serialNumber
        existingAccessory.context.model = model
        existingAccessory.context.FirmwareRevision = await this.FirmwareRevision(rainbird, device)
        this.api.updatePlatformAccessories([existingAccessory])
        // create the accessory handler for the restored accessory
        // this is imported from `platformAccessory.ts`
        this.registerHandler(new LeakSensor(this, existingAccessory, device, rainbird))
        this.debugLog(`Leak Sensor uuid: ${device.ipaddress}-${model}-${rainbird!.serialNumber}, (${existingAccessory.UUID})`)
      } else {
        this.unregisterPlatformAccessories(existingAccessory)
      }
    } else if (wanted) {
      // the accessory does not yet exist, so we need to create it
      this.infoLog(`Adding new accessory: ${model}`)

      // create a new accessory
      const accessory = this.createPlatformAccessory(model, uuid)

      // store a copy of the device object in the `accessory.context`
      // the `context` property can be used to store any data about the accessory you may need
      accessory.displayName = leakSensorConfigName
        ? await this.validateAndCleanDisplayName(leakSensorConfigName, 'configDeviceName Leak Sensor', leakSensorConfigName)
        : await this.validateAndCleanDisplayName(leakSensorModel, leakSensorModel, leakSensorModel)
      accessory.context.device = device
      accessory.context.deviceID = rainbird!.serialNumber
      accessory.context.model = model
      accessory.context.FirmwareRevision = await this.FirmwareRevision(rainbird, device)
      // create the accessory handler for the newly create accessory
      // this is imported from `platformAccessory.ts`
      this.registerHandler(new LeakSensor(this, accessory, device, rainbird))
      this.debugLog(`Leak Sensor uuid: ${device.ipaddress}-${model}-${rainbird!.serialNumber}, (${accessory.UUID})`)

      // link the accessory to your platform
      await this.externalOrPlatform(device, accessory)
      this.accessories.push(accessory)
    } else {
      if (this.platformLogging === 'debug' && device.showRainSensor) {
        this.errorLog(`Unable to Register new device: ${model}`)
      }
    }
  }

  async FirmwareRevision(rainbird: RainBirdService, device: devicesConfig): Promise<string> {
    if (device.firmware) {
      return String(device.firmware)
    }
    const controllerFirmwareVersion = await rainbird.getControllerFirmwareVersion()
    if (controllerFirmwareVersion && controllerFirmwareVersion !== UNKNOWN_FIRMWARE_VERSION) {
      return controllerFirmwareVersion
    }
    return String(rainbird.version ?? this.version)
  }

  async createZoneValve(device: devicesConfig, rainbird: RainBirdService, zoneId: number): Promise<void> {
    const model = `${rainbird!.model}-valve-${zoneId}`
    const uuid = this.api.hap.uuid.generate(`${device.ipaddress}-${model}-${rainbird!.serialNumber}`)
    const name = `Zone ${zoneId}`
    const valveConfigName = device.configDeviceName
      ? `${device.configDeviceName} ${name}`
      : 'Valve'
    const includeZones = device.includeZones!.split(',').map(Number)
    const registerZoneValve = !device.hide_device
      && !!device.showZoneValve
      && (includeZones.includes(0) || includeZones.includes(zoneId))

    // see if an accessory with the same uuid has already been registered and restored from
    // the cached devices we stored in the `configureAccessory` method above
    const existingAccessory = this.findCachedAccessory(uuid, device, rainbird, model, registerZoneValve)

    const irrigationUuid = this.api.hap.uuid.generate(`${device.ipaddress}-${rainbird!.model}-${rainbird!.serialNumber}`)
    const irrigationAccessory = this.findCachedAccessory(irrigationUuid, device, rainbird, rainbird!.model, true)

    if (existingAccessory) {
      // the accessory already exists
      if (registerZoneValve) {
        this.infoLog(`Restoring existing accessory from cache: ${existingAccessory.displayName}`)

        // if you need to update the accessory.context then you should run `api.updatePlatformAccessories`. eg.:
        existingAccessory.displayName = valveConfigName
          ? await this.validateAndCleanDisplayName(valveConfigName, `configDeviceName ${name}`, `${device.configDeviceName} ${name}`)
          : await this.validateAndCleanDisplayName(name, `${name} name`, name)
        existingAccessory.context.device = device
        existingAccessory.context.deviceID = rainbird!.serialNumber
        existingAccessory.context.model = model
        existingAccessory.context.FirmwareRevision = await this.FirmwareRevision(rainbird, device)
        existingAccessory.context.zoneId = zoneId
        this.api.updatePlatformAccessories([existingAccessory])
        // create the accessory handler for the restored accessory
        // this is imported from `platformAccessory.ts`
        this.registerHandler(new ZoneValve(this, existingAccessory, device, rainbird, irrigationAccessory!.context))
        this.debugLog(`Zone Valve uuid: ${device.ipaddress}-${model}-${rainbird!.serialNumber}, (${existingAccessory.UUID})`)
      } else {
        this.unregisterPlatformAccessories(existingAccessory)
      }
    } else if (registerZoneValve) {
      // the accessory does not yet exist, so we need to create it
      this.infoLog(`Adding new accessory: ${model}`)

      // create a new accessory
      const accessory = this.createPlatformAccessory(name, uuid)

      // store a copy of the device object in the `accessory.context`
      // the `context` property can be used to store any data about the accessory you may need
      accessory.displayName = valveConfigName
        ? await this.validateAndCleanDisplayName(valveConfigName, `configDeviceName ${name}`, `${device.configDeviceName} ${name}`)
        : await this.validateAndCleanDisplayName(name, `${name} name`, name)
      accessory.context.device = device
      accessory.context.deviceID = rainbird!.serialNumber
      accessory.context.model = model
      accessory.context.FirmwareRevision = await this.FirmwareRevision(rainbird, device)
      accessory.context.zoneId = zoneId
      // create the accessory handler for the newly create accessory
      // this is imported from `platformAccessory.ts`
      this.registerHandler(new ZoneValve(this, accessory, device, rainbird, irrigationAccessory!.context))
      this.debugLog(`Valve Zone uuid: ${device.ipaddress}-${model}-${rainbird!.serialNumber}, (${accessory.UUID})`)

      // link the accessory to your platform
      await this.externalOrPlatform(device, accessory)
      this.accessories.push(accessory)
    } else {
      if (this.platformLogging === 'debug' && device.showZoneValve) {
        this.errorLog(`Unable to Register new device: ${model}`)
      }
    }
  }

  removeZoneValve(device: devicesConfig, rainbird: RainBirdService, zoneId: number): void {
    const model = `${rainbird!.model}-valve-${zoneId}`
    const uuid = this.api.hap.uuid.generate(`${device.ipaddress}-${model}-${rainbird!.serialNumber}`)
    const cached = this.findCachedAccessory(uuid, device, rainbird, model, false)
    const index = cached
      ? this.accessories.indexOf(cached)
      : -1
    if (index >= 0) {
      this.unregisterPlatformAccessories(this.accessories[index])
      this.accessories.splice(index, 1)
    }
  }

  async createContactSensor(device: devicesConfig, rainbird: RainBirdService, zoneId: number): Promise<void> {
    const model = `${rainbird!.model}-${zoneId}`
    const uuid = this.api.hap.uuid.generate(`${device.ipaddress}-${model}-${rainbird!.serialNumber}`)
    const name = `Zone ${zoneId}`
    const contactSensorConfigName = device.configDeviceName
      ? `${device.configDeviceName} ${name}`
      : 'Contact Sensor'
    // see if an accessory with the same uuid has already been registered and restored from
    // the cached devices we stored in the `configureAccessory` method above
    const wanted = !device.hide_device && !!device.showValveSensor
    const existingAccessory = this.findCachedAccessory(uuid, device, rainbird, model, wanted)

    if (existingAccessory) {
      // the accessory already exists
      if (wanted) {
        this.infoLog(`Restoring existing accessory from cache: ${existingAccessory.displayName}`)

        // if you need to update the accessory.context then you should run `api.updatePlatformAccessories`. eg.:
        existingAccessory.displayName = contactSensorConfigName
          ? await this.validateAndCleanDisplayName(contactSensorConfigName, `configDeviceName ${name}`, contactSensorConfigName)
          : await this.validateAndCleanDisplayName(name, `${name} name`, name)
        existingAccessory.context.device = device
        existingAccessory.context.deviceID = rainbird!.serialNumber
        existingAccessory.context.model = model
        existingAccessory.context.FirmwareRevision = await this.FirmwareRevision(rainbird, device)
        existingAccessory.context.zoneId = zoneId
        this.api.updatePlatformAccessories([existingAccessory])
        // create the accessory handler for the restored accessory
        // this is imported from `platformAccessory.ts`
        this.registerHandler(new ContactSensor(this, existingAccessory, device, rainbird))
        this.debugLog(`Contact Sensor uuid: ${device.ipaddress}-${model}-${rainbird!.serialNumber}, (${existingAccessory.UUID})`)
      } else {
        this.unregisterPlatformAccessories(existingAccessory)
      }
    } else if (wanted) {
      // the accessory does not yet exist, so we need to create it
      this.infoLog(`Adding new accessory: ${model}`)

      // create a new accessory
      const accessory = this.createPlatformAccessory(model, uuid)

      // store a copy of the device object in the `accessory.context`
      // the `context` property can be used to store any data about the accessory you may need
      accessory.displayName = contactSensorConfigName
        ? await this.validateAndCleanDisplayName(contactSensorConfigName, `configDeviceName ${name}`, contactSensorConfigName)
        : await this.validateAndCleanDisplayName(name, `${name} name`, name)
      accessory.context.device = device
      accessory.context.deviceID = rainbird!.serialNumber
      accessory.context.model = model
      accessory.context.FirmwareRevision = await this.FirmwareRevision(rainbird, device)
      accessory.context.zoneId = zoneId
      // create the accessory handler for the newly create accessory
      // this is imported from `platformAccessory.ts`
      this.registerHandler(new ContactSensor(this, accessory, device, rainbird))
      this.debugLog(`Contact Sensor uuid: ${device.ipaddress}-${model}-${rainbird!.serialNumber}, (${accessory.UUID})`)

      // link the accessory to your platform
      await this.externalOrPlatform(device, accessory)
      this.accessories.push(accessory)
    } else {
      if (this.platformLogging === 'debug' && device.showValveSensor) {
        this.errorLog(`Unable to Register new device: ${rainbird!.model}-${zoneId}`)
      }
    }
  }

  removeContactSensor(device: devicesConfig, rainbird: RainBirdService, zoneId: number): void {
    const model = `${rainbird!.model}-${zoneId}`
    const uuid = this.api.hap.uuid.generate(`${device.ipaddress}-${model}-${rainbird!.serialNumber}`)
    const cached = this.findCachedAccessory(uuid, device, rainbird, model, false)
    const index = cached
      ? this.accessories.indexOf(cached)
      : -1
    if (index >= 0) {
      this.unregisterPlatformAccessories(this.accessories[index])
      this.accessories.splice(index, 1)
    }
  }

  async createTestZoneSwitch(device: devicesConfig, rainbird: RainBirdService, zoneId: number, supportsTestZone: boolean): Promise<void> {
    const model = `${rainbird!.model}-test-${zoneId}`
    const uuid = this.api.hap.uuid.generate(`${device.ipaddress}-${model}-${rainbird!.serialNumber}`)
    const name = `Zone ${zoneId} Test`
    const testSwitchConfigName = device.configDeviceName
      ? `${device.configDeviceName} ${name}`
      : 'Test Zone Switch'
    const wanted = !device.hide_device && !!device.showTestZoneSwitch && supportsTestZone
    const existingAccessory = this.findCachedAccessory(uuid, device, rainbird, model, wanted)

    if (existingAccessory) {
      if (wanted) {
        this.infoLog(`Restoring existing accessory from cache: ${existingAccessory.displayName}`)
        existingAccessory.displayName = testSwitchConfigName
          ? await this.validateAndCleanDisplayName(testSwitchConfigName, `configDeviceName ${name}`, testSwitchConfigName)
          : await this.validateAndCleanDisplayName(name, `${name} name`, name)
        existingAccessory.context.device = device
        existingAccessory.context.deviceID = rainbird!.serialNumber
        existingAccessory.context.model = model
        existingAccessory.context.FirmwareRevision = await this.FirmwareRevision(rainbird, device)
        existingAccessory.context.zoneId = zoneId
        this.api.updatePlatformAccessories([existingAccessory])
        this.registerHandler(new TestZoneSwitch(this, existingAccessory, device, rainbird))
        this.debugLog(`Test Zone Switch uuid: ${device.ipaddress}-${model}-${rainbird!.serialNumber}, (${existingAccessory.UUID})`)
      } else {
        this.unregisterPlatformAccessories(existingAccessory)
      }
    } else if (wanted) {
      this.infoLog(`Adding new accessory: ${model}`)
      const accessory = this.createPlatformAccessory(model, uuid)
      accessory.displayName = testSwitchConfigName
        ? await this.validateAndCleanDisplayName(testSwitchConfigName, `configDeviceName ${name}`, testSwitchConfigName)
        : await this.validateAndCleanDisplayName(name, `${name} name`, name)
      accessory.context.device = device
      accessory.context.deviceID = rainbird!.serialNumber
      accessory.context.model = model
      accessory.context.FirmwareRevision = await this.FirmwareRevision(rainbird, device)
      accessory.context.zoneId = zoneId
      this.registerHandler(new TestZoneSwitch(this, accessory, device, rainbird))
      this.debugLog(`Test Zone Switch uuid: ${device.ipaddress}-${model}-${rainbird!.serialNumber}, (${accessory.UUID})`)
      await this.externalOrPlatform(device, accessory)
      this.accessories.push(accessory)
    } else {
      if (this.platformLogging.includes('debug') && device.showTestZoneSwitch) {
        if (!supportsTestZone) {
          this.warnLog(`Skipping Test Zone switch for ${rainbird.model}: controller does not support command 0x${COMMAND_ID_TEST_ZONE.toString(16).toUpperCase()}`)
          return
        }
        this.errorLog(`Unable to Register new device: ${model}`)
      }
    }
  }

  removeTestZoneSwitch(device: devicesConfig, rainbird: RainBirdService, zoneId: number): void {
    const model = `${rainbird!.model}-test-${zoneId}`
    const uuid = this.api.hap.uuid.generate(`${device.ipaddress}-${model}-${rainbird!.serialNumber}`)
    const cached = this.findCachedAccessory(uuid, device, rainbird, model, false)
    const index = cached
      ? this.accessories.indexOf(cached)
      : -1
    if (index >= 0) {
      this.unregisterPlatformAccessories(this.accessories[index])
      this.accessories.splice(index, 1)
    }
  }

  async createProgramSwitch(device: devicesConfig, rainbird: RainBirdService, programId: string): Promise<void> {
    const model = `${rainbird!.model}-pgm-${programId}`
    const uuid = this.api.hap.uuid.generate(`${device.ipaddress}-${model}-${rainbird!.serialNumber}`)
    const name = `Program ${programId}`
    const programSwitchConfigName = device.configDeviceName
      ? `${device.configDeviceName} ${name}`
      : 'Program Switch'
    // see if an accessory with the same uuid has already been registered and restored from
    // the cached devices we stored in the `configureAccessory` method above
    const showProgramSwitch = device[`showProgram${programId}Switch`]
    const wanted = !device.hide_device && !!showProgramSwitch
    const existingAccessory = this.findCachedAccessory(uuid, device, rainbird, model, wanted)

    if (existingAccessory) {
      // the accessory already exists
      if (wanted) {
        this.infoLog(`Restoring existing accessory from cache: ${existingAccessory.displayName}`)

        // if you need to update the accessory.context then you should run `api.updatePlatformAccessories`. eg.:
        existingAccessory.displayName = programSwitchConfigName
          ? await this.validateAndCleanDisplayName(programSwitchConfigName, `configDeviceName ${name}`, programSwitchConfigName)
          : await this.validateAndCleanDisplayName(name, `${name} name`, name)
        existingAccessory.context.device = device
        existingAccessory.context.deviceID = rainbird!.serialNumber
        existingAccessory.context.model = model
        existingAccessory.context.FirmwareRevision = await this.FirmwareRevision(rainbird, device)
        existingAccessory.context.programId = programId
        this.api.updatePlatformAccessories([existingAccessory])
        // create the accessory handler for the restored accessory
        // this is imported from `platformAccessory.ts`
        this.registerHandler(new ProgramSwitch(this, existingAccessory, device, rainbird))
        this.debugLog(`Program Switch uuid: ${device.ipaddress}-${model}-${rainbird!.serialNumber}, (${existingAccessory.UUID})`)
      } else {
        this.unregisterPlatformAccessories(existingAccessory)
      }
    } else if (wanted) {
      // the accessory does not yet exist, so we need to create it
      this.infoLog(`Adding new accessory: ${model}`)

      // create a new accessory
      const accessory = this.createPlatformAccessory(model, uuid)

      // store a copy of the device object in the `accessory.context`
      // the `context` property can be used to store any data about the accessory you may need
      accessory.displayName = programSwitchConfigName
        ? await this.validateAndCleanDisplayName(programSwitchConfigName, `configDeviceName ${name}`, programSwitchConfigName)
        : await this.validateAndCleanDisplayName(name, `${name} name`, name)
      accessory.context.device = device
      accessory.context.deviceID = rainbird!.serialNumber
      accessory.context.model = model
      accessory.context.FirmwareRevision = await this.FirmwareRevision(rainbird, device)
      accessory.context.programId = programId

      // create the accessory handler for the newly create accessory
      // this is imported from `platformAccessory.ts`
      this.registerHandler(new ProgramSwitch(this, accessory, device, rainbird))
      this.debugLog(`Program Switch uuid: ${device.ipaddress}-${model}-${rainbird!.serialNumber}, (${accessory.UUID})`)

      // link the accessory to your platform
      await this.externalOrPlatform(device, accessory)
      this.accessories.push(accessory)
    } else {
      if (this.platformLogging.includes('debug') && showProgramSwitch) {
        this.errorLog(`Unable to Register new device: ${model}`)
      }
    }
  }

  async createStopIrrigationSwitch(device: devicesConfig, rainbird: RainBirdService): Promise<void> {
    const model = `${rainbird!.model}-stop`
    const uuid = this.api.hap.uuid.generate(`${device.ipaddress}-${model}-${rainbird!.serialNumber}`)
    const name = 'Stop Irrigation'
    const stopSwitchConfigName = device.configDeviceName
      ? `${device.configDeviceName} ${name}`
      : 'Stop Switch'
    // see if an accessory with the same uuid has already been registered and restored from
    // the cached devices we stored in the `configureAccessory` method above
    const wanted = !device.hide_device && !!device.showStopIrrigationSwitch
    const existingAccessory = this.findCachedAccessory(uuid, device, rainbird, model, wanted)

    if (existingAccessory) {
      // the accessory already exists
      if (wanted) {
        this.infoLog(`Restoring existing accessory from cache: ${existingAccessory.displayName}`)

        // if you need to update the accessory.context then you should run `api.updatePlatformAccessories`. eg.:
        existingAccessory.displayName = stopSwitchConfigName
          ? await this.validateAndCleanDisplayName(stopSwitchConfigName, `configDeviceName ${name}`, stopSwitchConfigName)
          : await this.validateAndCleanDisplayName(name, `${name} name`, name)
        existingAccessory.context.device = device
        existingAccessory.context.deviceID = rainbird!.serialNumber
        existingAccessory.context.model = model
        existingAccessory.context.FirmwareRevision = await this.FirmwareRevision(rainbird, device)
        this.api.updatePlatformAccessories([existingAccessory])
        // create the accessory handler for the restored accessory
        // this is imported from `platformAccessory.ts`
        this.registerHandler(new StopIrrigationSwitch(this, existingAccessory, device, rainbird))
        this.debugLog(`Stop Irrigation Switch uuid: ${device.ipaddress}-${model}-${rainbird!.serialNumber}, (${existingAccessory.UUID})`)
      } else {
        this.unregisterPlatformAccessories(existingAccessory)
      }
    } else if (wanted) {
      // the accessory does not yet exist, so we need to create it
      this.infoLog(`Adding new accessory: ${model}`)

      // create a new accessory
      const accessory = this.createPlatformAccessory(model, uuid)

      // store a copy of the device object in the `accessory.context`
      // the `context` property can be used to store any data about the accessory you may need
      accessory.displayName = stopSwitchConfigName
        ? await this.validateAndCleanDisplayName(stopSwitchConfigName, `configDeviceName ${name}`, stopSwitchConfigName)
        : await this.validateAndCleanDisplayName(name, `${name} name`, name)
      accessory.context.device = device
      accessory.context.deviceID = rainbird!.serialNumber
      accessory.context.model = model
      accessory.context.FirmwareRevision = await this.FirmwareRevision(rainbird, device)

      // create the accessory handler for the newly create accessory
      // this is imported from `platformAccessory.ts`
      this.registerHandler(new StopIrrigationSwitch(this, accessory, device, rainbird))
      this.debugLog(`Stop Irrigation Switch uuid: ${device.ipaddress}-${model}-${rainbird!.serialNumber}, (${accessory.UUID})`)

      // link the accessory to your platform
      await this.externalOrPlatform(device, accessory)
      this.accessories.push(accessory)
    } else {
      if (this.platformLogging.includes('debug') && device.showStopIrrigationSwitch) {
        this.errorLog(`Unable to Register new device: ${model}`)
      }
    }
  }

  async createDelayIrrigationSwitch(device: devicesConfig, rainbird: RainBirdService): Promise<void> {
    const model = `${rainbird!.model}-delay`
    const uuid = this.api.hap.uuid.generate(`${device.ipaddress}-${model}-${rainbird!.serialNumber}`)
    const name = 'Delay Irrigation'
    const delaySwitchConfigName = device.configDeviceName
      ? `${device.configDeviceName} ${name}`
      : 'Delay Switch'
    // see if an accessory with the same uuid has already been registered and restored from
    // the cached devices we stored in the `configureAccessory` method above
    const wanted = !device.hide_device && !!device.showDelayIrrigationSwitch
    const existingAccessory = this.findCachedAccessory(uuid, device, rainbird, model, wanted)

    if (existingAccessory) {
      // the accessory already exists
      if (wanted) {
        this.infoLog(`Restoring existing accessory from cache: ${existingAccessory.displayName}`)

        // if you need to update the accessory.context then you should run `api.updatePlatformAccessories`. eg.:
        existingAccessory.displayName = delaySwitchConfigName
          ? await this.validateAndCleanDisplayName(delaySwitchConfigName, `configDeviceName ${name}`, delaySwitchConfigName)
          : await this.validateAndCleanDisplayName(name, `${name} name`, name)
        existingAccessory.context.device = device
        existingAccessory.context.deviceID = rainbird!.serialNumber
        existingAccessory.context.model = model
        existingAccessory.context.FirmwareRevision = await this.FirmwareRevision(rainbird, device)
        this.api.updatePlatformAccessories([existingAccessory])
        // create the accessory handler for the restored accessory
        // this is imported from `platformAccessory.ts`
        this.registerHandler(new DelayIrrigationSwitch(this, existingAccessory, device, rainbird))
        this.debugLog(`Delay Irrigation Switch uuid: ${device.ipaddress}-${model}-${rainbird!.serialNumber}, (${existingAccessory.UUID})`)
      } else {
        this.unregisterPlatformAccessories(existingAccessory)
      }
    } else if (wanted) {
      // the accessory does not yet exist, so we need to create it
      this.infoLog(`Adding new accessory: ${model}`)

      // create a new accessory
      const accessory = this.createPlatformAccessory(model, uuid)

      // store a copy of the device object in the `accessory.context`
      // the `context` property can be used to store any data about the accessory you may need
      accessory.displayName = delaySwitchConfigName
        ? await this.validateAndCleanDisplayName(delaySwitchConfigName, `configDeviceName ${name}`, delaySwitchConfigName)
        : await this.validateAndCleanDisplayName(name, `${name} name`, name)
      accessory.context.device = device
      accessory.context.deviceID = rainbird!.serialNumber
      accessory.context.model = model
      accessory.context.FirmwareRevision = await this.FirmwareRevision(rainbird, device)

      // create the accessory handler for the newly create accessory
      // this is imported from `platformAccessory.ts`
      this.registerHandler(new DelayIrrigationSwitch(this, accessory, device, rainbird))
      this.debugLog(`Delay Irrigation Switch uuid: ${device.ipaddress}-${model}-${rainbird!.serialNumber}, (${accessory.UUID})`)

      // link the accessory to your platform
      await this.externalOrPlatform(device, accessory)
      this.accessories.push(accessory)
    } else {
      if (this.platformLogging.includes('debug') && device.showDelayIrrigationSwitch) {
        this.errorLog(`Unable to Register new device: ${model}`)
      }
    }
  }

  public async externalOrPlatform(device: devicesConfig, accessory: PlatformAccessory) {
    if (device.external) {
      this.debugWarnLog(`${accessory.displayName} External Accessory Mode`)
      await this.externalAccessory(accessory)
    } else {
      this.debugLog(`${accessory.displayName} External Accessory Mode: ${device.external}`)
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory])
    }
  }

  public async externalAccessory(accessory: PlatformAccessory) {
    this.api.publishExternalAccessories(PLUGIN_NAME, [accessory])
  }

  public unregisterPlatformAccessories(existingAccessory: PlatformAccessory) {
    // remove platform accessories when no longer present
    this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [existingAccessory])
    this.warnLog(`Removing existing accessory from cache: ${existingAccessory.displayName}`)
  }

  async getPlatformLogSettings() {
    // `debugMode` was worked out here by looking for `-D` in the plugin's own
    // process arguments. That is right in the main Homebridge process and wrong
    // in a child bridge, which only receives `-D` when that bridge has its own
    // debug setting turned on - so with debug enabled globally the plugin
    // decided debug was off and printed nothing.
    //
    // Nothing needs deciding: 'debugMode' routes debug lines to Homebridge's
    // own debug logger, which prints them only when debug is actually on, in
    // either kind of process. An explicit `logging` in the config still wins.
    this.platformLogging = (this.config.options?.logging === 'debug' || this.config.options?.logging === 'standard'
      || this.config.options?.logging === 'none')
      ? this.config.options.logging
      : 'debugMode'
    // 'default' (what the config UI saves) is not one of the three above, so it
    // lands on 'debugMode' exactly as an empty or missing value does.
    const logging = this.config.options?.logging && this.config.options.logging !== 'default'
      ? 'Platform Config'
      : 'Default'
    await this.debugLog(`Using ${logging} Logging: ${this.platformLogging}`)
  }

  async getPlatformRateSettings() {
    // RefreshRate
    this.platformRefreshRate = this.config.options?.refreshRate ? this.config.options.refreshRate : undefined
    const refreshRate = this.config.options?.refreshRate ? 'Using Platform Config refreshRate' : 'refreshRate Disabled by Default'
    await this.debugLog(`${refreshRate}: ${this.platformRefreshRate}`)
    // PushRate
    this.platformPushRate = this.config.options?.pushRate ? this.config.options.pushRate : undefined
    const pushRate = this.config.options?.pushRate ? 'Using Platform Config pushRate' : 'Using Default pushRate'
    await this.debugLog(`${pushRate}: ${this.platformPushRate}`)
  }

  async getPlatformConfigSettings() {
    if (this.config.options) {
      const platformConfig: RainbirdPlatformConfig = {
        platform: 'Rainbird',
      }
      platformConfig.logging = this.config.options.logging ? this.config.options.logging : undefined
      platformConfig.refreshRate = this.config.options.refreshRate ? this.config.options.refreshRate : undefined
      platformConfig.pushRate = this.config.options.pushRate ? this.config.options.pushRate : undefined
      if (Object.entries(platformConfig).length !== 0) {
        await this.debugLog(`Platform Config: ${JSON.stringify(platformConfig)}`)
      }
      this.platformConfig = platformConfig
    }
  }

  /**
   * Asynchronously retrieves the version of the plugin from the package.json file.
   *
   * This method reads the package.json file located in the parent directory,
   * parses its content to extract the version, and logs the version using the debug logger.
   * The extracted version is then assigned to the `version` property of the class.
   *
   * @returns {Promise<void>} A promise that resolves when the version has been retrieved and logged.
   */
  async getVersion(): Promise<void> {
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf-8'))
    this.debugLog(`Plugin Version: ${version}`)
    this.version = version
  }

  /**
   * Validate and clean a string value for a Name Characteristic.
   * @param displayName - The display name of the accessory.
   * @param name - The name of the characteristic.
   * @param value - The value to be validated and cleaned.
   * @returns The cleaned string value.
   */
  async validateAndCleanDisplayName(displayName: string, name: string, value: string): Promise<string> {
    if (this.config.options?.allowInvalidCharacters) {
      return value
    } else {
      const validPattern = /^[\p{L}\p{N}][\p{L}\p{N} ']*[\p{L}\p{N}]$/u
      const invalidCharsPattern = /[^\p{L}\p{N} ']/gu
      const invalidStartEndPattern = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu

      if (typeof value === 'string' && !validPattern.test(value)) {
        this.warnLog(`WARNING: The accessory '${displayName}' has an invalid '${name}' characteristic ('${value}'). Please use only alphanumeric, space, and apostrophe characters. Ensure it starts and ends with an alphabetic or numeric character, and avoid emojis. This may prevent the accessory from being added in the Home App or cause unresponsiveness.`)

        // Remove invalid characters
        if (invalidCharsPattern.test(value)) {
          const before = value
          this.warnLog(`Removing invalid characters from '${name}' characteristic, if you feel this is incorrect,  please enable \'allowInvalidCharacter\' in the config to allow all characters`)
          value = value.replace(invalidCharsPattern, '')
          this.warnLog(`${name} Before: '${before}' After: '${value}'`)
        }

        // Ensure it starts and ends with an alphanumeric character
        if (invalidStartEndPattern.test(value)) {
          const before = value
          this.warnLog(`Removing invalid starting or ending characters from '${name}' characteristic, if you feel this is incorrect, please enable \'allowInvalidCharacter\' in the config to allow all characters`)
          value = value.replace(invalidStartEndPattern, '')
          this.warnLog(`${name} Before: '${before}' After: '${value}'`)
        }
      }

      return value
    }
  }

  /**
   * If device level logging is turned on, log to log.warn
   * Otherwise send debug logs to log.debug
   */
  async infoLog(...log: any[]): Promise<void> {
    if (await this.enablingPlatformLogging()) {
      this.log.info(String(...log))
    }
  }

  async successLog(...log: any[]): Promise<void> {
    if (await this.enablingPlatformLogging()) {
      this.log.success(String(...log))
    }
  }

  async debugSuccessLog(...log: any[]): Promise<void> {
    if (await this.enablingPlatformLogging()) {
      if (this.platformLogging === 'debugMode') {
        this.log.debug(String(...log))
      } else if (this.platformLogging === 'debug') {
        this.log.success('[DEBUG]', String(...log))
      }
    }
  }

  async warnLog(...log: any[]): Promise<void> {
    if (await this.enablingPlatformLogging()) {
      this.log.warn(String(...log))
    }
  }

  async debugWarnLog(...log: any[]): Promise<void> {
    if (await this.enablingPlatformLogging()) {
      if (this.platformLogging === 'debugMode') {
        this.log.debug(String(...log))
      } else if (this.platformLogging === 'debug') {
        this.log.warn('[DEBUG]', String(...log))
      }
    }
  }

  async errorLog(...log: any[]): Promise<void> {
    if (await this.enablingPlatformLogging()) {
      this.log.error(String(...log))
    }
  }

  async debugErrorLog(...log: any[]): Promise<void> {
    if (await this.enablingPlatformLogging()) {
      if (this.platformLogging === 'debugMode') {
        this.log.debug(String(...log))
      } else if (this.platformLogging === 'debug') {
        this.log.error('[DEBUG]', String(...log))
      }
    }
  }

  async debugLog(...log: any[]): Promise<void> {
    if (await this.enablingPlatformLogging()) {
      if (this.platformLogging === 'debugMode') {
        this.log.debug(String(...log))
      } else if (this.platformLogging === 'debug') {
        this.log.info('[DEBUG]', String(...log))
      }
    }
  }

  /**
   * ⚠️ True in a normal install, because 'debugMode' means "let Homebridge
   * decide" rather than "debug is on". Only ever gate 'log.debug' on this.
   *
   * Gating 'log.warn', 'log.error' or 'log.success' on it prints those lines to
   * everyone, since Homebridge shows those levels whatever its debug setting -
   * which is exactly what happened to three of the helpers above (#243).
   */
  async loggingIsDebug(): Promise<boolean> {
    return this.platformLogging === 'debugMode' || this.platformLogging === 'debug'
  }

  async enablingPlatformLogging(): Promise<boolean> {
    return this.platformLogging === 'debugMode' || this.platformLogging === 'debug' || this.platformLogging === 'standard'
  }
}
