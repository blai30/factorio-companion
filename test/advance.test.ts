import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { UserError } from '../src/service.ts'
import { testService } from './helpers.ts'

const START = 1000

/** A service whose copy runs `ticksPerPoll` ticks between polls. `onPoll` can replace the copy. */
function advancingService(ticksPerPoll: number, onPoll?: (loads: { loadCount: number }) => void) {
  const service = testService()
  const { backend } = service
  let tick = START
  let remaining = 0
  backend.run = async (_script, args) => {
    remaining = args?.ticks as number
    return { started_at_tick: tick }
  }
  backend.runBody = async () => {
    onPoll?.(backend)
    const step = Math.min(ticksPerPoll, remaining)
    tick += step
    remaining -= step
    return { tick, remaining }
  }
  return service
}

describe('advanceTicks', () => {
  it('waits until every tick has run', async () => {
    await using service = advancingService(40)
    assert.deepEqual(await service.advanceTicks(100), { tick: START + 100, advanced: 100 })
  })

  it('fails right away when the copy was reloaded', async () => {
    await using service = advancingService(0, (backend) => backend.loadCount++)
    await assert.rejects(
      service.advanceTicks(100),
      (err: unknown) => err instanceof UserError && /crashed/.test(err.message)
    )
  })

  it('says so when a newer save replaced the copy', async () => {
    await using service = advancingService(0, (backend) => backend.loadCount++)
    let key = 'old'
    service.backend.stateKey = () => key
    const poll = service.backend.runBody
    service.backend.runBody = async (body) => {
      key = 'new'
      return poll(body)
    }
    await assert.rejects(service.advanceTicks(100), /save was loaded/)
  })
})
