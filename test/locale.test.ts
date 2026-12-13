import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'

import { gameLanguage, loadAchievementText, loadNames } from '../src/locale.ts'

function fakeDataDir() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'factorio-locale-'))
  const files: Record<string, string> = {
    'core/locale/en/core.cfg': '[gui]\nok=OK\n',
    'core/locale/de/core.cfg': '',
    'base/locale/en/base.cfg': [
      '\uFEFF[item-name]',
      'iron-plate=Iron plate',
      '; comment=Not a name',
      '[entity-name]',
      'iron-plate=Iron plate entity',
      'stone-furnace=Stone furnace',
      'demolisher-segment=__1__ segment',
      '[item-description]',
      'iron-plate=A plate.',
    ].join('\r\n'),
    'space-age/locale/en/space-age.cfg': '[space-location-name]\nvulcanus=Vulcanus\n',
    'base/locale/de/base.cfg': '[item-name]\niron-plate=Eisenplatte\n',
  }
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('loadNames', () => {
  const root = fakeDataDir()

  it('reads names across mods and sections, skipping descriptions, comments and parameterized names', () => {
    assert.deepEqual(loadNames(root, 'en'), {
      'iron-plate': 'Iron plate',
      'stone-furnace': 'Stone furnace',
      vulcanus: 'Vulcanus',
    })
  })

  it('prefers the game language and falls back to English', () => {
    const names = loadNames(root, 'de')
    assert.equal(names['iron-plate'], 'Eisenplatte')
    assert.equal(names.vulcanus, 'Vulcanus')
  })
})

describe('gameLanguage', () => {
  const root = fakeDataDir()

  it('uses the locale from config.ini', () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'factorio-user-'))
    fs.mkdirSync(path.join(userDataDir, 'config'))
    fs.writeFileSync(path.join(userDataDir, 'config', 'config.ini'), '[general]\nlocale=de\n')
    assert.equal(gameLanguage(root, userDataDir), 'de')
  })

  it("falls back to English for a language the game doesn't have", () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'factorio-user-'))
    fs.mkdirSync(path.join(userDataDir, 'config'))
    fs.writeFileSync(path.join(userDataDir, 'config', 'config.ini'), '[general]\nlocale=xx\n')
    assert.equal(gameLanguage(root, userDataDir), 'en')
  })
})

describe('loadAchievementText', () => {
  it('reads achievement names and descriptions with English as the fallback', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'factorio-locale-'))
    const files: Record<string, string> = {
      'base/locale/en/base.cfg': [
        '[technology-name]',
        'steam-power=Steam power tech',
        '[achievement-name]',
        'steam-power=Steam power',
        'lazy-bastard=Lazy bastard',
        '[achievement-description]',
        'lazy-bastard=Launch a rocket while crafting no more than 111 items by hand.',
      ].join('\n'),
      'base/locale/de/base.cfg': '[achievement-name]\nlazy-bastard=Faulpelz\n',
    }
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      fs.writeFileSync(path.join(root, file), text)
    }
    const text = loadAchievementText(root, 'de')
    assert.equal(text.names['lazy-bastard'], 'Faulpelz')
    assert.equal(text.names['steam-power'], 'Steam power')
    assert.equal(
      text.descriptions['lazy-bastard'],
      'Launch a rocket while crafting no more than 111 items by hand.'
    )
  })
})
