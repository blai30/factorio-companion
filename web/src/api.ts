import type {
  AchievementsReport,
  BeltReport,
  BottleneckReport,
  CircuitReport,
  DefenseReport,
  HistoryWindow,
  ItemHistory,
  LifetimeReport,
  LogisticsReport,
  MachineGroup,
  MapReport,
  Overview,
  PlatformsReport,
  PowerHistory,
  PowerReport,
  QualityReport,
  ResearchReport,
  SettingsReport,
  SolveResult,
  SourceInfo,
  TrainsReport,
} from '@shared/types.ts'
import { useCallback, useEffect, useState } from 'react'

export type Latest = {
  ratios?: { request: Record<string, unknown>; result: SolveResult; at: number }
  machines?: {
    request: Record<string, unknown>
    result: { groups: MachineGroup[] | Record<string, never> }
    at: number
  }
  circuits?: { request: Record<string, unknown>; result: CircuitReport; at: number }
  map?: { request: Record<string, unknown>; result: MapReport; at: number }
  logistics?: { request: Record<string, unknown>; result: LogisticsReport; at: number }
  platforms?: { request: Record<string, unknown>; result: PlatformsReport; at: number }
  trains?: { request: Record<string, unknown>; result: TrainsReport; at: number }
  belts?: { request: Record<string, unknown>; result: BeltReport; at: number }
  power?: { request: Record<string, unknown>; result: PowerReport; at: number }
  research?: { request: Record<string, unknown>; result: ResearchReport; at: number }
  bottleneck?: { request: Record<string, unknown>; result: BottleneckReport; at: number }
  quality?: { request: Record<string, unknown>; result: QualityReport; at: number }
  defense?: { request: Record<string, unknown>; result: DefenseReport; at: number }
  lifetime?: { request: Record<string, unknown>; result: LifetimeReport; at: number }
  achievements?: { request: Record<string, unknown>; result: AchievementsReport; at: number }
}

export type Options = {
  items: string[]
  machines: string[]
  modules: string[]
  qualities: string[]
  planets: string[]
  surfaces: string[]
  tags:
    | { text: string; surface: string; position: { x: number; y: number } }[]
    | Record<string, never>
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(
    `/api/${path}`,
    body === undefined
      ? undefined
      : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }
  )
  const data = await res.json()
  if (!res.ok) throw new Error(data.error ?? res.statusText)
  return data as T
}

/** The agent's most recent results and the loaded save, kept current by the server's event stream. `reloads` counts finished reloads. */
export function useServerEvents() {
  const [latest, setLatest] = useState<Latest>({})
  const [source, setSource] = useState<SourceInfo | null>(null)
  const [reloads, setReloads] = useState(0)
  useEffect(() => {
    let previous: SourceInfo['state'] | null = null
    const refreshLatest = () => {
      api<Latest>('latest')
        .then(setLatest)
        .catch(() => undefined)
    }
    refreshLatest()
    const events = new EventSource('/api/events')
    events.addEventListener('message', refreshLatest)
    // The server sends the current source state first, so a page opened on a ready save doesn't count a reload.
    events.addEventListener('source', (event) => {
      const next = JSON.parse(event.data) as SourceInfo
      if (previous === 'loading' && next.state === 'ready') setReloads((count) => count + 1)
      previous = next.state
      setSource(next)
    })
    return () => events.close()
  }, [])
  return { latest, source, reloads }
}

export function useOptions(reloads: number): Options | null {
  return useFetch<Options>('options', undefined, reloads).data
}

export function useSettings() {
  return useFetch<SettingsReport>('settings', undefined, 0)
}

/** Loads the overview; `refresh` reloads it (eg. after a new save). */
export function useOverview() {
  const [version, setVersion] = useState(0)
  const { data, error, loading } = useFetch<Overview>('overview', undefined, version)
  const refresh = useCallback(() => setVersion((count) => count + 1), [])
  return { overview: data, error, loading, refresh }
}

