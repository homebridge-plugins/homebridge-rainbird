import { readFileSync } from 'node:fs'

import { Linter } from 'eslint'
import globals from 'globals'
import { describe, expect, it } from 'vitest'

describe('the warning about matter', () => {
  // Homebridge does not tell a plugin if the Matter bridge is paired, so the
  // HomeKit accessories go as soon as the Matter ones are there
  it.each(['../config.schema.json', './homebridge-ui/public/index.html'])('says in %s what turning it on removes', (file) => {
    const text = readFileSync(new URL(file, import.meta.url), 'utf8')
    expect(text).toMatch(/not paired with an app yet[^\n]*rooms and automations are lost/)
  })
})

describe('settings page script', () => {
  // The page's script is not linted with the rest of the code, so an undefined
  // name only shows up when someone clicks the button that uses it. The Enable
  // button called an enablePlugin() that never existed
  it('uses no undefined names', () => {
    const html = readFileSync(new URL('./homebridge-ui/public/index.html', import.meta.url), 'utf8')
    const script = html.match(/<script>([\s\S]*?)<\/script>/)![1]
    // The page sets some globals by plain assignment, and the browser exposes element ids
    const known = new Set([
      ...[
        ...script.matchAll(/^\s*(\w+) = /gm),
      ].map(m => m[1]),
      ...[
        ...html.matchAll(/ id="(\w+)"/g),
      ].map(m => m[1]),
    ])
    const undefinedNames = new Linter()
      .verify(script, {
        languageOptions: {
          ecmaVersion: 'latest',
          sourceType: 'script',
          globals: { ...globals.browser, homebridge: 'readonly' },
        },
        rules: { 'no-undef': 'error' },
      })
      .map(m => m.message.match(/'(\w+)'/)?.[1] ?? m.message)
      .filter(name => !known.has(name))
    expect(undefinedNames).toEqual([])
  })
})
