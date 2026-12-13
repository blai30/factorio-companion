import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'

import { IconIndex } from '../src/icons.ts'

function fakeDataDir() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'factorio-icons-'))
  const files = [
    'base/graphics/icons/iron-plate.png',
    'base/graphics/icons/wall.png',
    'base/graphics/icons/foundry.png',
    'base/graphics/icons/fluid/water.png',
    'base/graphics/icons/fluid/barreling/empty-barrel.png',
    'space-age/graphics/icons/foundry.png',
    'base/graphics/icons/signal/signal_A.png',
    'base/graphics/technology/mining-productivity.png',
    'space-age/graphics/achievement/express-delivery.png',
  ]
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), '')
  }
  return root
}

describe('IconIndex', () => {
  const root = fakeDataDir()
  const icons = new IconIndex(root)

  it('finds icons in nested folders', () => {
    assert.equal(icons.find('water'), path.join(root, 'base/graphics/icons/fluid/water.png'))
  })

  it("prefers the later-loaded mod's icon", () => {
    assert.equal(icons.find('foundry'), path.join(root, 'space-age/graphics/icons/foundry.png'))
  })

  it('resolves renamed icons and filled barrels', () => {
    assert.equal(icons.find('stone-wall'), path.join(root, 'base/graphics/icons/wall.png'))
    assert.equal(
      icons.find('water-barrel'),
      path.join(root, 'base/graphics/icons/fluid/barreling/empty-barrel.png')
    )
  })

  it('maps virtual signals to their underscore file names', () => {
    assert.equal(icons.find('signal-A'), path.join(root, 'base/graphics/icons/signal/signal_A.png'))
  })

  it('finds leveled technologies by their base name', () => {
    assert.equal(
      icons.findTechnology('mining-productivity-3'),
      path.join(root, 'base/graphics/technology/mining-productivity.png')
    )
  })

  it('finds achievement icons', () => {
    assert.equal(
      icons.findAchievement('express-delivery'),
      path.join(root, 'space-age/graphics/achievement/express-delivery.png')
    )
    assert.equal(icons.findAchievement('iron-plate'), null)
  })

  it('returns null for unknown names', () => {
    assert.equal(icons.find('not-a-thing'), null)
  })
})
