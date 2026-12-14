import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { DatRecord } from '../src/achievements-dat.ts'
import {
  buildAchievementsReport,
  filterAchievements,
  type AchievementsInput,
  type RawAchievementPrototype,
  type RawAchievementsReport,
} from '../src/achievements.ts'
import { formatPlayTime } from '../src/shared/types.ts'
import type { SteamUnlock } from '../src/steam-stats.ts'

const HOUR = 216_000

const EXPRESS: RawAchievementPrototype = {
  name: 'express-delivery',
  type: 'complete-objective-achievement',
  order: 'a',
  objective_condition: 'game-finished',
  within: 40 * HOUR,
  allowed_without_fight: false,
}
const MASS_3: RawAchievementPrototype = {
  name: 'mass-production-3',
  type: 'produce-achievement',
  order: 'b',
  amount: 20_000_000,
  limited_to_one_game: false,
}
const ROBOTS_ONE_GAME: RawAchievementPrototype = {
  name: 'you-are-doing-it-right',
  type: 'construct-with-robots-achievement',
  order: 'c',
  limited_to_one_game: true,
}
const RAINING: RawAchievementPrototype = {
  name: 'raining-bullets',
  type: 'dont-build-entity-achievement',
  order: 'd',
  objective_condition: 'rocket-launched',
  dont_build: ['laser-turret'],
  allowed_without_fight: false,
}
const LAZY: RawAchievementPrototype = {
  name: 'lazy-bastard',
  type: 'dont-craft-manually-achievement',
  order: 'e',
  objective_condition: 'rocket-launched',
  amount: 111,
}
const EMBARGO: RawAchievementPrototype = {
  name: 'logistic-network-embargo',
  type: 'dont-build-entity-achievement',
  order: 'f',
  objective_condition: 'late-research',
  research_with: ['space-science-pack'],
  dont_build: ['active-provider-chest', 'requester-chest', 'buffer-chest'],
}
const RUSH: RawAchievementPrototype = {
  name: 'rush-to-space',
  type: 'dont-research-before-researching-achievement',
  order: 'g',
  dont_research: ['production-science-pack', 'utility-science-pack'],
  research_with: ['metallurgic-science-pack', 'electromagnetic-science-pack'],
}
const GOLEM: RawAchievementPrototype = {
  name: 'golem',
  type: 'player-damaged-achievement',
  order: 'h',
}
const MANIAC: RawAchievementPrototype = {
  name: 'tech-maniac',
  type: 'research-achievement',
  order: 'i',
  research_all: true,
}
const TRAIN: RawAchievementPrototype = {
  name: 'trans-factorio-express',
  type: 'train-path-achievement',
  order: 'j',
  minimum_distance: 1000,
}

function raw(overrides: Partial<RawAchievementsReport> = {}): RawAchievementsReport {
  return {
    prototypes: [
      EXPRESS,
      MASS_3,
      ROBOTS_ONE_GAME,
      RAINING,
      LAZY,
      EMBARGO,
      RUSH,
      GOLEM,
      MANIAC,
      TRAIN,
    ],
    ticks_played: 30 * HOUR,
    tick: 30 * HOUR,
    finished: false,
    finished_but_continuing: false,
    rockets_launched: 0,
    built: [],
    researched_packs: [],
    unlocked_items: [],
    technologies: { researched: 50, total: 200 },
    enemies: true,
    ...overrides,
  }
}

const double = (value: number) => {
  const buffer = Buffer.alloc(8)
  buffer.writeDoubleLE(value)
  return Uint8Array.from(buffer)
}
const record = (type: string, name: string, payload: Uint8Array = new Uint8Array()): DatRecord => ({
  type,
  name,
  payload,
})

function input(overrides: Partial<AchievementsInput> = {}): AchievementsInput {
  return {
    raw: raw(),
    dat: [record('produce-achievement', 'mass-production-3', double(6_177_830))],
    steam: new Map<string, SteamUnlock>(),
    commandsUsed: false,
    text: { names: { 'express-delivery': 'Express delivery' }, descriptions: {} },
    sources: { dat: { path: 'a.dat', modified: 1 }, steam: { path: 'b.bin', modified: 1 } },
    ...overrides,
  }
}

const find = (report: ReturnType<typeof buildAchievementsReport>, name: string) =>
  report.achievements.find((achievement) => achievement.name === name)!

