import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'

import {
  mostRecentAccount,
  readAccount,
  statsFiles,
  usesModdedAchievements,
} from '../src/account.ts'

// An achievements.dat with no records: 9 header bytes, no id groups, no records, no trailing ids.
const EMPTY_DAT = Uint8Array.from([...Array<number>(9).fill(0), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
// A KeyValues file with one empty root node.
const EMPTY_KV = Uint8Array.from([0, ...Buffer.from('427520'), 0, 8, 8])

const tempDir = () => fs.mkdtempDisposableSync(path.join(os.tmpdir(), 'fc-account-'))

describe('mostRecentAccount', () => {
  it('picks the MostRecent user and converts SteamID64 to the account id', () => {
    const vdf = `"users"
{
\t"76561197960265729"
\t{
\t\t"AccountName"\t\t"other"
\t\t"MostRecent"\t\t"0"
\t}
\t"76561198039156631"
\t{
\t\t"AccountName"\t\t"me"
\t\t"MostRecent"\t\t"1"
\t}
}`
    assert.equal(mostRecentAccount(vdf), '78890903')
  })

  it('returns null without users', () => {
    assert.equal(mostRecentAccount('"users"\n{\n}'), null)
  })
})

describe('usesModdedAchievements', () => {
  it('ignores official mods and disabled mods', () => {
    const list = (mods: [string, boolean][]) =>
      JSON.stringify({ mods: mods.map(([name, enabled]) => ({ name, enabled })) })
    assert.equal(
      usesModdedAchievements(
        list([
          ['base', true],
          ['space-age', true],
          ['quality', true],
        ])
      ),
      false
    )
    assert.equal(
      usesModdedAchievements(
        list([
          ['base', true],
          ['even-distribution', false],
        ])
      ),
      false
    )
    assert.equal(
      usesModdedAchievements(
        list([
          ['base', true],
          ['even-distribution', true],
        ])
      ),
      true
    )
  })
})

describe('statsFiles', () => {
  it("prefers the account's cache", () => {
    using dir = tempDir()
    for (const name of [
      'UserGameStats_1_427520.bin',
      'UserGameStats_78890903_427520.bin',
      'UserGameStats_78890903_999.bin',
    ])
      fs.writeFileSync(path.join(dir.path, name), '')
    assert.deepEqual(statsFiles(dir.path, '78890903'), {
      cache: path.join(dir.path, 'UserGameStats_78890903_427520.bin'),
      schema: path.join(dir.path, 'UserGameStatsSchema_427520.bin'),
    })
    assert.equal(
      statsFiles(dir.path, null).cache,
      path.join(dir.path, 'UserGameStats_1_427520.bin')
    )
    assert.equal(statsFiles(dir.path, '2').cache, null)
  })
})

describe('readAccount', () => {
  it('reads both files and reports their modified time', () => {
    using dir = tempDir()
    const dat = path.join(dir.path, 'achievements.dat')
    fs.writeFileSync(dat, EMPTY_DAT)
    fs.writeFileSync(path.join(dir.path, 'UserGameStats_5_427520.bin'), EMPTY_KV)
    fs.writeFileSync(path.join(dir.path, 'UserGameStatsSchema_427520.bin'), EMPTY_KV)
    const account = readAccount({ dat, statsDir: dir.path, account: '5' })
    assert.deepEqual(account.dat, [])
    assert.equal(account.steam?.size, 0)
    assert.equal(account.sources.dat.modified, fs.statSync(dat).mtimeMs)
    assert.equal(account.sources.steam.path, path.join(dir.path, 'UserGameStats_5_427520.bin'))
    assert.equal(account.sources.dat.error, undefined)
  })

  it('reports a missing dat and still reads Steam', () => {
    using dir = tempDir()
    fs.writeFileSync(path.join(dir.path, 'UserGameStats_5_427520.bin'), EMPTY_KV)
    fs.writeFileSync(path.join(dir.path, 'UserGameStatsSchema_427520.bin'), EMPTY_KV)
    const account = readAccount({
      dat: path.join(dir.path, 'missing.dat'),
      statsDir: dir.path,
      account: '5',
    })
    assert.equal(account.dat, null)
    assert.match(account.sources.dat.error ?? '', /ENOENT/)
    assert.notEqual(account.steam, null)
  })

  it('reports missing Steam paths', () => {
    const account = readAccount({ dat: null, statsDir: null, account: null })
    assert.equal(account.sources.dat.error, 'Steam login not found')
    assert.equal(account.sources.steam.error, 'Steam not found')
  })
})
