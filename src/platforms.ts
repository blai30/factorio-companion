import { scheduleStops, TICKS_PER_SECOND, type RawStop } from './schedule.ts'
// Turns the space platforms probe's raw numbers into a report with flagged problems.
import {
  asArray,
  type HubRequest,
  type ItemCount,
  type LuaList,
  type PlatformDetail,
  type PlatformFlow,
  type PlatformProblem,
  type PlatformsReport,
  type SpacePlatform,
} from './shared/types.ts'

/** What `platforms.lua` returns per platform. */
export type RawPlatform = Omit<SpacePlatform, 'speed_kms' | 'problems' | 'detail' | 'note'> & {
  speed: number
  has_hub: boolean
  stops: LuaList<RawStop>
  interrupts: LuaList<string>
  hub_requests: LuaList<HubRequest>
  thrusters: PlatformDetail['thrusters']
  flows: LuaList<PlatformFlow>
  turrets: {
    total: number
    ammo_turrets: number
    by_name: Record<string, number>
    ammo: LuaList<ItemCount>
    empty: number
    empty_positions: LuaList<string>
  }
  hub_inventory: { slots: number; free_slots: number; top_items: LuaList<ItemCount> }
}

export type RawPlatformsReport = { platforms: LuaList<RawPlatform>; detail: boolean; note?: string }

/** Problems in order of importance. */
export function platformProblems(platform: RawPlatform): PlatformProblem[] {
  const problems: PlatformProblem[] = []
  if (platform.state === 'no_path')
    problems.push({ kind: 'no_path', message: 'No path to the next stop' })
  if (platform.state === 'no_schedule')
    problems.push({ kind: 'no_schedule', message: 'No schedule' })
  if (platform.waiting_on_delivery)
    problems.push({
      kind: 'waiting_on_delivery',
      message: 'Waiting on a rocket delivery from the planet',
    })
  const noFuel = platform.thrusters.statuses.no_fuel ?? 0
  if (noFuel > 0) {
    problems.push({
      kind: 'thrusters_no_fuel',
      message: `${noFuel} of ${platform.thrusters.total} thrusters out of fuel`,
    })
  }
  if (platform.turrets.empty > 0) {
    problems.push({
      kind: 'turrets_no_ammo',
      message: `${platform.turrets.empty} of ${platform.turrets.ammo_turrets} turrets have no ammo`,
    })
  }
  if (
    platform.has_hub &&
    platform.hub_inventory.slots > 0 &&
    platform.hub_inventory.free_slots === 0
  ) {
    problems.push({ kind: 'hub_full', message: 'Hub inventory is full' })
  }
  return problems
}

export function buildPlatformsReport(raw: RawPlatformsReport): PlatformsReport {
  const platforms = asArray(raw.platforms).map((platform): SpacePlatform => {
    const {
      speed,
      has_hub,
      stops,
      interrupts,
      hub_requests,
      thrusters,
      flows,
      turrets,
      hub_inventory,
      ...base
    } = platform
    const summary: SpacePlatform = {
      ...base,
      // LuaSpacePlatform.speed is km per tick. The game shows km/s.
      speed_kms: Math.round(speed * TICKS_PER_SECOND * 10) / 10,
      problems: platformProblems(platform),
    }
    if (!has_hub) return { ...summary, note: 'No hub yet (starter pack not applied).' }
    if (!raw.detail) return summary
    return {
      ...summary,
      detail: {
        stops: scheduleStops(stops),
        interrupts: asArray(interrupts),
        hub_requests: asArray(hub_requests),
        thrusters,
        flows: asArray(flows),
        turrets: {
          ...turrets,
          ammo: asArray(turrets.ammo),
          empty_positions: asArray(turrets.empty_positions),
        },
        hub_inventory: { ...hub_inventory, top_items: asArray(hub_inventory.top_items) },
      },
    }
  })
  return { platforms, ...(raw.note ? { note: raw.note } : {}) }
}
