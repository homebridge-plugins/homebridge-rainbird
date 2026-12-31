import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

describe('the warning about matter', () => {
  // Homebridge does not tell a plugin if the Matter bridge is paired, so the
  // HomeKit accessories go as soon as the Matter ones are there.
  // The Support tab of the settings page shows the README
  it.each(['../config.schema.json', '../README.md'])('says in %s what turning it on removes', (file) => {
    const text = readFileSync(new URL(file, import.meta.url), 'utf8')
    expect(text).toMatch(/not paired with an app yet[^\n]*rooms and automations are lost/)
  })
})