type FetchResult<T> = { request: string | null; data: T | null; error: string | null }

/**
 * Fetches `path` with `body` (GET without one) whenever the body or `reloads` changes. The previous result stays
 * until the new one arrives.
 */
function useFetch<T>(path: string, body: unknown, reloads: number) {
  const key = body === undefined ? '' : JSON.stringify(body)
  const request = `${reloads} ${path} ${key}`
  const [response, setResponse] = useState<FetchResult<T>>({
    request: null,
    data: null,
    error: null,
  })
  useEffect(() => {
    let current = true
    api<T>(path, key ? JSON.parse(key) : undefined)
      .then((data) => current && setResponse({ request, data, error: null }))
      .catch(
        (err: Error) =>
          current && setResponse((previous) => ({ ...previous, request, error: err.message }))
      )
    return () => {
      current = false
    }
  }, [path, key, request])
  // Still loading while the last response answers an older request.
  const loading = response.request !== request
  return { data: response.data, error: loading ? null : response.error, loading }
}

export function useItemHistory(window: HistoryWindow, names: string[] | null, reloads: number) {
  // 100 points (3 samples each) keeps several overlapping lines readable.
  return useFetch<ItemHistory>(
    'history/items',
    { window, points: 100, ...(names?.length ? { names } : {}) },
    reloads
  )
}

export function usePowerHistory(window: HistoryWindow, surface: string | null, reloads: number) {
  return useFetch<PowerHistory>(
    'history/power',
    { window, ...(surface ? { surface } : {}) },
    reloads
  )
}

export function fmt(value: number, digits = 1) {
  const abs = Math.abs(value)
  if (abs >= 1e6) return `${(value / 1e6).toFixed(digits)}M`
  if (abs >= 1e3) return `${(value / 1e3).toFixed(digits)}k`
  return value.toFixed(value % 1 === 0 ? 0 : digits)
}

export function fmtWatts(watts: number) {
  const units = ['W', 'kW', 'MW', 'GW', 'TW']
  let value = watts
  let unit = 0
  while (Math.abs(value) >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit += 1
  }
  return `${value.toFixed(value >= 100 || value === 0 ? 0 : 1)} ${units[unit]}`
}

// In-game display names by prototype name, filled once at startup by loadNames().
let names: Record<string, string> = {}

/** Loads the in-game names. The dashboard still works without them, showing readable ids instead. */
export async function loadNames() {
  names = await api<Record<string, string>>('names').catch(() => ({}))
}

/** In-game name of an item, entity, planet, etc. ("vulcanus" -> "Vulcanus"), or the id with spaces for anything else. */
export const pretty = (name: string) => names[name] ?? name.replaceAll('-', ' ')

/** Swaps known internal names in a message for in-game names, eg. "iron-plate" to "Iron plate" or "water" to "Water". */
export const prettyNames = (text: string) =>
  text.replace(/(?<![A-Za-z0-9-])[a-z0-9-]{3,}(?![A-Za-z0-9-])/g, (word) => {
    const name = Object.hasOwn(names, word) ? names[word]! : undefined
    // A single word that only differs by case is ordinary prose ("lab"), so leave it lowercase.
    if (name === undefined || (!word.includes('-') && name.toLowerCase() === word)) return word
    return name
  })

/** Technology name as shown in-game. Upgrade levels share one name, so "mining-productivity-3" -> "Mining productivity 3". */
export const technologyName = (name: string, level?: number) => {
  const base = name.replace(/-\d+$/, '')
  return name in names || !(base in names)
    ? pretty(name)
    : `${pretty(base)} ${level ?? name.slice(base.length + 1)}`
}

/** Icon and signal name with the quality suffix, eg. "iron-plate@rare". */
export const withQuality = (name: string, quality?: string) =>
  quality && quality !== 'normal' ? `${name}@${quality}` : name
