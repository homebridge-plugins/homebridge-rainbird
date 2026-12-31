import type { Sample } from '@bwp91/plugin-ui-kit/testing'

/** Made-up data for the tests and for `npm run ui:preview`. */
export default {
  config: {
    name: 'RainBird',
    devices: [
      { ipaddress: '192.0.2.20', password: 'secret' },
    ],
  },
  accessories: [
    {
      UUID: '1',
      displayName: 'Front Garden',
      context: { deviceID: 'RB-1', model: 'ESP-TM2', FirmwareRevision: '1.3' },
    },
  ],
} satisfies Sample
