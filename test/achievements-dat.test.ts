import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { datCounter, parseAchievementsDat } from '../src/achievements-dat.ts'

const text = (value: string) => [value.length, ...Buffer.from(value, 'ascii')]
const u16 = (value: number) => {
  const buffer = Buffer.alloc(2)
  buffer.writeUInt16LE(value)
  return [...buffer]
}
const u32 = (value: number) => {
  const buffer = Buffer.alloc(4)
  buffer.writeUInt32LE(value)
  return [...buffer]
}
const f64 = (value: number) => {
  const buffer = Buffer.alloc(8)
  buffer.writeDoubleLE(value)
  return [...buffer]
}

function datFile(records: [string, string, number[]][], trailing: number[] = []) {
  return Uint8Array.from([
    ...Array<number>(9).fill(0),
    ...u16(1),
    ...text('produce-achievement'),
    ...u16(1),
    ...text('mass-production-1'),
    ...u16(7),
    ...u32(records.length),
    ...records.flatMap(([type, name, payload]) => [...text(type), ...text(name), ...payload]),
    ...u32(trailing.length),
    ...trailing.flatMap(u16),
  ])
}

describe('parseAchievementsDat', () => {
  const records = parseAchievementsDat(
    datFile(
      [
        ['produce-achievement', 'mass-production-3', f64(6177830)],
        ['kill-achievement', 'pyromaniac', f64(0)],
        ['deliver-by-robots-achievement', 'delivery-service', u32(8466)],
        [
          'construct-with-robots-achievement',
          'automated-construction',
          [...u32(100), ...u32(11751)],
        ],
        ['complete-objective-achievement', 'express-delivery', []],
        ['change-surface-achievement', 'visit-fulgora', [1]],
        ['dont-craft-manually-achievement', 'lazy-bastard', u32(108)],
      ],
      [7]
    )
  )

  it('reads every record in order', () => {
    assert.deepEqual(
      records.map((record) => record.name),
      [
        'mass-production-3',
        'pyromaniac',
        'delivery-service',
        'automated-construction',
        'express-delivery',
        'visit-fulgora',
        'lazy-bastard',
      ]
    )
    assert.equal(records[4]?.payload.length, 0)
  })

  it('reads double, u32, and robot construction counters', () => {
    assert.equal(datCounter(records[0]!), 6177830)
    assert.equal(datCounter(records[1]!), 0)
    assert.equal(datCounter(records[2]!), 8466)
    assert.equal(datCounter(records[3]!), 100)
  })

  it('reads any other four-byte payload as a u32 counter', () => {
    assert.equal(datCounter(records[6]!), 108)
  })

  it('has no counter for record-only and flag payloads', () => {
    assert.equal(datCounter(records[4]!), null)
    assert.equal(datCounter(records[5]!), null)
  })

  it('rejects an unknown record type', () => {
    assert.throws(
      () => parseAchievementsDat(datFile([['new-achievement', 'x-1', []]])),
      /Unknown achievement record type 'new-achievement'/
    )
  })

  it('rejects a truncated file', () => {
    const data = datFile([['kill-achievement', 'pyromaniac', f64(1)]])
    assert.throws(() => parseAchievementsDat(data.subarray(0, data.length - 6)), /ends early/)
  })

  it('rejects trailing bytes', () => {
    assert.throws(
      () => parseAchievementsDat(Uint8Array.from([...datFile([]), 0])),
      /Unexpected data/
    )
  })
})
