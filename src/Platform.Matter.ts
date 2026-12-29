/* Copyright(C) 2021-2024, donavanbecker (https://github.com/donavanbecker) & mantorok1 (https://github.com/mantorok1). All rights reserved.
 *
 * Platform.Matter.ts: @homebridge-plugins/homebridge-rainbird.
 */
import type { PlatformAccessory } from 'homebridge'
import type { RainBirdService } from 'rainbird'
import type { Subscription } from 'rxjs'

import type { devicesConfig } from './settings.js'

import { LogLevel } from 'rainbird'
import { concatMap, defer, fromEvent, repeat, timer } from 'rxjs'

import { readIrrigationDelay, writeIrrigationDelay } from './devices/DelayIrrigationSwitch.js'
import { watchFailedStarts } from './devices/ValveBase.js'
import { RainbirdPlatform } from './Platform.HAP.js'
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js'
import { retryDelayMs } from './utils.js'

const HOUR_MS = 3600000

/**
 * RainbirdMatterPlatform
 * Extends RainbirdPlatform to add Homebridge Matter support.
 * When Matter is available and enabled, devices are registered as Matter accessories
 * instead of HAP accessories.
 */
export class RainbirdMatterPlatform extends RainbirdPlatform {
  /** Map of Matter cached accessories restored from disk */
  public readonly matterAccessories: Map<string, any> = new Map()
  /** UUIDs of the Matter accessories registered since Homebridge started */
  private readonly registeredMatterUuids: Set<string> = new Set()
  /** The Matter accessories that should be there: UUID to controller and one of the clusters */
  private readonly wantedMatterAccessories: Map<string, { device: devicesConfig, cluster: string }> = new Map()
  private readonly matterSubscriptions: Map<string, Subscription> = new Map()
  /** The restored switches that refuse commands until their controller answers: UUID to the handlers they have by then */
  private readonly heldMatterSwitches: Map<string, { on?: () => Promise<void>, off?: () => Promise<void> }> = new Map()

  get matterApi(): any {
    return (this.api as any).matter
  }

  /**
   * Called when homebridge restores cached HAP accessories from disk.
   * Delegate to the HAP platform implementation so fallback to HAP mode
   * continues to use the restored cache without creating duplicates.
   */
  override configureAccessory(accessory: PlatformAccessory): void {
    super.configureAccessory(accessory)
  }

  /**
   * Called when homebridge restores cached Matter accessories from disk at startup.
   */
  configureMatterAccessory(accessory: any): void {
    this.debugLog(`Loading cached Matter accessory: ${accessory.displayName}`)
    this.matterAccessories.set(accessory.UUID, accessory)
    this.savedAddresses.add(this.savedMatterAddress(accessory))
  }

  /** The address of the controller that a Matter accessory was last used for. Older versions only saved the first one. */
  private savedMatterAddress({ model, context }: any): string | undefined {
    return context?.address ?? context?.deviceId?.slice(0, context.deviceId.lastIndexOf(`-${model}`))
  }

