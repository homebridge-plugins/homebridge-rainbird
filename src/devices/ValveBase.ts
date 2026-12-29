/* Copyright(C) 2021-2024, donavanbecker (https://github.com/donavanbecker) & mantorok1 (https://github.com/mantorok1). All rights reserved.
 *
 * ValveBase.ts: @homebridge-plugins/homebridge-rainbird.
 */
import type { PlatformAccessory } from 'homebridge'
import type { RainBirdService } from 'rainbird'
import type { Subscription } from 'rxjs'

import type { RainbirdPlatform } from '../Platform.HAP.js'
import type { devicesConfig } from '../settings.js'

import { fromEvent } from 'rxjs'

import { DeviceBase } from './DeviceBase.js'

/** How long the controller has to confirm that a zone is stopped */
const STOP_TIMEOUT_SECONDS = 10

/** Stands for all zones at once, as zones count from 1 */
const ALL_ZONES = 0

/** What the library logs when a zone was not started */
const START_FAILED_RE = /^(?:Zone (\d+): (?:Failed to start|Queue error)|Failed to stack run zone (\d+):)/

/**
 * The library starts a zone later, after the zones before it, and does not throw
 * when that fails. It only logs it. So this watches the log for the zones in the set.
 */
export function watchFailedStarts(rainbird: RainBirdService, startedZones: Set<number>, failed: (zone: number) => void): Subscription {
  return fromEvent(rainbird, 'log').subscribe({
    next: (log: any) => {
      const [, queuedZone, stackedZone] = String(log?.message).match(START_FAILED_RE) ?? []
      const zone = Number(queuedZone ?? stackedZone)
      if (!startedZones.delete(zone)) {
        return
      }
      // The library keeps a zone that failed in its queue as waiting, also in later
      // status updates. This takes it out, and sends nothing as it does not run
      if (queuedZone && !rainbird.isInUse(zone)) {
        void rainbird.deactivateZone(zone)
      }
      failed(zone)
    },
  })
}

/**
 * Starts and stops zones for the accessories with valves. HomeKit already has its
 * answer by then, so when a command fails, the log says so and the tile goes back.
 */
export abstract class ValveBase extends DeviceBase {
  /** The zones that this accessory started, to know which failed starts are its own */
  private readonly startedZones: Set<number> = new Set()
  /** The stop commands that the controller did not confirm yet */
  private readonly pendingStops: Map<number, Promise<void>> = new Map()

  constructor(
    platform: RainbirdPlatform,
    accessory: PlatformAccessory,
    device: devicesConfig,
    rainbird: RainBirdService,
  ) {
    super(platform, accessory, device, rainbird)

    this.subscriptions.push(watchFailedStarts(rainbird, this.startedZones, zone =>
      this.commandFailed(zone, `Zone ${zone} could not be turned on. The RainBird message before this one says why.`)))
  }

  /** Show in HomeKit if a zone is on, after a command for it failed */
  protected abstract showZoneActive(zone: number, active: boolean): void

  protected async startZone(zone: number, durationSeconds: number): Promise<void> {
    this.startedZones.add(zone)
    this.pendingStops.delete(zone)
    this.pendingStops.delete(ALL_ZONES)
    if (this.platform.supportsStackRunZone(this.rainbird)) {
      const durationMinutes = Math.max(1, Math.min(Math.ceil(durationSeconds / 60), 255))
      await this.rainbird!.stackRunZone(0, zone, durationMinutes)
    } else {
      this.rainbird!.activateZone(zone, durationSeconds)
    }
  }

  protected async stopZone(zone: number): Promise<void> {
    this.startedZones.delete(zone)
    await this.confirmStop(zone, () => this.rainbird!.deactivateZone(zone))
  }

  /** Stop all watering, also of zones that still wait and of a schedule that runs */
  protected async stopAllZones(): Promise<void> {
    this.startedZones.clear()
    await this.confirmStop(ALL_ZONES, () => {
      this.rainbird!.deactivateAllZones()
      return this.rainbird!.stopIrrigation()
    })
  }

  /**
   * Send a stop command. The library tries it again without an end when the controller
   * does not answer, so do not wait for longer than it normally takes.
   */
  private async confirmStop(zone: number, send: () => Promise<void>): Promise<void> {
    // One that still waits is not sent twice, as the second could skip another zone
    const stop = this.pendingStops.get(zone) ?? send()
    this.pendingStops.set(zone, stop)
    const done = () => {
      if (this.pendingStops.get(zone) === stop) {
        this.pendingStops.delete(zone)
      }
    }
    stop.then(done, done)

    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        stop,
        new Promise((_resolve, reject) => {
          timeout = setTimeout(() => reject(new Error(`the controller did not confirm it within ${STOP_TIMEOUT_SECONDS} seconds, the water may still run`)), STOP_TIMEOUT_SECONDS * 1000)
        }),
      ])
    } finally {
      clearTimeout(timeout)
    }
  }

  protected commandFailed(zones: number | number[], message: string): void {
    this.errorLog(message)
    // After a failed stop, the library no longer has the zone as active while it still runs
    for (const zone of [zones].flat()) {
      this.showZoneActive(zone, this.rainbird!.isActive(zone) || this.rainbird!.isInUse(zone))
    }
    this.rainbird!.refreshStatus()
  }
}
