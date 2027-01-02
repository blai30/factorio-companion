import type { SourceInfo } from '@shared/types.ts'
import { clsx } from 'clsx/lite'
import {
  Bot,
  Cable,
  ChartLine,
  ChevronsRight,
  Crosshair,
  Factory,
  FlaskConical,
  Gauge,
  Gem,
  History,
  LayoutDashboard,
  LoaderCircle,
  Map as MapIcon,
  RefreshCw,
  Rocket,
  Settings,
  Shield,
  TrainFront,
  Trophy,
  Workflow,
  Zap,
} from 'lucide-react'
import { useEffect, useEffectEvent, useState } from 'react'

import { api, type Latest, useOptions, useServerEvents } from '@/api.ts'
import { AchievementsView } from '@/views/AchievementsView.tsx'
import { BeltsView } from '@/views/BeltsView.tsx'
import { BottleneckView } from '@/views/BottleneckView.tsx'
import { CircuitsView } from '@/views/CircuitsView.tsx'
import { DefenseView } from '@/views/DefenseView.tsx'
import { LifetimeView } from '@/views/LifetimeView.tsx'
import { LogisticsView } from '@/views/LogisticsView.tsx'
import { MachinesView } from '@/views/MachinesView.tsx'
import { MapView } from '@/views/MapView.tsx'
import { OverviewView } from '@/views/OverviewView.tsx'
import { PlatformsView } from '@/views/PlatformsView.tsx'
import { PowerView } from '@/views/PowerView.tsx'
import { QualityView } from '@/views/QualityView.tsx'
import { RatiosView } from '@/views/RatiosView.tsx'
import { ResearchView } from '@/views/ResearchView.tsx'
import { SettingsView } from '@/views/SettingsView.tsx'
import { StatisticsView } from '@/views/StatisticsView.tsx'
import { TrainsView } from '@/views/TrainsView.tsx'

const ROUTES = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'statistics', label: 'Statistics', icon: ChartLine },
  { id: 'lifetime', label: 'Lifetime stats', icon: History },
  { id: 'power', label: 'Power', icon: Zap },
  { id: 'research', label: 'Research', icon: FlaskConical },
  { id: 'bottleneck', label: 'Bottleneck', icon: Crosshair },
  { id: 'quality', label: 'Quality', icon: Gem },
  { id: 'defense', label: 'Defense', icon: Shield },
  { id: 'achievements', label: 'Achievements', icon: Trophy },
  { id: 'ratios', label: 'Production chain', icon: Workflow },
  { id: 'machines', label: 'Machines', icon: Factory },
  { id: 'logistics', label: 'Logistics', icon: Bot },
  { id: 'platforms', label: 'Space platforms', icon: Rocket },
  { id: 'trains', label: 'Trains', icon: TrainFront },
  { id: 'belts', label: 'Belts', icon: ChevronsRight },
  { id: 'map', label: 'Status map', icon: MapIcon },
  { id: 'circuits', label: 'Circuit networks', icon: Cable },
  { id: 'settings', label: 'Settings', icon: Settings },
] as const
type Route = (typeof ROUTES)[number]['id']