  /**
   * Discover and register all RainBird devices as Matter accessories.
   * Overrides the HAP implementation to use the Matter API.
   */
  protected override async discoverDevices(): Promise<void> {
    if (!this.matterApi || typeof this.matterApi.registerPlatformAccessories !== 'function') {
      this.warnLog('Homebridge Matter API is not available. Falling back to HAP device registration.')
      return super.discoverDevices()
    }

    // With Matter on for external accessories only, Homebridge drops all others
    // without an error. It only publishes a robot vacuum on its own, so also a
    // controller with "External Accessory" on is dropped. All stay in HomeKit
    if (this.api.isMatterExternalsOnly?.() === true) {
      this.warnLog('Matter is on for external accessories only on this bridge. Using HAP for all controllers.')
      return super.discoverDevices()
    }

    await this.holdRestoredMatterAccessories()

    let allOnMatter = true
    // Side by side: the library waits until a controller answers, and one that is
    // offline must not keep the others from being set up
    await Promise.all(this.config.devices!.map(async (device) => {
      try {
        const { RainBirdService: RainBirdServiceCtor } = await import('rainbird')
        const rainbird = new RainBirdServiceCtor({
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

        // Display device details
        this.infoLog(`Matter Mode - Model: ${metaData.model}, [Version: ${metaData.version}, Serial Number: ${metaData.serialNumber}, Zones: ${JSON.stringify(metaData.zones)}]`)

        await this.registerMatterIrrigationSystem(device, rainbird)
        await this.registerMatterLeakSensor(device, rainbird)

        for (const zoneId of metaData.zones) {
          await this.registerMatterZoneValve(device, rainbird, zoneId)
          await this.registerMatterContactSensor(device, rainbird, zoneId)
          await this.registerMatterTestZoneSwitch(device, rainbird, zoneId, capabilities.supportsTestZone)
        }

        for (const programId of ['A', 'B', 'C', 'D']) {
          await this.registerMatterProgramSwitch(device, rainbird, programId)
        }

        await this.registerMatterStopIrrigationSwitch(device, rainbird)
        await this.registerMatterDelayIrrigationSwitch(device, rainbird)

        // Handle zone enable/disable
        rainbird.on('zone_enable', (zoneId, enabled) => void this.runStep(device, async () => {
          if (enabled) {
            await this.registerMatterContactSensor(device, rainbird, zoneId)
            await this.registerMatterTestZoneSwitch(device, rainbird, zoneId, capabilities.supportsTestZone)
          } else {
            await this.unregisterMatterAccessory(this.findMatterKey(device, rainbird, `${rainbird.model}-${zoneId}`, false, '-contact'))
            await this.unregisterMatterAccessory(this.findMatterKey(device, rainbird, `${rainbird.model}-test-${zoneId}`, false))
          }
        }))

        if (await this.isControllerOnMatter(device)) {
          this.removeHapAccessories(this.accessories.filter(accessory => this.isAccessoryOf(accessory, device, rainbird) === 'yes'))
        } else {
          allOnMatter = false
        }
      } catch (e: any) {
        allOnMatter = false
        this.errorLog(`Could not set up the RainBird controller at ${device.ipaddress}: ${e.message}`)
      }
    }))

    // What is left belongs to a controller that is no longer in the config
    if (allOnMatter) {
      this.removeHapAccessories(this.accessories)
    }
  }

  /**
   * A restored accessory has no connection to its controller yet, and the library
   * waits for one that is offline without an end. So it is shown as not reachable.
   * Homebridge refuses the commands of a restored valve, but a restored switch
   * would show that it was turned on while nothing was sent, so it is registered
   * at once with handlers that refuse. A registration can only be done once, so
   * these also pass the commands on when the controller is there.
   */
  private async holdRestoredMatterAccessories(): Promise<void> {
    await Promise.all([
      ...this.matterAccessories.values(),
    ].map(async (accessory) => {
      const uuid = accessory.UUID
      if (accessory.clusters?.onOff) {
        const command = (name: 'on' | 'off') => async () => {
          const handler = this.heldMatterSwitches.get(uuid)?.[name]
          if (!handler) {
            throw new Error(`${accessory.displayName} is not connected to its controller yet`)
          }
          await handler()
        }
        try {
          await this.matterApi.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [
            {
              ...accessory,
              deviceType: this.matterApi.deviceTypes.OnOffSwitch,
              handlers: {
                onOff: {
                  on: command('on'),
                  off: command('off'),
                },
              },
            },
          ])
          this.heldMatterSwitches.set(uuid, {})
        } catch (e: any) {
          this.debugWarnLog(`Could not prepare the restored Matter accessory ${accessory.displayName}: ${e.message}`)
        }
      }
      await this.setMatterReachable(uuid, false)
    }))
  }

  /** A registration does not change this, so it has to be set again once the controller is there. */
  private async setMatterReachable(uuid: string, reachable: boolean): Promise<void> {
    try {
      await this.matterApi.updateAccessoryState(uuid, 'bridgedDeviceBasicInformation', { reachable })
    } catch (e: any) {
      this.debugLog(`Matter reachable update failed: ${e.message}`)
    }
  }

  /**
   * Whether every Matter accessory of a controller is there. A failed
   * registration can also end without an error, and older Homebridge versions do
   * not wait for it, so ask for the state, and give it a moment.
   */
  private async isControllerOnMatter(device: devicesConfig): Promise<boolean> {
    if (!this.accessories.length) {
      return true // nothing in HomeKit to replace
    }
    const wanted = [...this.wantedMatterAccessories].filter(([, accessory]) => accessory.device === device)
    for (let attempt = 1; ; attempt++) {
      const found = await Promise.all(wanted.map(async ([uuid, { cluster }]) =>
        this.registeredMatterUuids.has(uuid) && await this.matterApi.getAccessoryState(uuid, cluster) !== undefined))
      if (found.every(Boolean)) {
        return true
      }
      if (attempt === 5) {
        this.warnLog(`Keeping the HomeKit accessories of the controller at ${device.ipaddress}, as not all of them could be added to Matter`)
        return false
      }
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
  }

  /**
   * Remove HAP accessories of an earlier HAP run, which would show up as
   * duplicates in HomeKit (#586). Their rooms and automations go with them, so
   * only once the Matter ones are there.
   */
  private removeHapAccessories(accessories: PlatformAccessory[]): void {
    if (!accessories.length) {
      return
    }
    this.infoLog(`Removing ${accessories.length} stale cached HAP accessories as Matter mode is active`)
    this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, accessories)
    this.accessories = this.accessories.filter(accessory => !accessories.includes(accessory))
  }

  /**
   * The key that the UUID of a Matter accessory is made from. It includes the IP
   * address of the controller, so after a move to a new address the key would be
   * new too, and controllers would see a new device without its room (#613). So
   * keep the key of the cached accessory with the same serial number and model.
   * One that is not wanted will be removed, so then it has to be certain.
   */
  private findMatterKey(device: devicesConfig, rainbird: RainBirdService, model: string, wanted: boolean, type = ''): string {
    const keyFor = (address?: string) => `${address}-${model}${type}-${rainbird.serialNumber}`
    const uuidKey = keyFor(device.ipaddress)
    if (this.matterAccessories.has(this.matterApi.uuid.generate(uuidKey))) {
      return uuidKey
    }
    const find = (answer: 'yes' | 'maybe') => [
      ...this.matterAccessories.values(),
    ].find(accessory => accessory.context?.deviceId && accessory.model === model
      && this.belongsTo(device, rainbird.serialNumber, {
        uuid: accessory.UUID,
        serialNumber: accessory.serialNumber,
        address: this.savedMatterAddress(accessory),
      }, address => this.matterApi.uuid.generate(keyFor(address))) === answer)
    const certain = find('yes')
    if (certain || !wanted) {
      return certain?.context.deviceId ?? uuidKey
    }
    const moved = find('maybe')
    if (moved) {
      moved.context.address = device.ipaddress // at once, so that the other controller does not take it as well
    }
    return moved?.context.deviceId ?? uuidKey
  }

  /**
   * Register or update a Matter accessory. Always rebuilds the accessory definition, so a
   * config change is applied and an accessory restored from the cache gets its handlers.
   * When device.external is true the accessory is published as an external Matter accessory.
   */
  /**
   * Matter's BridgedDeviceBasicInformation.NodeLabel is constrained to 32 characters.
   * Homebridge sets the nodeLabel from the accessory displayName, so longer names make
   * the whole endpoint fail to register with "Behaviors have errors" (#587).
   */
  private clampMatterDisplayName(displayName: string): string {
    if (displayName.length <= 32) {
      return displayName
    }
    const clamped = displayName.slice(0, 32).trim()
    this.debugLog(`Display name "${displayName}" exceeds Matter's 32 character limit, using "${clamped}"`)
    return clamped
  }

  private async registerOrUpdateMatterAccessory(
    device: devicesConfig,
    uuidKey: string,
    buildAccessory: () => any,
  ): Promise<void> {
    const uuid = this.matterApi.uuid.generate(uuidKey)

    try {
      const freshDef = buildAccessory()
      this.wantedMatterAccessories.set(uuid, { device, cluster: Object.keys(freshDef.clusters)[0] })
      freshDef.displayName = this.clampMatterDisplayName(freshDef.displayName)
      freshDef.context = { ...freshDef.context, address: device.ipaddress }
      const existing = this.matterAccessories.get(uuid)

      if (existing && !this.registeredMatterUuids.has(uuid)) {
        // Restored from the cache, which cannot hold the command handlers. Only a
        // registration hands them over (an update does not), and without them Home
        // shows a valve as open while nothing is sent to the controller. It stays on
        // the bridge it was restored on, and keeps its saved state.
        this.matterAccessories.set(uuid, freshDef)
        if (this.heldMatterSwitches.has(uuid)) {
          this.heldMatterSwitches.set(uuid, freshDef.handlers.onOff)
          await this.matterApi.updatePlatformAccessories([freshDef])
          await this.matterApi.updateAccessoryState(uuid, 'onOff', freshDef.clusters.onOff)
        } else {
          await this.matterApi.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [freshDef])
        }
        this.registeredMatterUuids.add(uuid)
        await this.setMatterReachable(uuid, true)
        this.debugLog(`Restored cached Matter accessory: ${freshDef.displayName}`)
      } else if (existing) {
        // Registered earlier in this run (a zone that was enabled again), so only
        // the details can have changed. Registering it twice is refused.
        existing.displayName = freshDef.displayName
        existing.firmwareRevision = freshDef.firmwareRevision
        if (typeof this.matterApi.updatePlatformAccessories === 'function') {
          await this.matterApi.updatePlatformAccessories([existing])
        }
        this.debugLog(`Updated Matter accessory: ${existing.displayName}`)
      } else {
        this.matterAccessories.set(uuid, freshDef)
        await this.externalOrPlatformMatter(device, freshDef)
        this.registeredMatterUuids.add(uuid)
        this.infoLog(`Registered Matter accessory: ${freshDef.displayName}`)
      }
    } catch (e: any) {
      this.errorLog(`Failed to register Matter accessory (key: ${uuidKey}): ${e.message}`)
    }
  }

