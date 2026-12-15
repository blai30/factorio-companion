import { scheduleStops, type RawStop } from './schedule.ts'
// Turns the trains probe's raw trains and stops into station rollups, flagged problems, and detail.
import {
  asArray,
  type ItemCount,
  type LuaList,
  type Station,
  type TrainDetail,
  type TrainProblem,
  type TrainsReport,
  type TrainStop,
  type TrainSummary,
} from './shared/types.ts'

/** `trains_limit` when a stop has no limit (uint32 max). */
export const NO_LIMIT = 4294967295

/** `LuaTrain.speed` is tiles (meters) per tick: 60 ticks/s times 3.6 km/h per m/s. */
const KMH_PER_TILE_PER_TICK = 216

const FLAGGED = {
  no_path: 'no path to its destination',
  destination_full: 'destination is full',
  no_schedule: 'no schedule',
} as const

const LISTED_STATES = new Set([
  'no_path',
  'destination_full',
  'no_schedule',
  'wait_signal',
  'manual_control',
])
const QUEUED_STATES = new Set(['wait_signal', 'destination_full'])

/** What `trains.lua` returns per train. Detail fields are only set for the train asked for. */
export type RawTrain = Omit<TrainSummary, 'speed_kmh'> & {
  speed: number
  group?: string
  locomotives?: number
  cargo_wagons?: number
  fluid_wagons?: number
  weight?: number
  stops?: LuaList<RawStop>
  interrupts?: LuaList<string>
  cargo?: LuaList<ItemCount>
  path?: { traveled: number; total: number }
}

/** What `trains.lua` returns per stop. `serving` is only set for the station asked for. */
export type RawTrainStop = Omit<TrainStop, 'limit'> & { limit: number; serving?: LuaList<number> }

export type RawTrainsReport = {
  trains: LuaList<RawTrain>
  stops: LuaList<RawTrainStop>
  station?: string
  train?: number
  note?: string
}

const stationKey = (surface: string, name: string) => `${surface}\n${name}`

function summaryOf(train: RawTrain): TrainSummary {
  const {
    speed,
    group,
    locomotives,
    cargo_wagons,
    fluid_wagons,
    weight,
    stops,
    interrupts,
    cargo,
    path,
    ...summary
  } = train
  return { ...summary, speed_kmh: Math.round(Math.abs(speed) * KMH_PER_TILE_PER_TICK) }
}

/** Stops grouped by name and surface, with limits, assigned, heading, and queued trains. */
export function stationRollups(trains: RawTrain[], stops: RawTrainStop[]): Station[] {
  const stations = new Map<string, Station>()
  for (const stop of stops) {
    const key = stationKey(stop.surface, stop.name)
    const station = stations.get(key) ?? {
      name: stop.name,
      surface: stop.surface,
      stops: 0,
      limit: 0,
      assigned: 0,
      heading: 0,
      queued: 0,
      full: false,
    }
    station.stops++
    station.assigned += stop.count
    station.limit =
      station.limit === null || stop.limit === NO_LIMIT ? null : station.limit + stop.limit
    stations.set(key, station)
  }
  for (const train of trains) {
    const station = train.destination
      ? stations.get(stationKey(train.surface, train.destination))
      : undefined
    if (!station) continue
    station.heading++
    if (QUEUED_STATES.has(train.state)) station.queued++
  }
  for (const station of stations.values())
    station.full = station.limit !== null && station.assigned >= station.limit
  return [...stations.values()].sort(
    (left, right) =>
      left.name.localeCompare(right.name) || left.surface.localeCompare(right.surface)
  )
}

/** Flagged trains in priority order, then full stations with trains queued. */
export function trainProblems(trains: RawTrain[], stations: Station[]): TrainProblem[] {
  const problems: TrainProblem[] = []
  for (const kind of ['no_path', 'destination_full', 'no_schedule'] as const) {
    for (const train of trains.filter((candidate) => candidate.state === kind)) {
      const where = train.destination ? ` (${train.destination})` : ''
      problems.push({
        kind,
        message: `Train ${train.id}: ${FLAGGED[kind]}${where}`,
        train: train.id,
      })
    }
  }
  for (const station of stations) {
    if (station.full && station.queued > 0) {
      problems.push({
        kind: 'station_full',
        message: `${station.name} on ${station.surface} is full with ${station.queued} queued`,
        station: station.name,
      })
    }
  }
  return problems
}

function trainDetail(train: RawTrain): TrainDetail {
  return {
    ...summaryOf(train),
    ...(train.group ? { group: train.group } : {}),
    locomotives: train.locomotives ?? 0,
    cargo_wagons: train.cargo_wagons ?? 0,
    fluid_wagons: train.fluid_wagons ?? 0,
    weight: train.weight ?? 0,
    stops: scheduleStops(train.stops ?? {}),
    interrupts: asArray(train.interrupts),
    cargo: asArray(train.cargo),
    ...(train.path ? { path: train.path } : {}),
  }
}

export function buildTrainsReport(raw: RawTrainsReport): TrainsReport {
  const trains = asArray(raw.trains)
  const stops = asArray(raw.stops)
  const stations = stationRollups(trains, stops)
  const stateCounts: Record<string, number> = {}
  for (const train of trains) stateCounts[train.state] = (stateCounts[train.state] ?? 0) + 1
  const report: TrainsReport = {
    state_counts: stateCounts,
    problem_trains: trains.filter((train) => LISTED_STATES.has(train.state)).map(summaryOf),
    stations,
    problems: trainProblems(trains, stations),
  }
  if (raw.station) {
    const matching = stops.filter((stop) => stop.name === raw.station)
    report.station_detail = {
      name: raw.station,
      stops: matching.map(({ serving, limit, ...stop }) => ({
        ...stop,
        limit: limit === NO_LIMIT ? null : limit,
      })),
      heading: trains.filter((train) => train.destination === raw.station).map(summaryOf),
      serving: [...new Set(matching.flatMap((stop) => asArray(stop.serving)))].sort(
        (left, right) => left - right
      ),
    }
  }
  const selected =
    raw.train === undefined ? undefined : trains.find((train) => train.id === raw.train)
  if (selected) report.train_detail = trainDetail(selected)
  if (raw.note) report.note = raw.note
  return report
}
