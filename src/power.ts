// Turns the power probe's raw networks into a report with load and brownout warnings.
import { TICKS_PER_SECOND } from './schedule.ts'
import {
  asArray,
  formatDuration,
  type LuaList,
  type PowerEntry,
  type PowerNetwork,
  type PowerReport,
  type PowerWarning,
} from './shared/types.ts'

export const NEAR_CAPACITY = 0.9
export const LOW_CHARGE = 0.25
// Lightning gaps under this share of demand are noise.
export const LIGHTNING_TOLERANCE = 0.05
// A lightning gap only matters when storage runs out within this long.
export const LIGHTNING_HORIZON_SECONDS = 3600

// Steps through the night. Ramp edges at hundredths of a day land on step boundaries.
const NIGHT_STEPS = 1000

const NOTE =
  'Consumption and production are averages over the chosen window. Consumption leaves out accumulator charging. Generators throttle to demand, so production tracks consumption. Capacity is the peak output of every generator on the network (solar at full daylight, or at the current location for space platforms). Networks joined by a closed power switch share statistics and are shown as one. Lightning is averaged over the last hour. Night estimates and runtimes assume consumption stays at the current average.'

/** Fractions of a day (0 is noon) from the surface. Missing where night never comes. */
export type Daylight = {
  ticks_per_day: number
  dusk: number
  evening: number
  morning: number
  dawn: number
}

/** What `power.lua` returns per network. */
export type RawPowerNetwork = Omit<
  PowerNetwork,
  'load' | 'warnings' | 'top_producers' | 'top_consumers' | 'lightning' | 'runtime_seconds'
> & {
  top_producers: LuaList<PowerEntry>
  top_consumers: LuaList<PowerEntry>
  accumulator_output_watts: number
  lightning_attractors: number
  lightning_hour_watts: number
  /** Consumption over the last hour, without accumulator charging. */
  demand_hour_watts: number
  daylight?: Daylight | undefined
}

export type RawPowerReport = {
  networks: LuaList<RawPowerNetwork>
  /** Buffer of one normal-quality accumulator. */
  accumulator_unit_joules?: number | undefined
}

const percent = (fraction: number) => `${Math.round(fraction * 100)}%`
const floorPercent = (fraction: number) => `${Math.floor(fraction * 100)}%`

/** "833 MJ", "43.0 MW". Rounds before picking the unit, so 999.6 reads "1.0 kW". */
function withPrefix(value: number, unit: string) {
  const prefixes = ['', 'k', 'M', 'G', 'T']
  const digitsFor = (scaled: number) => (Math.abs(scaled) >= 99.95 || scaled === 0 ? 0 : 1)
  let scaled = value
  let prefix = 0
  while (
    Math.abs(Number(scaled.toFixed(digitsFor(scaled)))) >= 1000 &&
    prefix < prefixes.length - 1
  ) {
    scaled /= 1000
    prefix += 1
  }
  return `${scaled.toFixed(digitsFor(scaled))} ${prefixes[prefix]}${unit}`
}

/** Solar output from 0 to 1 at a time of day. */
function sunlight(time: number, daylight: Daylight) {
  const { dusk, evening, morning, dawn } = daylight
  if (time <= dusk || time >= dawn) return 1
  if (time < evening) return 1 - (time - dusk) / (evening - dusk)
  if (time <= morning) return 0
  return (time - morning) / (dawn - morning)
}

/** Energy the network is short between dusk and dawn, after its other generators and what solar is left. */
export function nightDeficitJoules(
  network: Pick<RawPowerNetwork, 'consumption_watts' | 'capacity_watts' | 'solar_capacity_watts'>,
  daylight: Daylight
) {
  const otherWatts = network.capacity_watts - network.solar_capacity_watts
  const span = daylight.dawn - daylight.dusk
  const stepSeconds = ((span / NIGHT_STEPS) * daylight.ticks_per_day) / TICKS_PER_SECOND
  let joules = 0
  for (let i = 0; i < NIGHT_STEPS; i++) {
    const time = daylight.dusk + ((i + 0.5) / NIGHT_STEPS) * span
    const solarWatts = network.solar_capacity_watts * sunlight(time, daylight)
    joules += Math.max(0, network.consumption_watts - otherWatts - solarWatts) * stepSeconds
  }
  return joules
}