describe('buildAchievementsReport', () => {
  it('marks Express delivery ineligible in a finished save under 40 hours', () => {
    const report = buildAchievementsReport(
      input({ raw: raw({ ticks_played: 8_388_673, finished_but_continuing: true }) })
    )
    const express = find(report, 'express-delivery')
    assert.equal(express.status, 'ineligible')
    assert.equal(express.reason, 'Game has already been cleared')
    assert.equal(express.title, 'Express delivery')
    assert.equal(report.finished, true)
  })

  it('reports play time over a time limit', () => {
    const report = buildAchievementsReport(
      input({ raw: raw({ ticks_played: 41 * HOUR + 12 * 3600 }) })
    )
    assert.equal(find(report, 'express-delivery').reason, 'Play time 41h 12m is over the 40h limit')
  })

  it('shows time left while a time limit is still possible', () => {
    const express = find(buildAchievementsReport(input()), 'express-delivery')
    assert.equal(express.status, 'in_progress')
    assert.deepEqual(express.progress, { current: 30 * HOUR, target: 40 * HOUR, unit: 'ticks' })
  })

  it('marks every locked achievement ineligible when commands were used, but keeps unlocks', () => {
    const steam = new Map([['golem', { unlocked: true, unlocked_at: 1000 }]])
    const report = buildAchievementsReport(input({ commandsUsed: true, steam }))
    assert.equal(find(report, 'golem').status, 'unlocked')
    assert.equal(find(report, 'golem').unlocked_at, 1000)
    assert.equal(
      find(report, 'mass-production-3').reason,
      'Achievements are disabled in this save (console commands or map editor)'
    )
    assert.equal(report.commands_used, true)
    assert.equal(report.unlocked, 1)
  })

  it('needs enemies for achievements not allowed without a fight', () => {
    const report = buildAchievementsReport(input({ raw: raw({ enemies: false }) }))
    assert.equal(find(report, 'express-delivery').reason, 'Needs enemies on the map')
    assert.equal(find(report, 'mass-production-3').status, 'in_progress')
  })

  it('marks Raining bullets ineligible after building a laser turret', () => {
    const report = buildAchievementsReport(input({ raw: raw({ built: ['laser-turret'] }) }))
    assert.equal(find(report, 'raining-bullets').reason, 'Built laser turret')
  })

  it('marks Lazy bastard ineligible once a rocket launched without unlocking it', () => {
    const report = buildAchievementsReport(input({ raw: raw({ rockets_launched: 3 }) }))
    assert.equal(find(report, 'lazy-bastard').reason, 'A rocket was already launched in this save')
  })

  it('marks Logistic network embargo ineligible after space science', () => {
    const report = buildAchievementsReport(
      input({ raw: raw({ researched_packs: ['space-science-pack'] }) })
    )
    assert.equal(
      find(report, 'logistic-network-embargo').reason,
      'Already researched with space science pack'
    )
  })

  it('checks Rush to space against planet packs and unlocked items', () => {
    const researched = buildAchievementsReport(
      input({ raw: raw({ researched_packs: ['metallurgic-science-pack'] }) })
    )
    assert.equal(
      find(researched, 'rush-to-space').reason,
      'Already researched with metallurgic science pack'
    )
    const unlocked = buildAchievementsReport(
      input({ raw: raw({ unlocked_items: ['production-science-pack'] }) })
    )
    assert.equal(find(unlocked, 'rush-to-space').reason, 'Unlocked production science pack first')
    const both = buildAchievementsReport(
      input({
        raw: raw({
          researched_packs: ['metallurgic-science-pack'],
          unlocked_items: ['production-science-pack'],
        }),
      })
    )
    assert.equal(
      find(both, 'rush-to-space').reason,
      'Already researched with metallurgic science pack'
    )
    assert.equal(find(buildAchievementsReport(input()), 'rush-to-space').status, 'eligible')
  })

  it('does not treat the account-wide dat total as a one-game unlock', () => {
    const counter = Buffer.alloc(8)
    counter.writeUInt32LE(999_999, 0)
    const report = buildAchievementsReport(
      input({
        steam: null,
        raw: raw({ prototypes: [{ ...ROBOTS_ONE_GAME, amount: 1 }] }),
        dat: [
          record(
            'construct-with-robots-achievement',
            'you-are-doing-it-right',
            Uint8Array.from(counter)
          ),
        ],
      })
    )
    assert.equal(find(report, 'you-are-doing-it-right').status, 'eligible')
  })

  it('lets a cleared game win over the time limit', () => {
    const report = buildAchievementsReport(
      input({ raw: raw({ ticks_played: 41 * HOUR, finished_but_continuing: true }) })
    )
    assert.equal(find(report, 'express-delivery').reason, 'Game has already been cleared')
  })

  it("can't verify Lazy bastard before a rocket launch", () => {
    const lazy = find(buildAchievementsReport(input()), 'lazy-bastard')
    assert.equal(lazy.status, 'unverifiable')
    assert.equal(lazy.reason, "This save's tracker isn't readable")
  })

  it('treats Golem as eligible', () => {
    assert.equal(find(buildAchievementsReport(input()), 'golem').status, 'eligible')
  })

  it('shows account-wide counter progress from the dat', () => {
    const mass = find(buildAchievementsReport(input()), 'mass-production-3')
    assert.equal(mass.status, 'in_progress')
    assert.deepEqual(mass.progress, { current: 6_177_830, target: 20_000_000, unit: 'count' })
    assert.equal(mass.note, 'Counts across all games')
  })

  it('shows no progress for one-game counters', () => {
    assert.equal(
      find(buildAchievementsReport(input()), 'you-are-doing-it-right').status,
      'eligible'
    )
  })

  it('counts missing dat records as zero and uses minimum_distance as a target', () => {
    const train = find(buildAchievementsReport(input()), 'trans-factorio-express')
    assert.deepEqual(train.progress, { current: 0, target: 1000, unit: 'count' })
  })

  it('shows Tech maniac progress from researched technologies', () => {
    const maniac = find(buildAchievementsReport(input()), 'tech-maniac')
    assert.deepEqual(maniac.progress, { current: 50, target: 200, unit: 'count' })
  })

  it('falls back to dat counters and record-only entries without Steam', () => {
    const report = buildAchievementsReport(
      input({
        steam: null,
        dat: [
          record('produce-achievement', 'mass-production-3', double(20_000_000)),
          record('complete-objective-achievement', 'express-delivery'),
          record('dont-craft-manually-achievement', 'lazy-bastard', Uint8Array.from([0, 0, 0, 0])),
        ],
      })
    )
    assert.equal(find(report, 'mass-production-3').status, 'unlocked')
    assert.equal(find(report, 'mass-production-3').unlocked_at, undefined)
    assert.equal(find(report, 'express-delivery').status, 'unlocked')
    assert.equal(find(report, 'lazy-bastard').status, 'unverifiable')
  })

  it('uses the dat for achievements missing from Steam, like modded ones', () => {
    const report = buildAchievementsReport(
      input({ dat: [record('complete-objective-achievement', 'express-delivery')] })
    )
    assert.equal(find(report, 'express-delivery').status, 'unlocked')
  })

  it('treats a counter with a target of 1 as eligible without progress', () => {
    const report = buildAchievementsReport(
      input({
        raw: raw({ prototypes: [{ ...MASS_3, amount: 1 }] }),
        dat: [record('produce-achievement', 'mass-production-3', double(0))],
      })
    )
    const mass = find(report, 'mass-production-3')
    assert.equal(mass.status, 'eligible')
    assert.equal(mass.progress, undefined)
  })

  it('keeps an unlock without a timestamp', () => {
    const report = buildAchievementsReport(
      input({ steam: new Map([['mass-production-3', { unlocked: true, unlocked_at: null }]]) })
    )
    const mass = find(report, 'mass-production-3')
    assert.equal(mass.status, 'unlocked')
    assert.equal(mass.unlocked_at, undefined)
  })

  it('unlocks a counter without a target at one from the dat', () => {
    const { amount: _amount, ...untargeted } = MASS_3
    const status = (counter: number) =>
      find(
        buildAchievementsReport(
          input({
            steam: null,
            raw: raw({ prototypes: [untargeted] }),
            dat: [record('produce-achievement', 'mass-production-3', double(counter))],
          })
        ),
        'mass-production-3'
      ).status
    assert.equal(status(0), 'eligible')
    assert.equal(status(1), 'unlocked')
  })

  it('shows no counter progress without the dat', () => {
    const mass = find(buildAchievementsReport(input({ dat: null })), 'mass-production-3')
    assert.equal(mass.status, 'eligible')
  })

  it('sorts by prototype order and falls back to the internal name for titles', () => {
    const report = buildAchievementsReport(input())
    assert.equal(report.achievements[0]?.name, 'express-delivery')
    assert.equal(find(report, 'golem').title, 'golem')
    assert.equal(report.total, 10)
  })
})

describe('formatPlayTime', () => {
  it('formats minutes, whole hours, and hours with minutes', () => {
    assert.equal(formatPlayTime(0), '0m')
    assert.equal(formatPlayTime(59 * 60), '<1m')
    assert.equal(formatPlayTime(12 * 3600), '12m')
    assert.equal(formatPlayTime(40 * HOUR), '40h')
    assert.equal(formatPlayTime(8_388_673), '38h 50m')
  })
})

describe('filterAchievements', () => {
  it('filters by status and by name or title', () => {
    const report = buildAchievementsReport(input())
    assert.deepEqual(
      filterAchievements(report, 'unverifiable').achievements.map(
        (achievement) => achievement.name
      ),
      ['lazy-bastard']
    )
    assert.deepEqual(
      filterAchievements(report, undefined, 'EXPRESS').achievements.map(
        (achievement) => achievement.name
      ),
      ['express-delivery', 'trans-factorio-express']
    )
  })
})
