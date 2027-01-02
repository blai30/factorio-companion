import {
  asArray,
  formatDuration,
  type Overview,
  type PowerNetwork,
  type ProductionRow,
  type ResearchReport,
  type SurfaceSummary,
} from '@shared/types.ts'
import {
  Clock,
  FlaskConical,
  Globe,
  Package,
  Puzzle,
  RefreshCw,
  TrendingDown,
  TriangleAlert,
  Zap,
} from 'lucide-react'
import { useMemo } from 'react'

import { fmt, fmtWatts, pretty, technologyName, useOverview } from '@/api.ts'
import {
  Button,
  Chip,
  columnHelper,
  DataTable,
  Empty,
  ErrorText,
  Icon,
  loadFill,
  Meter,
  Named,
  PageHeader,
  Panel,
  Slot,
  Stat,
  SurfaceName,
  Table,
  Td,
  Th,
} from '@/components.tsx'
import { limitLabel } from '@/views/ResearchView.tsx'
import { ItemTrendPanel, PowerTrendPanel } from '@/views/StatisticsView.tsx'

// Factorio caps recipe productivity at +300%.
const MAX_PRODUCTIVITY = 3

type ProductivityRow = { recipe: string; bonus: number }

const productivityHelper = columnHelper<ProductivityRow>()
const productivityColumns = productivityHelper.columns([
  productivityHelper.accessor((row) => pretty(row.recipe), {
    id: 'recipe',
    header: 'Recipe',
    cell: (info) => <Named name={info.row.original.recipe} />,
  }),
  productivityHelper.accessor('bonus', {
    header: 'Bonus',
    meta: { numeric: true },
    cell: (info) => (
      <span
        className="flex items-center justify-end gap-3"
        title={`${Math.round((info.getValue() / MAX_PRODUCTIVITY) * 100)}% of the +300% cap`}
      >
        <span className="w-24">
          <Meter value={info.getValue() / MAX_PRODUCTIVITY} className="fill-amber-500" />
        </span>
        <span className="w-12">+{Math.round(info.getValue() * 100)}%</span>
      </span>
    ),
  }),
])

function SurfaceRow({ surface }: { surface: SurfaceSummary }) {
  return (
    <tr>
      <Td>
        <span className="flex items-center gap-3">
          <Slot name={surface.planet ?? 'space-platform-hub'} />
          <span>
            <span className="block font-medium">
              <SurfaceName name={surface.name} platform={surface.platform} />
            </span>
            {surface.space_location && (
              <span className="text-xs text-neutral-400">
                Orbiting {pretty(surface.space_location)}
              </span>
            )}
          </span>
        </span>
      </Td>
      <Td numeric>{surface.crafting_machines.toLocaleString()}</Td>
      <Td numeric>{surface.mining_drills.toLocaleString()}</Td>
    </tr>
  )
}

/** The queue ETA, or what blocks it. Null when there is nothing to say. */
function queueSummary({ queue, queue_seconds, blocked }: ResearchReport) {
  if (!blocked) {
    return queue_seconds === null ? null : `${formatDuration(queue_seconds)} left for the queue`
  }
  const name = technologyName(blocked.name, blocked.level)
  const reason = blocked.pack ? `needs ${pretty(blocked.pack)}` : 'is blocked'
  if (queue_seconds === null) return `${name} ${reason}`
  const ahead = queue.length - blocked.count
  return `${formatDuration(queue_seconds)} for ${ahead} ${ahead === 1 ? 'tech' : 'techs'}, then ${name} ${reason}`
}

function Research({
  research,
  report,
}: {
  research: Overview['status']['research']
  report: ResearchReport
}) {
  const queue = asArray(research.queue).slice(1)
  if (!research.current) return <Empty>Nothing being researched.</Empty>
  const queueText = queueSummary(report)
  const limitText = limitLabel(report.limit)
  return (
    <>
      <div className="mb-4 flex items-center gap-4">
        <Icon name={research.current.name} technology className="size-16" />
        <div className="flex-1">
          <div className="text-base font-medium">
            {technologyName(research.current.name, research.current.level)}
          </div>
          <div className="mb-1.5 text-xs text-neutral-400">
            {Math.round(research.current.progress * 100)}% complete
          </div>
          <Meter value={research.current.progress} className="fill-sky-400" />
          <div className="mt-1.5 text-sm text-neutral-400">
            {queueText}
            {queueText && limitText && ', '}
            {limitText && (
              <>
                limited by{' '}
                <a href="#/bottleneck" className="text-amber-400 hover:underline">
                  {limitText}
                </a>
              </>
            )}
          </div>
        </div>
      </div>
      {queue.length > 0 && (
        <>
          <div className="mb-2 text-xs text-neutral-400">Up next</div>
          <div className="flex flex-wrap gap-1.5">
            {queue.map((name, i) => (
              <Slot key={`${name}${i}`} name={name} technology />
            ))}
          </div>
        </>
      )}
    </>
  )
}

