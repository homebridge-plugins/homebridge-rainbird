## v3.2.0 (Pending Release)

### Changed

- fix(ui): show the same logo on the settings page as in the readme
- chore(github): let Dependabot check for updates once a month, with small updates together
- feat(ui): use the shared settings page of the homebridge plugins
- chore: remove ts-node, nodemon, typedoc and eslint, as nothing uses them directly
- ci: use the same release workflow as the other plugins
- fix(ui): give the settings page the same look as in the other plugins
- chore(github): use the default code scanning of github, without a workflow file
- chore(lint): turn off three old rules for vue files
- chore(deps): dependency updates

## v3.1.18 (2026-12-30)

### Changed

- fix: check the clock of the controller only once per hour, with rainbird 1.2.21

## v3.1.17 (2026-12-29)

### Changed

- chore(deps): update the antfu eslint config to v11
- fix: keep the accessories of two controllers apart when they report no serial number
- fix: send each controller the start command it knows when two report no serial number
- fix(matter): show a valve as closed again when its zone did not start
- fix: do not show the delay switch as off when the delay is not known, and update it in matter
- fix: do not show the delay switch as changed when the command did not reach the controller
- fix: do not stop homebridge when an accessory cannot be made, and still make the others
- fix: set up a controller by itself after an error at the start, without a restart of homebridge
- fix(matter): cancel the zones that wait when the valve of the controller is closed
- fix: also cancel the zones that wait when a program switch is turned off
- chore(deps): dependency updates

## v3.1.16 (2026-12-29)

### Changed

- fix: stop all watering when the irrigation system is turned off in homekit
- chore(deps): dependency updates

## v3.1.15 (2026-12-29)

### Changed

