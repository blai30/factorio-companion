// Schedules shared by space platforms and trains: wait conditions as text.
import { asArray, type LuaList, type ScheduleStop, type WaitCondition } from './shared/types.ts'

export const TICKS_PER_SECOND = 60

/** A schedule stop as the probes return it. */
export type RawStop = {
  station: string
  current: boolean
  temporary: boolean
  conditions: LuaList<WaitCondition>
}

const seconds = (ticks = 0) => `${Math.round(ticks / TICKS_PER_SECOND)}s`

function conditionText(condition: WaitCondition): string {
  const compare = `${condition.signal ?? '?'} ${condition.comparator ?? '<'} ${condition.second_signal ?? condition.constant ?? 0}`
  switch (condition.type) {
    case 'time':
      return `time ${seconds(condition.ticks)}`
    case 'inactivity':
      return `inactivity ${seconds(condition.ticks)}`
    case 'full':
      return 'full cargo'
    case 'empty':
      return 'empty cargo'
    case 'item_count':
    case 'fluid_count':
      return compare
    case 'circuit':
      return `circuit ${compare}`
    default:
      return condition.type.replaceAll('_', ' ')
  }
}

/** Wait conditions as one line, eg. "inactivity 5s OR full cargo". */
export function waitText(conditions: WaitCondition[]): string {
  if (!conditions.length) return 'no wait conditions'
  return conditions
    .map(
      (condition, i) =>
        (i === 0 ? '' : `${(condition.compare_type ?? 'or').toUpperCase()} `) +
        conditionText(condition)
    )
    .join(' ')
}

export function scheduleStops(stops: LuaList<RawStop>): ScheduleStop[] {
  return asArray(stops).map(({ conditions, ...stop }) => ({
    ...stop,
    wait: waitText(asArray(conditions)),
  }))
}
