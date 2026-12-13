import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { scheduleStops, waitText } from '../src/schedule.ts'

describe('waitText', () => {
  it('joins conditions with AND and OR', () => {
    const text = waitText([
      { type: 'inactivity', compare_type: 'or', ticks: 300 },
      { type: 'full', compare_type: 'or' },
      {
        type: 'item_count',
        compare_type: 'and',
        signal: 'iron-plate',
        comparator: '>=',
        constant: 200,
      },
    ])
    assert.equal(text, 'inactivity 5s OR full cargo AND iron-plate >= 200')
  })

  it('renders time, empty cargo, and circuit conditions', () => {
    const text = waitText([
      { type: 'time', ticks: 1800 },
      { type: 'empty', compare_type: 'and' },
      {
        type: 'circuit',
        compare_type: 'or',
        signal: 'virtual:signal-A',
        comparator: '>',
        constant: 0,
      },
    ])
    assert.equal(text, 'time 30s AND empty cargo OR circuit virtual:signal-A > 0')
  })

  it('compares two signals when a second signal is set', () => {
    const text = waitText([
      {
        type: 'circuit',
        signal: 'virtual:signal-A',
        comparator: '<',
        second_signal: 'virtual:signal-B',
      },
    ])
    assert.equal(text, 'circuit virtual:signal-A < virtual:signal-B')
  })

  it('falls back to the type name', () => {
    assert.equal(waitText([{ type: 'all_requests_satisfied' }]), 'all requests satisfied')
  })

  it('handles a stop without conditions', () => {
    assert.equal(waitText([]), 'no wait conditions')
  })
})

describe('scheduleStops', () => {
  it("renders wait text and normalizes Lua's empty tables", () => {
    assert.deepEqual(
      scheduleStops([
        { station: 'nauvis', current: true, temporary: false, conditions: [{ type: 'full' }] },
        { station: 'fulgora', current: false, temporary: true, conditions: {} },
      ]),
      [
        { station: 'nauvis', current: true, temporary: false, wait: 'full cargo' },
        { station: 'fulgora', current: false, temporary: true, wait: 'no wait conditions' },
      ]
    )
    assert.deepEqual(scheduleStops({}), [])
  })
})