function Power({ networks }: { networks: PowerNetwork[] }) {
  const warned = new Set(
    networks.filter((network) => network.warnings.length > 0).map((network) => network.surface)
  )
  // The biggest network per surface is what players usually mean by "my power".
  const bySurface = new Map<string, PowerNetwork>()
  for (const network of networks) {
    const current = bySurface.get(network.surface)
    if (!current || network.consumption_watts > current.consumption_watts)
      bySurface.set(network.surface, network)
  }
  const rows = [...bySurface.values()]
    .filter((network) => network.consumption_watts > 0 || network.capacity_watts > 0)
    .sort((left, right) => right.consumption_watts - left.consumption_watts)
  return (
    <Table>
      <thead>
        <tr>
          <Th>Surface</Th>
          <Th numeric>Usage</Th>
          <Th numeric>Supply</Th>
          <Th>Load</Th>
          <Th>Sources</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((network) => (
          <tr key={network.network_id}>
            <Td>
              <span className="inline-flex items-center gap-1.5">
                <SurfaceName name={network.surface} platform={network.platform} />
                {warned.has(network.surface) && (
                  <TriangleAlert
                    className="size-3.5 text-rose-400"
                    role="img"
                    aria-label="Power warnings on this surface"
                  />
                )}
              </span>
            </Td>
            <Td numeric>{fmtWatts(network.consumption_watts)}</Td>
            <Td numeric>
              {network.lightning ? (
                <>
                  {fmtWatts(network.lightning.average_watts)}{' '}
                  <span className="text-xs text-neutral-400">lightning</span>
                </>
              ) : (
                fmtWatts(network.capacity_watts)
              )}
            </Td>
            <Td className="w-32">
              {network.load === null ? (
                <span className="text-neutral-500">-</span>
              ) : (
                <Meter value={network.load} className={loadFill(network)} />
              )}
            </Td>
            <Td>
              {network.top_producers
                .filter((source) => source.watts > 0)
                .map((source) => (
                  <Chip key={source.name}>
                    <Icon name={source.name} className="size-4" /> {fmtWatts(source.watts)}
                  </Chip>
                ))}
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

function FlowList({
  rows,
  value,
}: {
  rows: ProductionRow[]
  value: (row: ProductionRow) => number
}) {
  return (
    <ul className="flex flex-col gap-1.5">
      {rows.map((row) => (
        <li key={`${row.kind}${row.name}`} className="flex items-center gap-3">
          <Named name={row.name} className="flex-1" />
          <span className="text-neutral-300 tabular-nums">{fmt(value(row))}/min</span>
        </li>
      ))}
    </ul>
  )
}

export function OverviewView() {
  const { overview, error, loading, refresh } = useOverview()
  const status = overview?.status
  const surfaces = asArray(status?.surfaces)
  const platforms = surfaces.filter((surface) => surface.platform)
  const machines = surfaces.reduce(
    (sum, surface) => sum + surface.crafting_machines + surface.mining_drills,
    0
  )
  const totalPower = (overview?.power ?? []).reduce(
    (sum, network) => sum + network.consumption_watts,
    0
  )
  const recipeProductivity = status?.bonuses.recipe_productivity
  const productivity = useMemo(
    () =>
      Object.entries(recipeProductivity ?? {}).map(([recipe, bonus]): ProductivityRow => ({
        recipe,
        bonus,
      })),
    [recipeProductivity]
  )

  return (
    <>
      <PageHeader
        title={overview?.source.save ?? 'Overview'}
        description={
          overview?.source.save
            ? `Saved ${overview.source.save_written}`
            : 'Your factory at a glance.'
        }
      >
        <Button onClick={refresh} disabled={loading}>
          <RefreshCw className="size-4" /> {loading ? 'Loading...' : 'Refresh'}
        </Button>
      </PageHeader>
      <ErrorText error={error} />
      {!status ? (
        <Empty>
          {loading ? 'Loading your save (the first load takes a few seconds)...' : 'No data yet.'}
        </Empty>
      ) : (
        <>
          <div className="mb-8 flex flex-wrap gap-x-10 gap-y-4">
            <Stat label="Play time" value={status.play_time} />
            <Stat label="Space platforms" value={platforms.length} />
            <Stat label="Machines" value={machines.toLocaleString()} />
            <Stat label="Power usage" value={fmtWatts(totalPower)} />
            <Stat
              label={
                <a
                  href="#/research"
                  className="transition hover:text-amber-400 hover:transition-none"
                >
                  Science
                </a>
              }
              value={`${fmt(overview.research.espm)} eSPM`}
              detail={
                overview.research.spm === null ? undefined : `${fmt(overview.research.spm)} SPM`
              }
            />
          </div>
          <div className="grid grid-cols-1 gap-x-4 xl:grid-cols-2">
            <ItemTrendPanel window="1h" names={null} compact />
            <PowerTrendPanel window="1h" surface={null} compact />
          </div>
          {/* Two separate columns, so a short panel doesn't leave a gap next to a tall one. */}
          <div className="grid grid-cols-1 gap-x-4 xl:grid-cols-2">
            <div className="min-w-0">
              <Panel
                title="Planets and platforms"
                icon={<Globe className="size-4 text-neutral-400" />}
              >
                <Table>
                  <thead>
                    <tr>
                      <Th>Surface</Th>
                      <Th numeric>Machines</Th>
                      <Th numeric>Drills</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {surfaces.map((surface) => (
                      <SurfaceRow key={surface.name} surface={surface} />
                    ))}
                  </tbody>
                </Table>
              </Panel>
              <Panel
                title="Top production (last hour)"
                icon={<Package className="size-4 text-neutral-400" />}
              >
                <FlowList rows={overview.top_produced} value={(row) => row.produced_per_min} />
              </Panel>
              <Panel
                title="Productivity research"
                icon={<FlaskConical className="size-4 text-neutral-400" />}
              >
                {productivity.length ? (
                  <DataTable
                    columns={productivityColumns}
                    data={productivity}
                    sorting={[{ id: 'bonus', desc: true }]}
                  />
                ) : (
                  <Empty>No productivity research yet.</Empty>
                )}
              </Panel>
            </div>
            <div className="min-w-0">
              <Panel
                title={
                  <a
                    href="#/research"
                    className="transition hover:text-amber-400 hover:transition-none"
                  >
                    Research
                  </a>
                }
                icon={<FlaskConical className="size-4 text-neutral-400" />}
              >
                <Research research={status.research} report={overview.research} />
              </Panel>
              <Panel
                title={
                  <a
                    href="#/power"
                    className="transition hover:text-amber-400 hover:transition-none"
                  >
                    Power
                  </a>
                }
                icon={<Zap className="size-4 text-neutral-400" />}
              >
                <Power networks={overview.power} />
              </Panel>
              <Panel
                title="Biggest shortfalls (last hour)"
                icon={<TrendingDown className="size-4 text-neutral-400" />}
              >
                {overview.deficits.length ? (
                  <FlowList rows={overview.deficits} value={(row) => row.net_per_min} />
                ) : (
                  <Empty>Nothing is being consumed faster than it's made.</Empty>
                )}
              </Panel>
              <Panel title="Save" icon={<Clock className="size-4 text-neutral-400" />}>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                  <dt className="text-neutral-400">Game tick</dt>
                  <dd className="tabular-nums">{status.factorio_tick.toLocaleString()}</dd>
                  <dt className="text-neutral-400">Saved</dt>
                  <dd>
                    {overview.source.save_written} ({overview.source.save_age_minutes} min ago)
                  </dd>
                  <dt className="text-neutral-400">Player</dt>
                  <dd>
                    {status.focus_player} on {pretty(asArray(status.players)[0]?.surface ?? '?')}
                  </dd>
                  <dt className="text-neutral-400">Data source</dt>
                  <dd>Paused copy of your save</dd>
                </dl>
                <div className="mt-4 mb-2 flex items-center gap-2 text-xs text-neutral-400">
                  <Puzzle className="size-3.5" /> Mods
                </div>
                {Object.entries(status.mods).map(([mod, version]) => (
                  <Chip key={mod}>
                    {mod} <span className="text-neutral-400">{version}</span>
                  </Chip>
                ))}
              </Panel>
            </div>
          </div>
        </>
      )}
    </>
  )
}