function readRoute(): Route {
  const hash = window.location.hash.replace(/^#\/?/, '')
  return (ROUTES.some((route) => route.id === hash) ? hash : 'overview') as Route
}

function useRoute(): Route {
  const [route, setRoute] = useState<Route>(readRoute)
  useEffect(() => {
    const onHash = () => setRoute(readRoute())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  return route
}

// Pages that show an agent result, keyed by route. The API path matches the key.
// Belts are left out: sampling advances the shared copy, so it only runs when someone asks.
const RERUN: Partial<Record<Route, keyof Latest>> = {
  lifetime: 'lifetime',
  ratios: 'ratios',
  machines: 'machines',
  power: 'power',
  research: 'research',
  bottleneck: 'bottleneck',
  quality: 'quality',
  defense: 'defense',
  achievements: 'achievements',
  logistics: 'logistics',
  platforms: 'platforms',
  trains: 'trains',
  map: 'map',
  circuits: 'circuits',
}

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return now
}

function timeAgo(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours} h ago`
  return `${Math.floor(hours / 24)} days ago`
}

function LoadLatest({ newer, now }: { newer: SourceInfo['newer_save']; now: number }) {
  const [busy, setBusy] = useState(false)
  const load = async () => {
    setBusy(true)
    // Failures already show up in the source state.
    await api('load', {}).catch(() => undefined)
    setBusy(false)
  }
  return (
    <div className="mt-2">
      {newer && (
        <div className="text-amber-400">Newer save available ({timeAgo(now - newer.saved_at)})</div>
      )}
      <button
        type="button"
        onClick={load}
        disabled={busy}
        title="Replaces the copy agents are working on, including any changes they made to it."
        className={clsx(
          'mt-1 inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-3 py-1 font-semibold transition hover:transition-none disabled:cursor-default disabled:opacity-50',
          newer
            ? 'bg-amber-500 text-neutral-950 hover:bg-amber-400'
            : 'bg-neutral-800 text-neutral-200 hover:bg-neutral-700'
        )}
      >
        <RefreshCw className="size-3.5" /> Load latest
      </button>
    </div>
  )
}

function SourceStatus({ source }: { source: SourceInfo | null }) {
  const now = useNow(30_000)
  if (!source) return <div>Connecting...</div>
  if (source.state === 'error') return <div className="text-red-400">{source.error}</div>
  return (
    <>
      {source.save && (
        <div>
          Save: <strong className="text-neutral-200">{source.save}</strong>
        </div>
      )}
      {source.state === 'loading' ? (
        <div className="flex items-center gap-1.5 text-amber-400">
          <LoaderCircle className="size-3.5 animate-spin" /> Loading the save...
        </div>
      ) : (
        <>
          {source.saved_at !== undefined && <div>Saved {timeAgo(now - source.saved_at)}</div>}
          {!source.reload_on_save && <LoadLatest newer={source.newer_save} now={now} />}
        </>
      )}
    </>
  )
}

export function App() {
  const route = useRoute()
  const { latest, source, reloads } = useServerEvents()
  const options = useOptions(reloads)

  // After a reload, re-run the open page's last query against the new save.
  const rerun = useEffectEvent(() => {
    const key = RERUN[route]
    const previous = key ? latest[key] : undefined
    if (key && previous) api(key, previous.request).catch(() => undefined)
  })
  useEffect(() => {
    if (reloads > 0) rerun()
  }, [reloads])

  return (
    <div className="flex min-h-screen flex-col bg-neutral-900 font-sans text-sm text-neutral-100 md:flex-row">
      <nav className="flex shrink-0 flex-col gap-1 border-b border-neutral-800 bg-neutral-950 p-4 md:sticky md:top-0 md:h-screen md:w-60 md:overflow-y-auto md:border-r md:border-b-0 md:scheme-dark">
        <h1 className="font-display mb-5 flex items-center gap-2 text-xl font-bold text-amber-500">
          <Gauge className="size-5" /> Factorio Companion
        </h1>
        {ROUTES.map(({ id, label, icon: Icon }) => (
          <a
            key={id}
            href={`#/${id}`}
            className={clsx(
              'flex items-center gap-3 rounded-sm border-l-2 px-3 py-2 transition hover:transition-none',
              route === id
                ? 'border-amber-500 bg-neutral-800 text-amber-400'
                : 'border-transparent text-neutral-300 hover:bg-neutral-900 hover:text-neutral-100'
            )}
          >
            <Icon className="size-4" /> {label}
          </a>
        ))}
        <div className="mt-auto hidden pt-6 text-sm leading-relaxed text-neutral-400 md:block">
          <SourceStatus source={source} />
          <div className="mt-2">
            {source?.reload_on_save !== false && 'Reloads when you save. '}
            Updates when an agent runs a tool.
          </div>
        </div>
      </nav>
      <main className="min-w-0 flex-1 p-6">
        {route === 'overview' && <OverviewView key={reloads} />}
        {route === 'statistics' && <StatisticsView options={options} reloads={reloads} />}
        {route === 'lifetime' && <LifetimeView latest={latest.lifetime} options={options} />}
        {route === 'power' && (
          <PowerView latest={latest.power} options={options} reloads={reloads} />
        )}
        {route === 'research' && <ResearchView latest={latest.research} />}
        {route === 'bottleneck' && <BottleneckView latest={latest.bottleneck} options={options} />}
        {route === 'quality' && <QualityView latest={latest.quality} options={options} />}
        {route === 'defense' && <DefenseView latest={latest.defense} options={options} />}
        {route === 'achievements' && <AchievementsView latest={latest.achievements} />}
        {route === 'ratios' && <RatiosView latest={latest.ratios} options={options} />}
        {route === 'machines' && <MachinesView latest={latest.machines} options={options} />}
        {route === 'logistics' && <LogisticsView latest={latest.logistics} options={options} />}
        {route === 'platforms' && <PlatformsView latest={latest.platforms} />}
        {route === 'trains' && <TrainsView latest={latest.trains} options={options} />}
        {route === 'belts' && <BeltsView latest={latest.belts} options={options} />}
        {route === 'map' && <MapView latest={latest.map} options={options} />}
        {route === 'settings' && <SettingsView />}
        {route === 'circuits' && <CircuitsView latest={latest.circuits} options={options} />}
      </main>
    </div>
  )
}
