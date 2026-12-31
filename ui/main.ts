import { definePluginUi, devicesTab, settingsTab, supportTab } from '@bwp91/plugin-ui-kit'

import logo from '../branding/Homebridge_x_Rainbird.svg'

export default definePluginUi({
  name: 'homebridge-rainbird',
  logo: { src: logo, width: '60%' },
  firstConfig: { name: 'RainBird' },
  tabs: [
    settingsTab(),
    devicesTab({
      fields: [
        {
          label: 'Device ID',
          value: device => device.context.deviceID,
        },
        {
          label: 'Model',
          value: device => device.context.model,
        },
        {
          label: 'Firmware Version',
          value: device => device.context.FirmwareRevision,
        },
      ],
      note: 'External Accessories Will Not Display Here.',
    }),
    supportTab(),
  ],
})
