import { definePluginUi, deviceFields, devicesTab, EXTERNAL_NOTE, settingsTab, supportTab } from '@bwp91/plugin-ui-kit'

import logo from '../branding/Homebridge_x_Rainbird.svg'

export default definePluginUi({
  name: 'homebridge-rainbird',
  logo: { src: logo, width: '60%' },
  firstConfig: { name: 'RainBird' },
  tabs: [
    settingsTab(),
    devicesTab({
      fields: deviceFields({
        id: device => device.context.deviceID,
        model: device => device.context.model,
        firmware: device => device.context.FirmwareRevision,
      }),
      note: EXTERNAL_NOTE,
    }),
    supportTab(),
  ],
})