- fix(matter): remove accessories that are turned off in the settings, also with delete device
- fix(matter): keep the accessories of a controller when its ip address changes (#613)
- docs(matter): say in the settings that turning on matter removes the homekit accessories
- fix: send the command for every zone when a scene changes several zones at once
- fix: do not lose a valve command when a status update comes in at the same moment
- fix: show in homekit and in the log when a valve command did not work

## v3.1.14 (2026-12-29)

### Changed

- fix(matter): keep external controllers in homekit when matter is on for external accessories only

## v3.1.13 (2026-12-29)

### Changed

- docs: use the new certified by homebridge badge in the readme
- fix(matter): make valves and switches work again after a restart
- fix(matter): keep the homekit accessories until the matter ones are really there
- fix: refuse valve and switch commands until the controller is set up
- fix: set up the other controllers when one does not answer
- fix(matter): refuse switch commands after a restart until the controller answers
- fix(matter): turn the stop irrigation switch back off after it was used
- chore(deps): dependency updates

## v3.1.12 (2026-12-27)

### Changed

- docs: explain matter mode and list more controllers
- chore(deps): dependency updates

## v3.1.11 (2026-12-19)

### Changed

- chore(deps): dependency updates
- fix(build): list the node.js types in tsconfig, a dependency stopped loading them
- fix(ui): remove the disabled banner, whose enable button called a function that did not exist

## v3.1.10 (2026-11-14)

### Changed

- ci: update github actions to their latest versions (#607)
- fix(schema): give the default logging choice a value, so the ui stops flagging it as missing
- docs: add a matter note and point the rainbird library link at homebridge-plugins
- chore: leave CLAUDE.md out of the published package
- fix: keep a controller's accessories when its ip address changes, not add a second copy (#613)
- ci: publish releases with node.js v26, the current lts
- chore(deps): dependency updates

## v3.1.9 (2026-10-18)

### Changed

- chore(deps): dependency updates

## v3.1.8 (2026-08-18)

### Changed

- fix: guard controller enhancement logging when a supported command returns undefined (#596) (@ethanhawkes-gif)
- chore(deps): dependency updates

## v3.1.7 (2026-08-13)

### Changed

- fix: keep debug warnings, errors and successes out of the log unless debug is on
- chore(deps): dependency updates

## v3.1.6 (2026-08-09)

### Changed

- chore: keep test files out of the published package
- chore: add a test setup with tests for the shared helper functions
- chore(github): run the build and tests in ci, on node 22, 24 and 26
- chore: use the same lint setup across every plugin
- chore: add a changelog:sync script to populate the pending section from the commits
- chore: count a repeated commit subject once when syncing the changelog
- chore(github): check the changelog against the commits in ci
- chore(deps): dependency updates
- chore: restore the original author and remove personal funding links
- docs: add node 26 to the supported node versions
- chore: allow dependency install scripts by package name rather than pinned version, so a version bump cannot silently block a native build
- chore: exclude test files and the test config from the published package
- fix: restore debug logging when the plugin runs in a child bridge
- fix: keep polling every controller when one device entry is incomplete
- fix: remove every accessory for a deleted controller, and stop the false network error
- fix: stop warning once per zone about a test command the controller does not have
- fix: clamp the remaining duration range as the warning says it will
- fix: honour a controller's own refresh rate, and remove a rate setting nothing read
- fix: stop a failed hourly refresh or test-switch reset from ending the process
- fix: stop the polling and status subscriptions when homebridge shuts down
- fix: log the error message rather than the whole error object, which can carry the api response
- fix(schema): define the push rate setting the settings page already tried to show
- fix: stop confirming updateRate in the log, when nothing reads it
- fix: clamp the poll interval, so a very large refresh rate cannot make it poll every millisecond

## v3.1.5 (2026-07-28)

### Changed

- chore(github): allow the codeql scan to be started manually
- chore(github): stop concurrent release runs racing for the same version
- chore: add the supports-matter keyword
- chore(github): use the shared homebridge action to deprecate past pre-releases
- style(ui): standardise the custom ui layout and sync the support tab with the readme
- fix(schema): declare required fields the standard way so the homebridge ui stops reporting a config validation failure
- chore: declare the supports-hap transport keyword for the homebridge ui
- chore(deps): dependency updates

## v3.1.4 (2026-07-20)

### Changed

- fix(schema): give the logging levels clear, distinct names
- chore(deps): dependency updates

## v3.1.3 (2026-07-18)

### Changed

- fix: keep matter display names within the 32 character limit (#587)
- fix: remove stale cached hap accessories when matter mode is active (#586)
- fix: use request packing that newer lnk2 firmware accepts (#588) (@RedRed-blip)
- chore(deps): update dependencies
- chore: add .idea to .gitignore
- chore(github): align workflows, funding and issue templates with the other org plugins
- chore: align npm publishing files with the other org plugins
- chore: standardise the eslint setup with the other org plugins
- style: apply the standardised lint rules
- chore: standardise the package scripts and publishing config
- chore: update the plugin metadata for the new maintainer
- chore: sync the package version with the released v3.1.2
- docs: refresh the readme
- docs: add claude and copilot instructions files
- docs: use the standard org readme banner
- chore(github): update the setup-node action to v7
- chore(deps): dependency updates

## [3.1.2](https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.1.1...v3.1.2) (2026-05-04)

## What's Changed
- rename HAP platform implementation file to `Platform.HAP.ts`
- rename Matter platform implementation file to `Platform.Matter.ts`
- update all TypeScript imports and entrypoint references for renamed platform files
- align platform file headers and repository instructions with the new filenames
- update Homebridge engine range to `^2.0.0`

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.1.1...v3.1.2

## [3.1.1](https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.0.10...v3.1.1) (2026-04-14)

## What's Changed
- add native Homebridge Matter support pathway with HAP fallback when Matter is unavailable

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.0.10...v3.1.1

## [3.1.0](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v3.1.0) (2026-04-14)

## What's Changed
- add native Homebridge Matter support pathway with HAP fallback when Matter is unavailable

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.0.10...v3.1.0

## [3.0.10](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v3.0.10) (2026-04-14)

## What's Changed
- No notable changes recorded in changelog automation output.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.0.9...v3.0.10

## [3.0.9](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v3.0.9) (2026-04-13)

## What's Changed
- No notable changes recorded in changelog automation output.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.0.8...v3.0.9

## [3.0.8](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v3.0.8) (2026-04-13)

## What's Changed
- gate TestZone by command support and harden firmware fallback
- integrate remaining rainbird 1.2.7 command capabilities

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.0.5...v3.0.8

## [3.0.7](https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.0.6...v3.0.7) (2026-04-07)

### Features

- add optional per-zone Test Zone switch accessory using the RainBird 1.2.7 `testZone()` API
- add `showTestZoneSwitch` device config option and schema support
- use RainBird `getControllerFirmwareVersion()` for accessory firmware revision with fallback behavior
- detect and log controller command capabilities via `getCommandSupport()` for new 1.2.7 commands
- use `stackRunZone()` for zone activations when supported by the controller
- read and log `getWaterBudget()`, `getZonesSeasonalAdjustFactor()`, and `getControllerEventTimestamp()` values when supported

### Dependency Updates

- bump `rainbird` to `^1.2.7`
- bump `@homebridge/plugin-ui-utils` to `^2.2.3`
- bump `@antfu/eslint-config` to `^7.7.3`
- bump `@types/node` to `^25.5.2`
- bump `eslint` to `^10.2.0`
- bump `eslint-plugin-format` to `^2.0.1`
- bump `homebridge` to `^1.11.4`
- bump `nodemon` to `^3.1.14`
- bump `typedoc` to `^0.28.18`
- bump `typescript` to `^6.0.2`

### Code Quality

- move firmware parsing regex patterns in `DeviceBase` to module-scope constants for updated lint rules
- avoid side-effect-only constructor usage by tracking created handler instances in platform code
- normalize platform accessory creation through a constructor alias that uses an UpperCamelCase identifier
- add `"types": ["node"]` to tsconfig for TypeScript 6 compatibility

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.0.6...v3.0.7

## [3.0.6](https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.0.5...v3.0.6) (2026-01-27)

### What's Changed

- Update dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.0.5...v3.0.6

## [3.0.5](https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.0.4...v3.0.5) (2026-01-14)

### What's Changed

- Add robust error handling for RainBird controller connection failures. [#564](https://github.com/homebridge-plugins/homebridge-rainbird/issues/564)

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.0.4...v3.0.5

## [3.0.4](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v3.0.4) (2025-09-18)

## What's Changed
* update dependencies by @Donavan Becker in https://github.com/homebridge-plugins/homebridge-rainbird/commit/4d8dd46

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.0.3...v3.0.4

## [3.0.3](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v3.0.3) (2025-06-10)

### What's Changed
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.0.2...v3.0.3

## [3.0.2](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v3.0.2) (2025-03-04)

# *No New Releases During Lent*

### What's Changed
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.0.1...v3.0.2

## [3.0.1](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v3.0.1) (2025-01-25)

### What's Changed
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v3.0.0...v3.0.1

## [3.0.0](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v3.0.0) (2025-01-16)

### What's Changed
- This plugins has moved to a scoped plugin under the `@homebridge-plugins` org.
  - Homebridge UI is designed to transition you to the new scoped plugin.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v2.2.1...v3.0.0

## [2.2.1](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v2.2.1) (2024-11-04)

### What's Changed
- Fix refreshRate Issue

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v2.2.0...v2.2.1

## [2.2.0](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v2.2.0) (2024-11-03)

### What's Changed
- Receive new emitted logs from `rainbird` library
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v2.1.2...v2.2.0

## [2.1.2](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v2.1.2) (2024-09-25)

### What's Changed
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v2.1.1...v2.1.2

## [2.1.1](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v2.1.1) (2024-09-13)

### What's Changed
- Fixed an issue with password field not displaying in UI.
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v2.1.0...v2.1.1

## [2.1.0](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v2.1.0) (2024-08-31)

### What's Changed
- Update `rainbird` modeule to `v1.1.0`
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v2.0.3...v2.1.0

## [2.0.3](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v2.0.3) (2024-05-26)

### What's Changed
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v2.0.2...v2.0.3

## [2.0.2](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v2.0.2) (2024-02-13)

### What's Changed
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v2.0.1...v2.0.2

## [2.0.1](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v2.0.1) (2024-02-13)

### What's Changed
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v2.0.0...v2.0.1

## [2.0.0](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.11.3) (2024-01-31)

### What's Changed
- Moved rainbird module components into a seperate repo: https://github.com/donavanbecker/rainbird
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.11.3...v2.0.0

## [1.11.3](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.11.3) (2023-12-15)

### What's Changed
- Fixed Programs are not aligned between Homebridge and the Rainbird, [#502](https://github.com/homebridge-plugins/homebridge-rainbird/issues/502)
- Fix Program ID for ME3
- Fix issue with determining available zones, [#510](https://github.com/homebridge-plugins/homebridge-rainbird/issues/510)
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.11.2...v1.11.3

## [1.11.2](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.11.2) (2023-11-26)

### What's Changed
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.11.1...v1.11.2

## [1.11.1](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.11.0) (2023-08-27)

### What's Changed
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.11.0...v1.11.1

## [1.11.0](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.11.0) (2023-08-19)

### What's Changed
- Added `minValueRemainingDuration` and `maxValueRemainingDuration` for Remaining Duration Characteristic. [#485](https://github.com/homebridge-plugins/homebridge-rainbird/issues/485)
- Added time remaining to Zone Running log messages. [#486](https://github.com/homebridge-plugins/homebridge-rainbird/issues/486)
- Added `includeZones` to allow only specified zones to be created as Valve accessories. [#488](https://github.com/homebridge-plugins/homebridge-rainbird/issues/488)
- Added showing Idle/Waiting state for zones queued by scheduled programs (only for ESP-TM2 & ESP-ME3 at this stage)
- Added support warning for other models about limited zone state details
- Added Delay Irrigation Switch [#489](https://github.com/homebridge-plugins/homebridge-rainbird/issues/489)
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.10.0...v1.11.0

## [1.10.0](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.10.0) (2023-04-07)

### What's Changed
- Added Program state & Zone Time Remaining for ESP-ME3. [#395](https://github.com/homebridge-plugins/homebridge-rainbird/issues/395) [#396](https://github.com/homebridge-plugins/homebridge-rainbird/issues/396) [Thanks [dacarson](https://github.com/dacarson) for your help]
- Added option to sync the Rainbird controllers date & time with the Homebridge host.
- Housekeeping and updated dependencies.
  - This release will end support for Node v14.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.9.0...v1.10.0

## [1.9.0](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.9.0) (2022-12-08)

### What's Changed
- Fixed Issue where RainBird controller request failed. [#390](https://github.com/homebridge-plugins/homebridge-rainbird/issues/390)
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.8.1...v1.9.0

## [1.8.1](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.8.1) (2022-10-19)

### What's Changed
- Fixed Issue where RainBird controller request failed. [#390](https://github.com/homebridge-plugins/homebridge-rainbird/issues/390)
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.8.0...v1.8.1

## [1.8.0](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.8.0) (2022-10-18)

### What's Changed
- Added Config to allow manually setting firmware version.
- Housekeeping and updated dependencies.


**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.7.3...v1.8.0

## [1.7.3](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.7.3) (2022-08-31)

### What's Changed
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.7.2...v1.7.3

## [1.7.2](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.7.2) (2022-06-25)

### What's Changed
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.7.1...v1.7.2

## [1.7.1](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.7.1) (2022-05-04)

### What's Changed
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.7.0...v1.7.1

## [1.7.0](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.7.0) (2022-03-31)

### What's Changed
- Added option to show zones as separate valve accessories.
- Refactored device classes to use a common base class.
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.6.4...v1.7.0

## [1.6.4](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.6.4) (2022-03-19)

### What's Changed
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.6.3...v1.6.4

## [1.6.3](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.6.3) (2022-02-15)

### What's Changed
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.6.2...v1.6.3

## [1.6.2](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.6.2) (2022-02-12)

### What's Changed
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.6.1...v1.6.2

## [1.6.1](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.6.1) (2022-01-29)

### What's Changed
- Restore Request/Response logging.
- prevent Program Switch showing as running when rain set point reached.
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.6.0...v1.6.1

## [1.6.0](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.6.0) (2022-01-27)

### What's Changed

### Major Change To `Logging`:
- Added the following Logging Options:
  - `Standard`
  - `None`
  - `Debug`
- Removed Device Logging Option, which was pushed into new logging under debug.
- Added Device Logging Override for each Device, by using the Device Config.

### Major Changes to `refreshRate`:
- Added an option to override `refreshRate` for each Device, by using the Device Config.

### Other Changes
- Added option to show Program Switches for Program A, B, & C.
- Added option to enable a switch to Stop Irrigation Switch.
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.5.2...v1.6.0

## [1.5.2](https://github.com/homebridge-plugins/homebridge-rainbird/releases/tag/v1.5.2) (2021-12-15)

### What's Changed
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.5.1...v1.5.2

## [1.5.1](https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.5.0...v1.5.1) (2021-11-12)

### What's Changed
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.5.0...v1.5.1

## [1.5.0](https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.4.0...v1.5.0) (2021-11-06)

### What's Changed
- Added enableZone to find Enabled Zones
- Added Command Logging for plugin
- Housekeeping and updated dependencies.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.4.0...v1.5.0

## [1.4.0](https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.3.0...v1.4.0) (2021-10-28)

### What's Changed
- Added support to show vavles as contact sensors
  - Allows you to get notified in the Home App when a Zone has started.
- Added Device Logging and Debug Logging for plugin
- Changed from `node-fetch` to `axios`
- Housekeeping and updated dependencies.
- Persist configured and duration values
- Fixed issue where some models were not able to stop a zone

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.3.0...v1.4.0

## [1.3.0](https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.2.0...v1.3.0) (2021-10-09)

### What's Changed
- Support for rain sensor using the HomeKit leak sensor
- Suppress a zone's active status when scheduled program has been suspended (due to rain)
- Use "Advance Zone" command instead of "Stop Irrigation" so remaining zones can still run for a scheduled program
- Fixed `RainBird controller request failed RangeError [ERR_OUT_OF_RANGE]` for ESP-ME3 [#57](https://github.com/homebridge-plugins/homebridge-rainbird/issues/57)

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.2.0...v1.3.0

## [1.2.0](https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.1.0...v1.2.0) (2021-09-29)

### What's Changed
- Added CurrentZoneTimeRemainingRequest & CurrentZoneTimeRemainingResponse function.
- Fixed issue where some RainBird controllers (such as ESP-RZXe & ESP-Me) couldn't show the time remaining for a zone that was not started via the plugin (such as a scheduled program).

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.1.0...v1.2.0

## [1.1.0](https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.0.0...v1.1.0) (2021-09-27)

### What's Changed
- Add Support for More Models and Added Compatiable Models to Readme.
- Fixed `Failed to Discover Devices, "Cannot read property 'getTime' of undefined"` [#39](https://github.com/homebridge-plugins/homebridge-rainbird/issues/39).

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v1.0.0...v1.1.0

## [1.0.0](https://github.com/homebridge-plugins/homebridge-rainbird/compare/v0.1.0...v1.0.0) (2021-09-19)

### What's Changed
- Official Release of Homebridge RainBird Plugin.

**Full Changelog**: https://github.com/homebridge-plugins/homebridge-rainbird/compare/v0.1.0...v1.0.0

## [0.1.0](https://github.com/homebridge-plugins/homebridge-rainbird/tag/v0.0.1) (2021-08-29)

### What's Changed
- Initial Release
