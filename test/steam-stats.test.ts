import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { parseKeyValues, readSteamUnlocks } from '../src/steam-stats.ts'

const cstring = (value: string) => [...Buffer.from(value, 'utf8'), 0]
const int32 = (value: number) => {
  const buffer = Buffer.alloc(4)
  buffer.writeInt32LE(value)
  return [...buffer]
}
const node = (key: string, ...children: number[][]) => [0, ...cstring(key), ...children.flat(), 8]
const int = (key: string, value: number) => [2, ...cstring(key), ...int32(value)]
const string = (key: string, value: string) => [1, ...cstring(key), ...cstring(value)]
const file = (...children: number[][]) => Uint8Array.from([...children.flat(), 8])

const schema = file(
  node(
    '427520',
    node(
      'stats',
      node(
        '1',
        node(
          'bits',
          node('0', string('name', 'express-delivery')),
          node('1', string('name', 'pyromaniac'))
        )
      ),
      node('2', node('bits', node('0', string('name', 'golem'))))
    )
  )
)

describe('parseKeyValues', () => {
  it('reads nested nodes, strings, and ints', () => {
    assert.deepEqual(parseKeyValues(file(node('root', string('a', 'b'), int('n', -2)))), {
      root: { a: 'b', n: -2 },
    })
  })

  it('reads floats and 64-bit ints', () => {
    const float = Buffer.alloc(4)
    float.writeFloatLE(1.5)
    const bigint = Buffer.alloc(8)
    bigint.writeBigUInt64LE(5_000_000_000n)
    const data = file(node('root', [3, ...cstring('f'), ...float], [7, ...cstring('u'), ...bigint]))
    assert.deepEqual(parseKeyValues(data), { root: { f: 1.5, u: 5_000_000_000 } })
  })

  it('treats type 11 as a node end', () => {
    const data = Uint8Array.from([...int('n', 1), 11, ...int('ignored', 2)])
    assert.deepEqual(parseKeyValues(data), { n: 1 })
  })

  it('rejects an unterminated string', () => {
    assert.throws(
      () => parseKeyValues(Uint8Array.from([1, ...cstring('k'), 118, 97])),
      /Unterminated string/
    )
  })

  it('rejects an unknown type', () => {
    assert.throws(
      () => parseKeyValues(Uint8Array.from([9, ...cstring('x')])),
      /Unknown KeyValues type 9/
    )
  })
})

describe('readSteamUnlocks', () => {
  it('maps unlocked bits to names and unlock times', () => {
    const cache = file(
      node(
        '427520',
        node('1', int('data', 0b01), node('AchievementTimes', int('0', 1_765_000_000)))
      )
    )
    const unlocks = readSteamUnlocks(cache, schema)
    assert.deepEqual(unlocks.get('express-delivery'), {
      unlocked: true,
      unlocked_at: 1_765_000_000_000,
    })
    assert.deepEqual(unlocks.get('pyromaniac'), { unlocked: false, unlocked_at: null })
    // Stat 2 has no user entry at all.
    assert.deepEqual(unlocks.get('golem'), { unlocked: false, unlocked_at: null })
  })

  it('reads bit 31 of a negative bitmask', () => {
    const wide = file(
      node('427520', node('stats', node('1', node('bits', node('31', string('name', 'last'))))))
    )
    const cache = file(node('427520', node('1', int('data', -2147483648))))
    assert.equal(readSteamUnlocks(cache, wide).get('last')?.unlocked, true)
  })

  it('treats a non-numeric bit offset as locked', () => {
    const odd = file(
      node('427520', node('stats', node('1', node('bits', node('x', string('name', 'odd'))))))
    )
    // Bit 0 is set, which a NaN shift would wrongly read.
    const cache = file(node('427520', node('1', int('data', 1))))
    assert.deepEqual(readSteamUnlocks(cache, odd).get('odd'), {
      unlocked: false,
      unlocked_at: null,
    })
  })
})