// Lightning networks run on storms and storage, so generator capacity doesn't measure their supply.
function loadOf(network: RawPowerNetwork) {
  if (network.capacity_watts <= 0 || network.lightning_attractors > 0) return null
  return Math.round((network.consumption_watts / network.capacity_watts) * 1000) / 1000
}

function runtimeOf(network: RawPowerNetwork) {
  if (network.accumulator_charge === undefined) return undefined
  // Solar only drops out where night comes.
  const unsteadyWatts = network.daylight ? network.solar_capacity_watts : 0
  const gap = network.consumption_watts - (network.capacity_watts - unsteadyWatts)
  if (gap <= 0) return undefined
  return Math.round((network.accumulator_charge * network.accumulator_buffer_joules) / gap)
}

/** Warnings in order of importance. */
export function powerWarnings(
  network: RawPowerNetwork,
  accumulatorUnitJoules?: number
): PowerWarning[] {
  const warnings: PowerWarning[] = []
  const load = loadOf(network)
  if (network.satisfaction !== undefined && network.satisfaction < 1) {
    warnings.push({
      kind: 'overloaded',
      message: `Demand exceeds supply (${floorPercent(network.satisfaction)} satisfied)`,
    })
  } else if (load !== null && load >= NEAR_CAPACITY) {
    warnings.push({ kind: 'near_capacity', message: `Using ${percent(load)} of capacity` })
  }
  if (network.lightning_attractors > 0) {
    // Lightning only delivers what the network takes once accumulators are full.
    const deficit =
      network.demand_hour_watts - (network.lightning_hour_watts + network.capacity_watts)
    const stored = (network.accumulator_charge ?? 0) * network.accumulator_buffer_joules
    if (
      deficit > LIGHTNING_TOLERANCE * network.demand_hour_watts &&
      stored / deficit < LIGHTNING_HORIZON_SECONDS
    ) {
      const empties =
        stored > 0 ? `storage empty in ${formatDuration(stored / deficit)}` : 'storage empty'
      warnings.push({
        kind: 'lightning_deficit',
        message: `Lightning averaged ${withPrefix(network.lightning_hour_watts, 'W')} over the last hour, ${withPrefix(deficit, 'W')} short of demand (${empties})`,
      })
    }
  }
  if (network.daylight && network.solar_capacity_watts > 0 && network.lightning_attractors === 0) {
    const needed = nightDeficitJoules(network, network.daylight)
    const missing = needed - network.accumulator_buffer_joules
    if (missing > 0) {
      const more = accumulatorUnitJoules ? Math.ceil(missing / accumulatorUnitJoules) : 0
      const advice =
        more > 0 ? ` (about ${more} more ${more === 1 ? 'accumulator' : 'accumulators'})` : ''
      warnings.push({
        kind: 'night_shortfall',
        message: `Needs ~${withPrefix(needed, 'J')} to get through the night, has ${withPrefix(network.accumulator_buffer_joules, 'J')}${advice}`,
      })
    }
  }
  if (
    network.accumulator_charge !== undefined &&
    network.accumulator_charge < LOW_CHARGE &&
    network.accumulator_output_watts > 0
  ) {
    warnings.push({
      kind: 'draining',
      message: `Accumulators at ${percent(network.accumulator_charge)} and discharging`,
    })
  }
  return warnings
}

export function buildPowerReport(raw: RawPowerReport): PowerReport {
  const networks = asArray(raw.networks)
    .map((network): PowerNetwork => {
      const {
        daylight,
        accumulator_output_watts,
        lightning_attractors,
        lightning_hour_watts,
        demand_hour_watts,
        top_producers,
        top_consumers,
        ...base
      } = network
      const runtime = runtimeOf(network)
      return {
        ...base,
        top_producers: asArray(top_producers),
        top_consumers: asArray(top_consumers),
        load: loadOf(network),
        ...(lightning_attractors > 0
          ? { lightning: { attractors: lightning_attractors, average_watts: lightning_hour_watts } }
          : {}),
        ...(runtime !== undefined ? { runtime_seconds: runtime } : {}),
        warnings: powerWarnings(network, raw.accumulator_unit_joules),
      }
    })
    .sort((left, right) => right.consumption_watts - left.consumption_watts)
  return { networks, note: NOTE }
}