  /**
   * Publish a Matter accessory as either an external accessory or a platform accessory,
   * mirroring the HAP externalOrPlatform behaviour.
   */
  private async externalOrPlatformMatter(device: devicesConfig, accessory: any): Promise<void> {
    if (device.external) {
      this.debugWarnLog(`${accessory.displayName} External Matter Accessory Mode`)
      if (typeof this.matterApi.publishExternalAccessories === 'function') {
        await this.matterApi.publishExternalAccessories(PLUGIN_NAME, [accessory])
      } else {
        this.warnLog(`${accessory.displayName} Matter API does not support publishExternalAccessories; registering as platform accessory`)
        await this.matterApi.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory])
      }
    } else {
      this.debugLog(`${accessory.displayName} Platform Matter Accessory Mode`)
      await this.matterApi.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory])
    }
  }

  /**
   * Ensure each Matter accessory has at most one event subscription attached.
   */
  private ensureMatterSubscription(uuidKey: string, createSubscription: () => Subscription): void {
    const uuid = this.matterApi.uuid.generate(uuidKey)
    if (this.matterSubscriptions.has(uuid)) {
      return
    }

    this.matterSubscriptions.set(uuid, createSubscription())
  }

  /**
   * Unregister a Matter accessory by UUID key. Does nothing when there is none.
   */
  private async unregisterMatterAccessory(uuidKey: string): Promise<void> {
    const uuid = this.matterApi.uuid.generate(uuidKey)
    const accessory = this.matterAccessories.get(uuid)
    const subscription = this.matterSubscriptions.get(uuid)
    subscription?.unsubscribe()
    this.matterSubscriptions.delete(uuid)

    if (accessory) {
      this.matterAccessories.delete(uuid)
      this.registeredMatterUuids.delete(uuid)
      this.wantedMatterAccessories.delete(uuid)
      this.heldMatterSwitches.delete(uuid)
      try {
        await this.matterApi.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory])
        this.warnLog(`Removed Matter accessory: ${accessory.displayName}`)
      } catch (e: any) {
        this.errorLog(`Failed to unregister Matter accessory: ${accessory.displayName}: ${e.message}`)
      }
    }
  }

  /**
   * Update a Matter accessory cluster state safely.
   */
  private async updateMatterState(uuidKey: string, cluster: string, attributes: Record<string, unknown>): Promise<void> {
    try {
      const uuid = this.matterApi.uuid.generate(uuidKey)
      await this.matterApi.updateAccessoryState(uuid, cluster, attributes)
    } catch (e: any) {
      this.debugLog(`Matter state update failed (${cluster}): ${e.message}`)
    }
  }

  /** For a switch that starts something once: Homebridge shows it as on after the handler. */
  private turnMatterSwitchBackOff(uuidKey: string): void {
    // updateMatterState() never throws, so nothing is left unhandled here
    setTimeout(() => void this.updateMatterState(uuidKey, 'onOff', { onOff: false }), 500)
  }

  /** Show a valve as it is, and say so in the log, when a zone that it opened did not start */
  private watchMatterValve(uuidKey: string, displayName: string, rainbird: RainBirdService, startedZones: Set<number>, state: () => Record<string, number>): Subscription {
    return watchFailedStarts(rainbird, startedZones, (zone) => {
      this.errorLog(`${displayName}: Zone ${zone} could not be turned on. The RainBird message before this one says why.`)
      void this.updateMatterState(uuidKey, 'valveConfigurationAndControl', state()) // never throws
      rainbird.refreshStatus()
    })
  }

  // ─── Irrigation System ───────────────────────────────────────────────────────

  private async registerMatterIrrigationSystem(device: devicesConfig, rainbird: RainBirdService): Promise<void> {
    const uuidKey = this.findMatterKey(device, rainbird, rainbird.model, !device.hide_device)
    if (device.hide_device) {
      await this.unregisterMatterAccessory(uuidKey)
      return
    }

    const displayName = device.configDeviceName
      ? await this.validateAndCleanDisplayName(device.configDeviceName, 'configDeviceName', device.configDeviceName)
      : await this.validateAndCleanDisplayName(rainbird.model, 'model', rainbird.model)

    const startedZones = new Set<number>()
    const state = () => {
      const open = rainbird.isInUse()
        ? 1
        : 0
      return { currentState: open, targetState: open }
    }

    await this.registerOrUpdateMatterAccessory(device, uuidKey, () => ({
      UUID: this.matterApi.uuid.generate(uuidKey),
      displayName,
      deviceType: this.matterApi.deviceTypes.WaterValve,
      serialNumber: rainbird.serialNumber,
      manufacturer: 'RainBird',
      model: rainbird.model,
      firmwareRevision: rainbird.version ?? this.version,
      hardwareRevision: '1.0.0',
      clusters: {
        valveConfigurationAndControl: state(),
      },
      handlers: {
        valveConfigurationAndControl: {
          open: async (request: any) => {
            const zones = rainbird.zones
            if (zones.length > 0) {
              startedZones.add(zones[0])
              rainbird.activateZone(zones[0], request?.openDuration ?? 300)
            }
          },
          close: async () => {
            startedZones.clear()
            rainbird.deactivateAllZones() // or the zones that still wait start after this
            await rainbird.stopIrrigation()
          },
        },
      },
      context: { deviceId: uuidKey },
    }))

    this.ensureMatterSubscription(uuidKey, () => {
      const subscription = fromEvent(rainbird, 'status').subscribe({
        next: async () => {
          await this.updateMatterState(uuidKey, 'valveConfigurationAndControl', state())
        },
      })
      subscription.add(this.watchMatterValve(uuidKey, displayName, rainbird, startedZones, state))
      return subscription
    })
  }

  // ─── Leak Sensor ─────────────────────────────────────────────────────────────

  private async registerMatterLeakSensor(device: devicesConfig, rainbird: RainBirdService): Promise<void> {
    const model = 'WR2'
    const wanted = !device.hide_device && !!device.showRainSensor
    const uuidKey = this.findMatterKey(device, rainbird, model, wanted)
    if (!wanted) {
      await this.unregisterMatterAccessory(uuidKey)
      return
    }

    const rawName = device.configDeviceName
      ? `${device.configDeviceName} Leak Sensor`
      : 'Leak Sensor'
    const displayName = await this.validateAndCleanDisplayName(rawName, 'configDeviceName Leak Sensor', rawName)

    await this.registerOrUpdateMatterAccessory(device, uuidKey, () => ({
      UUID: this.matterApi.uuid.generate(uuidKey),
      displayName,
      deviceType: this.matterApi.deviceTypes.LeakSensor,
      serialNumber: rainbird.serialNumber,
      manufacturer: 'RainBird',
      model,
      firmwareRevision: rainbird.version ?? this.version,
      hardwareRevision: '1.0.0',
      clusters: {
        booleanState: { stateValue: rainbird.rainSetPointReached },
      },
      context: { deviceId: uuidKey },
    }))

    this.ensureMatterSubscription(uuidKey, () => fromEvent(rainbird, 'rain_sensor_state').subscribe({
      next: async () => {
        await this.updateMatterState(uuidKey, 'booleanState', { stateValue: rainbird.rainSetPointReached })
      },
    }))
  }

  // ─── Zone Valve ──────────────────────────────────────────────────────────────

  private async registerMatterZoneValve(device: devicesConfig, rainbird: RainBirdService, zoneId: number): Promise<void> {
    const includeZones = device.includeZones!.split(',').map(Number)
    const shouldRegister = !device.hide_device
      && !!device.showZoneValve
      && (includeZones.includes(0) || includeZones.includes(zoneId))

    const model = `${rainbird.model}-valve-${zoneId}`
    const uuidKey = this.findMatterKey(device, rainbird, model, shouldRegister)
    if (!shouldRegister) {
      await this.unregisterMatterAccessory(uuidKey)
      return
    }

    const name = `Zone ${zoneId}`
    const rawName = device.configDeviceName
      ? `${device.configDeviceName} ${name}`
      : name
    const displayName = await this.validateAndCleanDisplayName(rawName, `configDeviceName ${name}`, rawName)
    const durationSeconds = 300
    const startedZones = new Set<number>()
    const state = () => {
      const open = rainbird.isActive(zoneId)
        ? 1
        : 0
      return { currentState: open, targetState: open }
    }

    await this.registerOrUpdateMatterAccessory(device, uuidKey, () => ({
      UUID: this.matterApi.uuid.generate(uuidKey),
      displayName,
      deviceType: this.matterApi.deviceTypes.WaterValve,
      serialNumber: rainbird.serialNumber,
      manufacturer: 'RainBird',
      model,
      firmwareRevision: rainbird.version ?? this.version,
      hardwareRevision: '1.0.0',
      clusters: {
        valveConfigurationAndControl: state(),
      },
      handlers: {
        valveConfigurationAndControl: {
          open: async (request: any) => {
            startedZones.add(zoneId)
            rainbird.activateZone(zoneId, request?.openDuration ?? durationSeconds)
          },
          close: async () => {
            startedZones.delete(zoneId)
            await rainbird.deactivateZone(zoneId)
          },
        },
      },
      context: { deviceId: uuidKey, zoneId },
    }))

    this.ensureMatterSubscription(uuidKey, () => {
      const subscription = fromEvent(rainbird, 'status').subscribe({
        next: async () => {
          await this.updateMatterState(uuidKey, 'valveConfigurationAndControl', state())
        },
      })
      subscription.add(this.watchMatterValve(uuidKey, displayName, rainbird, startedZones, state))
      return subscription
    })
  }

  // ─── Contact Sensor ──────────────────────────────────────────────────────────

  private async registerMatterContactSensor(device: devicesConfig, rainbird: RainBirdService, zoneId: number): Promise<void> {
    const model = `${rainbird.model}-${zoneId}`
    const wanted = !device.hide_device && !!device.showValveSensor
    const uuidKey = this.findMatterKey(device, rainbird, model, wanted, '-contact')
    if (!wanted) {
      await this.unregisterMatterAccessory(uuidKey)
      return
    }

    const name = `Zone ${zoneId}`
    const rawName = device.configDeviceName
      ? `${device.configDeviceName} ${name}`
      : name
    const displayName = await this.validateAndCleanDisplayName(rawName, `configDeviceName ${name}`, rawName)

    // Matter BooleanState: true = contact detected (zone NOT in use), false = contact not detected (zone in use)
    await this.registerOrUpdateMatterAccessory(device, uuidKey, () => ({
      UUID: this.matterApi.uuid.generate(uuidKey),
      displayName,
      deviceType: this.matterApi.deviceTypes.ContactSensor,
      serialNumber: rainbird.serialNumber,
      manufacturer: 'RainBird',
      model,
      firmwareRevision: rainbird.version ?? this.version,
      hardwareRevision: '1.0.0',
      clusters: {
        booleanState: { stateValue: !rainbird.isInUse(zoneId) },
      },
      context: { deviceId: uuidKey, zoneId },
    }))

    this.ensureMatterSubscription(uuidKey, () => fromEvent(rainbird, 'status').subscribe({
      next: async () => {
        await this.updateMatterState(uuidKey, 'booleanState', { stateValue: !rainbird.isInUse(zoneId) })
      },
    }))
  }

  // ─── Program Switch ──────────────────────────────────────────────────────────

  private async registerMatterProgramSwitch(device: devicesConfig, rainbird: RainBirdService, programId: string): Promise<void> {
    const showProgramSwitch = device[`showProgram${programId}Switch`]
    const model = `${rainbird.model}-pgm-${programId}`
    const wanted = !device.hide_device && !!showProgramSwitch
    const uuidKey = this.findMatterKey(device, rainbird, model, wanted)
    if (!wanted) {
      await this.unregisterMatterAccessory(uuidKey)
      return
    }

    const name = `Program ${programId}`
    const rawName = device.configDeviceName
      ? `${device.configDeviceName} ${name}`
      : name
    const displayName = await this.validateAndCleanDisplayName(rawName, `configDeviceName ${name}`, rawName)

    await this.registerOrUpdateMatterAccessory(device, uuidKey, () => ({
      UUID: this.matterApi.uuid.generate(uuidKey),
      displayName,
      deviceType: this.matterApi.deviceTypes.OnOffSwitch,
      serialNumber: rainbird.serialNumber,
      manufacturer: 'RainBird',
      model,
      firmwareRevision: rainbird.version ?? this.version,
      hardwareRevision: '1.0.0',
      clusters: {
        onOff: { onOff: rainbird.isProgramRunning(programId) ?? false },
      },
      handlers: {
        onOff: {
          on: async () => {
            await rainbird.startProgram(programId)
          },
          off: async () => {
            // Off means that no more water runs, so also not from zones that were started by hand
            rainbird.deactivateAllZones()
            await rainbird.stopIrrigation()
          },
        },
      },
      context: { deviceId: uuidKey, programId },
    }))

    this.ensureMatterSubscription(uuidKey, () => fromEvent(rainbird, 'status').subscribe({
      next: async () => {
        const isRunning = rainbird.isProgramRunning(programId)
        if (isRunning !== undefined) {
          await this.updateMatterState(uuidKey, 'onOff', { onOff: isRunning })
        }
      },
    }))
  }

  // ─── Stop Irrigation Switch ──────────────────────────────────────────────────

  private async registerMatterStopIrrigationSwitch(device: devicesConfig, rainbird: RainBirdService): Promise<void> {
    const model = `${rainbird.model}-stop`
    const wanted = !device.hide_device && !!device.showStopIrrigationSwitch
    const uuidKey = this.findMatterKey(device, rainbird, model, wanted)
    if (!wanted) {
      await this.unregisterMatterAccessory(uuidKey)
      return
    }

    const rawName = device.configDeviceName
      ? `${device.configDeviceName} Stop Irrigation`
      : 'Stop Irrigation'
    const displayName = await this.validateAndCleanDisplayName(rawName, 'configDeviceName Stop Irrigation', rawName)

    await this.registerOrUpdateMatterAccessory(device, uuidKey, () => ({
      UUID: this.matterApi.uuid.generate(uuidKey),
      displayName,
      deviceType: this.matterApi.deviceTypes.OnOffSwitch,
      serialNumber: rainbird.serialNumber,
      manufacturer: 'RainBird',
      model,
      firmwareRevision: rainbird.version ?? this.version,
      hardwareRevision: '1.0.0',
      clusters: {
        onOff: { onOff: false },
      },
      handlers: {
        onOff: {
          on: async () => {
            rainbird.deactivateAllZones()
            await rainbird.stopIrrigation()
            // Left on, the next tap would only turn it off, and stop nothing
            this.turnMatterSwitchBackOff(uuidKey)
          },
          off: async () => {
            // No action needed for off
          },
        },
      },
      context: { deviceId: uuidKey },
    }))
  }

  // ─── Delay Irrigation Switch ─────────────────────────────────────────────────

  private async registerMatterDelayIrrigationSwitch(device: devicesConfig, rainbird: RainBirdService): Promise<void> {
    const model = `${rainbird.model}-delay`
    const wanted = !device.hide_device && !!device.showDelayIrrigationSwitch
    const uuidKey = this.findMatterKey(device, rainbird, model, wanted)
    if (!wanted) {
      await this.unregisterMatterAccessory(uuidKey)
      return
    }

    const rawName = device.configDeviceName
      ? `${device.configDeviceName} Delay Irrigation`
      : 'Delay Irrigation'
    const displayName = await this.validateAndCleanDisplayName(rawName, 'configDeviceName Delay Irrigation', rawName)
    const irrigationDelay = device.irrigationDelay ?? 1

    const uuid = this.matterApi.uuid.generate(uuidKey)
    const savedState = this.matterAccessories.get(uuid)?.clusters?.onOff?.onOff
    const initialState = await this.readMatterDelayState(rainbird)

    await this.registerOrUpdateMatterAccessory(device, uuidKey, () => ({
      UUID: this.matterApi.uuid.generate(uuidKey),
      displayName,
      deviceType: this.matterApi.deviceTypes.OnOffSwitch,
      serialNumber: rainbird.serialNumber,
      manufacturer: 'RainBird',
      model,
      firmwareRevision: rainbird.version ?? this.version,
      hardwareRevision: '1.0.0',
      clusters: {
        onOff: { onOff: initialState ?? savedState ?? false },
      },
      handlers: {
        onOff: {
          on: async () => {
            await writeIrrigationDelay(rainbird, irrigationDelay)
          },
          off: async () => {
            await writeIrrigationDelay(rainbird, 0)
          },
        },
      },
      context: { deviceId: uuidKey },
    }))

    // Matter has no "unknown" for a switch, so until it is known it is not reachable
    if (initialState === undefined && !device.external) {
      await this.setMatterReachable(uuid, false)
    }
    this.ensureMatterSubscription(uuidKey, () => this.refreshMatterDelay(uuidKey, rainbird, initialState !== undefined))
  }

  /** Whether watering is delayed, or undefined when the controller does not say */
  private async readMatterDelayState(rainbird: RainBirdService): Promise<boolean | undefined> {
    try {
      return await readIrrigationDelay(rainbird) > 0
    } catch (e: any) {
      this.debugLog(`The irrigation delay is not known: ${e.message}`)
      return undefined
    }
  }

  /** The library has no event for the delay, so ask for it every hour, and sooner after a failure */
  private refreshMatterDelay(uuidKey: string, rainbird: RainBirdService, known: boolean): Subscription {
    let failures = known
      ? 0
      : 1
    const subscription = defer(() => timer(failures
      ? retryDelayMs(failures)
      : HOUR_MS)).pipe(
      concatMap(async () => {
        const state = await this.readMatterDelayState(rainbird)
        if (state === undefined) {
          failures++
          return
        }
        failures = 0
        await this.updateMatterState(uuidKey, 'onOff', { onOff: state })
        if (!known) {
          known = true
          await this.setMatterReachable(this.matterApi.uuid.generate(uuidKey), true)
        }
      }),
      repeat(),
    ).subscribe()
    this.registerHandler({
      shutdown: () => subscription.unsubscribe(),
    })
    return subscription
  }

  // ─── Test Zone Switch ────────────────────────────────────────────────────────

  private async registerMatterTestZoneSwitch(device: devicesConfig, rainbird: RainBirdService, zoneId: number, supportsTestZone: boolean): Promise<void> {
    const model = `${rainbird.model}-test-${zoneId}`
    const wanted = !device.hide_device && !!device.showTestZoneSwitch
    const uuidKey = this.findMatterKey(device, rainbird, model, wanted)
    if (!wanted) {
      await this.unregisterMatterAccessory(uuidKey)
      return
    }

    if (!supportsTestZone) {
      // Debug, not warn: this is a fixed hardware limitation the owner cannot do
      // anything about, and it fired once per zone on every restart - twelve
      // identical warnings on a twelve zone controller. The HAP path already
      // keeps the same message behind debug logging.
      this.debugLog(`Skipping Test Zone switch for zone ${zoneId} on ${rainbird.model}: controller does not support the testZone command`)
      return
    }

    const name = `Zone ${zoneId} Test`
    const rawName = device.configDeviceName
      ? `${device.configDeviceName} ${name}`
      : name
    const displayName = await this.validateAndCleanDisplayName(rawName, `configDeviceName ${name}`, rawName)

    await this.registerOrUpdateMatterAccessory(device, uuidKey, () => ({
      UUID: this.matterApi.uuid.generate(uuidKey),
      displayName,
      deviceType: this.matterApi.deviceTypes.OnOffSwitch,
      serialNumber: rainbird.serialNumber,
      manufacturer: 'RainBird',
      model,
      firmwareRevision: rainbird.version ?? this.version,
      hardwareRevision: '1.0.0',
      clusters: {
        onOff: { onOff: false },
      },
      handlers: {
        onOff: {
          on: async () => {
            try {
              await rainbird.testZone(zoneId)
            } catch (e: any) {
              this.errorLog(`testZone(${zoneId}) failed: ${e.message}`)
            }
            this.turnMatterSwitchBackOff(uuidKey)
          },
          off: async () => {
            // No action needed for off
          },
        },
      },
      context: { deviceId: uuidKey, zoneId },
    }))
  }
}
