import { clsx } from 'clsx/lite'
import {
  Bug,
  Cloud,
  Crosshair,
  Leaf,
  Map as MapIcon,
  MapPin,
  Search,
  Shield,
  Skull,
  Target,
  TriangleAlert,
} from 'lucide-react'
import { useState } from 'react'

import type {
  DefenseMap,
  DefenseSurface,
  EvidenceKind,
  HotSpot,
  TurretState,
} from '../../../src/shared/types.ts'
import { fmt, pretty, prettyNames, withQuality, type Latest, type Options } from '../api.ts'
import {
  Button,
  Dot,
  Empty,
  ErrorText,
  Field,
  Gps,
  ItemChips,
  MapCanvas,
  Named,
  PageHeader,
  Panel,
  Responsive,
  Select,
  Stat,
  Table,
  Td,
  Th,
  Updated,
  useQuery,
} from '../components.tsx'

type Props = { latest: Latest['defense']; options: Options | null }
type Layer = 'pollution' | 'turrets' | 'evidence' | 'spawners'

const TURRET_STATES: Record<TurretState, { label: string; fill: string; bg: string }> = {
  ok: { label: 'Ready', fill: 'fill-emerald-500', bg: 'bg-emerald-500' },
  weak_ammo: { label: 'Weak ammo', fill: 'fill-amber-400', bg: 'bg-amber-400' },
  empty: { label: 'No ammo', fill: 'fill-rose-500', bg: 'bg-rose-500' },
  no_power: { label: 'No power', fill: 'fill-sky-400', bg: 'bg-sky-400' },
  no_fluid: { label: 'No fluid', fill: 'fill-orange-500', bg: 'bg-orange-500' },
  other: { label: 'Disabled', fill: 'fill-neutral-500', bg: 'bg-neutral-500' },
}

const EVIDENCE: Record<EvidenceKind, { label: string; fill: string; bg: string }> = {
  remnant: { label: 'Destroyed', fill: 'fill-rose-300', bg: 'bg-rose-300' },
  damaged: { label: 'Damaged', fill: 'fill-amber-200', bg: 'bg-amber-200' },
  ghost: { label: 'Ghost', fill: 'fill-neutral-300', bg: 'bg-neutral-300' },
}

const LAYERS: { id: Layer; label: string }[] = [
  { id: 'pollution', label: 'Pollution' },
  { id: 'turrets', label: 'Turrets' },
  { id: 'evidence', label: 'Attack evidence' },
  { id: 'spawners', label: 'Spawners' },
]

const WINDOWS = [
  { key: 'one_hour', label: 'Last hour' },
  { key: 'ten_hours', label: '10 hours' },
  { key: 'fifty_hours', label: '50 hours' },
] as const

/** Map radius when zoomed on a hot spot, in tiles. */
const FOCUS_RADIUS = 150
const CHUNK = 32

const pollutantName = (pollutant: string) => {
  const name = pretty(pollutant)
  return name.charAt(0).toUpperCase() + name.slice(1)
}
const perMin = (value: number) => `${fmt(value)}/min`
const armed = (surface: DefenseSurface) => Object.values(surface.enemies).some((count) => count > 0)

function enemyText(surface: DefenseSurface) {
  const { spawners, worms, units, demolishers } = surface.enemies
  const parts = [
    [spawners, 'spawners'],
    [worms, 'worms'],
    [units, 'units'],
    [demolishers, 'demolishers'],
  ] as const
  const text = parts
    .filter(([count]) => count > 0)
    .map(([count, label]) => `${fmt(count)} ${label}`)
    .join(' · ')
  return text || 'No enemies'
}

function Positions({ positions }: { positions: string[] }) {
  if (positions.length === 0) return null
  return (
    <div className="mt-1 flex flex-wrap gap-3">
      {positions.map((position) => (
        <Gps key={position} value={position} />
      ))}
    </div>
  )
}

function SurfaceMap({
  map,
  focus,
  layers,
  width,
}: {
  map: DefenseMap
  focus: HotSpot | null
  layers: Set<Layer>
  width: number
}) {
  const center = focus ? { x: focus.x, y: focus.y } : map.center
  const radius = focus ? Math.max(FOCUS_RADIUS, focus.radius * 1.5) : map.radius
  const maxChunk = map.chunks.reduce((max, chunk) => Math.max(max, chunk.value), 1)
  return (
    <MapCanvas
      key={`${center.x},${center.y},${radius}`}
      center={center}
      radius={radius}
      width={width}
    >
      {({ toX, toY, scale }) => {
        const size = Math.max(2, scale * 2)
        return (
          <>
            {layers.has('pollution') && (
              <g className="pointer-events-none">
                {map.chunks.map((chunk, i) => (
                  <rect
                    key={i}
                    x={toX(chunk.x)}
                    y={toY(chunk.y)}
                    width={CHUNK * scale}
                    height={CHUNK * scale}
                    className="fill-lime-500"
                    fillOpacity={0.06 + 0.5 * Math.sqrt(chunk.value / maxChunk)}
                  />
                ))}
              </g>
            )}
            {layers.has('spawners') &&
              map.spawners.map((spawner, i) => (
                <circle
                  key={i}
                  cx={toX(spawner.x)}
                  cy={toY(spawner.y)}
                  r={Math.max(2.5, scale * 2.5)}
                  className={
                    spawner.in_cloud
                      ? 'fill-rose-600 stroke-rose-200'
                      : 'fill-rose-950 stroke-rose-800'
                  }
                >
                  <title>{spawner.in_cloud ? 'Spawner inside the cloud' : 'Spawner'}</title>
                </circle>
              ))}
            {layers.has('turrets') &&
              map.turrets.map((turret, i) => (
                <rect
                  key={i}
                  x={toX(turret.x) - size / 2}
                  y={toY(turret.y) - size / 2}
                  width={size}
                  height={size}
                  className={TURRET_STATES[turret.state].fill}
                >
                  <title>{`${pretty(turret.name)}\n${TURRET_STATES[turret.state].label}`}</title>
                </rect>
              ))}
            {layers.has('evidence') &&
              map.evidence.map((point, i) => (
                <circle
                  key={i}
                  cx={toX(point.x)}
                  cy={toY(point.y)}
                  r={Math.max(1.5, scale)}
                  className={EVIDENCE[point.kind].fill}
                >
                  <title>{`${pretty(point.name)}\n${EVIDENCE[point.kind].label}`}</title>
                </circle>
              ))}
          </>
        )
      }}
    </MapCanvas>
  )
}

function MapPanel({
  map,
  focus,
  onReset,
}: {
  map: DefenseMap
  focus: HotSpot | null
  onReset: () => void
}) {
  const [layers, setLayers] = useState<Set<Layer>>(() => new Set(LAYERS.map((layer) => layer.id)))
  const toggle = (id: Layer) =>
    setLayers((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  return (
    <Panel
      title="Map"
      icon={<MapIcon className="size-4 text-amber-500" />}
      actions={
        <div className="flex flex-wrap items-center gap-4">
          {LAYERS.map((layer) => (
            <label
              key={layer.id}
              className="inline-flex items-center gap-1.5 text-xs text-neutral-400"
            >
              <input
                type="checkbox"
                checked={layers.has(layer.id)}
                onChange={() => toggle(layer.id)}
                className="accent-amber-500"
              />
              {layer.label}
            </label>
          ))}
          {focus && (
            <Button type="button" onClick={onReset}>
              Whole surface
            </Button>
          )}
        </div>
      }
    >
      <Responsive>
        {(width) => <SurfaceMap map={map} focus={focus} layers={layers} width={width} />}
      </Responsive>
      <div className="mt-3 flex flex-wrap gap-4 text-neutral-400">
        {Object.values(TURRET_STATES).map((style) => (
          <Dot key={style.label} color={style.bg}>
            {style.label}
          </Dot>
        ))}
        {Object.values(EVIDENCE).map((style) => (
          <Dot key={style.label} color={style.bg}>
            {style.label}
          </Dot>
        ))}
        <Dot color="bg-rose-600">Spawner in the cloud</Dot>
        <Dot color="bg-lime-500/50">Pollution</Dot>
      </div>
    </Panel>
  )
}

function WarningsPanel({ surface }: { surface: DefenseSurface }) {
  const pollution = surface.pollution
  if (surface.warnings.length === 0 && !pollution?.growing) return null
  return (
    <Panel title="Warnings" icon={<TriangleAlert className="size-4 text-rose-400" />}>
      <ul className="flex flex-col gap-2">
        {pollution?.growing && (
          <li>
            The cloud is growing: {perMin(pollution.emitted.ten_hours)} emitted vs{' '}
            {perMin(pollution.absorbed.ten_hours)} absorbed over 10 hours.
          </li>
        )}
        {surface.warnings.map((warning) => (
          <li key={`${warning.kind}/${warning.message}`}>
            {prettyNames(warning.message)}
            <Positions positions={warning.positions} />
          </li>
        ))}
      </ul>
    </Panel>
  )
}

function HotSpotsPanel({ spots, onFocus }: { spots: HotSpot[]; onFocus: (spot: HotSpot) => void }) {
  return (
    <Panel title="Hot spots" icon={<MapPin className="size-4 text-amber-500" />}>
      {spots.length === 0 ? (
        <p className="text-sm text-neutral-400">No attack evidence or turret problems found.</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Location</Th>
              <Th numeric>Destroyed</Th>
              <Th numeric>Damaged</Th>
              <Th numeric>Ghosts</Th>
              <Th numeric>No ammo</Th>
              <Th numeric>No power</Th>
              <Th numeric>Nearest spawner</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {spots.map((spot) => (
              <tr key={spot.gps}>
                <Td>
                  <Gps value={spot.gps} />
                </Td>
                <Td numeric>{fmt(spot.remnants)}</Td>
                <Td numeric>{fmt(spot.damaged)}</Td>
                <Td numeric>{fmt(spot.ghosts)}</Td>
                <Td numeric>{fmt(spot.empty_turrets)}</Td>
                <Td numeric>{fmt(spot.unpowered_turrets)}</Td>
                <Td numeric>
                  {spot.nearest_spawner === null ? '-' : `${fmt(spot.nearest_spawner)} tiles`}
                </Td>
                <Td>
                  <button
                    type="button"
                    onClick={() => onFocus(spot)}
                    className="cursor-pointer text-xs text-amber-400 transition hover:text-amber-300 hover:transition-none"
                  >
                    Show on map
                  </button>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Panel>
  )
}

function AdvicePanel({ surface }: { surface: DefenseSurface }) {
  if (!surface.pollution) return null
  return (
    <Panel title="Cut emissions" icon={<Leaf className="size-4 text-lime-400" />}>
      {surface.advice.length === 0 ? (
        <p className="text-sm text-neutral-400">
          No free module slots or cleaner researched machines found for machines that emit.
        </p>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Change</Th>
              <Th numeric>Emits now</Th>
              <Th numeric>Saves</Th>
              <Th>Where</Th>
            </tr>
          </thead>
          <tbody>
            {surface.advice.map((row) => (
              <tr key={`${row.kind}/${row.message}`}>
                <Td>{prettyNames(row.message)}</Td>
                <Td numeric>{perMin(row.emissions_per_min)}</Td>
                <Td numeric className="text-lime-300">
                  {perMin(row.saving_per_min)}
                </Td>
                <Td>
                  <Positions positions={row.positions} />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {surface.module_pollution.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm text-neutral-300">
            Pollution added by speed and productivity modules ({surface.module_pollution.length}{' '}
            groups)
          </summary>
          <Table>
            <thead>
              <tr>
                <Th>Machines</Th>
                <Th>Modules</Th>
                <Th numeric>Emits</Th>
                <Th numeric>From modules</Th>
                <Th>Where</Th>
              </tr>
            </thead>
            <tbody>
              {surface.module_pollution.map((row) => (
                <tr key={`${row.entity}/${row.quality}/${row.recipe}/${row.modules_text}`}>
                  <Td>
                    <div className="flex items-center gap-2">
                      {fmt(row.machines)}x <Named name={withQuality(row.entity, row.quality)} />
                    </div>
                    {row.recipe && (
                      <div className="text-xs text-neutral-400">{pretty(row.recipe)}</div>
                    )}
                  </Td>
                  <Td className="text-xs">{prettyNames(row.modules_text)}</Td>
                  <Td numeric>{perMin(row.emissions_per_min)}</Td>
                  <Td numeric className="text-amber-300">
                    {perMin(row.added_per_min)}
                  </Td>
                  <Td>
                    <Positions positions={row.positions} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </details>
      )}
    </Panel>
  )
}

function PollutionPanel({ surface }: { surface: DefenseSurface }) {
  const pollution = surface.pollution
  if (!pollution) return null
  const absorbers = [
    ['Tiles', pollution.absorbers.tiles],
    ['Trees', pollution.absorbers.trees],
    ['Spawners', pollution.absorbers.spawners],
    ['Other', pollution.absorbers.other],
  ] as const
  return (
    <Panel
      title={pollutantName(pollution.pollutant)}
      icon={<Cloud className="size-4 text-lime-400" />}
    >
      <div className="grid gap-6 lg:grid-cols-3">
        <Table>
          <thead>
            <tr>
              <Th>Window</Th>
              <Th numeric>Emitted</Th>
              <Th numeric>Absorbed</Th>
            </tr>
          </thead>
          <tbody>
            {WINDOWS.map((window) => (
              <tr key={window.key}>
                <Td>{window.label}</Td>
                <Td numeric>{perMin(pollution.emitted[window.key])}</Td>
                <Td numeric>{perMin(pollution.absorbed[window.key])}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
        <div>
          <h4 className="mb-2 text-xs font-medium text-neutral-400">Top emitters (last hour)</h4>
          <ul className="space-y-1">
            {pollution.top_emitters.map((emitter) => (
              <li key={emitter.name} className="flex items-center justify-between gap-2">
                <Named name={emitter.name} className="truncate" />
                <span className="text-neutral-400 tabular-nums">
                  {perMin(emitter.per_min)} · {(emitter.share * 100).toFixed(0)}%
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h4 className="mb-2 text-xs font-medium text-neutral-400">Absorbed by (last hour)</h4>
          <ul className="space-y-1">
            {absorbers.map(([label, value]) => (
              <li key={label} className="flex justify-between gap-2">
                <span>{label}</span>
                <span className="text-neutral-400 tabular-nums">{perMin(value)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-neutral-400">
            {fmt(pollution.spawners_in_cloud)} of {fmt(pollution.spawners)} spawners are inside the
            cloud. {fmt(pollution.chunks)} polluted chunks, up to {fmt(pollution.max_chunk)} in one
            chunk.
          </p>
        </div>
      </div>
    </Panel>
  )
}

function TurretsPanel({ surface }: { surface: DefenseSurface }) {
  if (!armed(surface)) return null
  return (
    <Panel title="Turrets" icon={<Shield className="size-4 text-amber-500" />}>
      {surface.turrets.length === 0 ? (
        <p className="text-sm text-neutral-400">No turrets on this planet.</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Turret</Th>
              <Th numeric>Count</Th>
              <Th>State</Th>
              <Th>Ammo held</Th>
            </tr>
          </thead>
          <tbody>
            {surface.turrets.map((row) => (
              <tr key={row.name}>
                <Td>
                  <Named name={row.name} />
                </Td>
                <Td numeric>{fmt(row.count)}</Td>
                <Td>
                  <div className="flex flex-wrap gap-3">
                    {Object.entries(row.states).map(([state, count]) => (
                      <Dot key={state} color={TURRET_STATES[state as TurretState].bg}>
                        {TURRET_STATES[state as TurretState].label} {fmt(count ?? 0)}
                      </Dot>
                    ))}
                  </div>
                </Td>
                <Td>
                  <ItemChips items={row.ammo} />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Panel>
  )
}

function AmmoPanel({ surface }: { surface: DefenseSurface }) {
  if (surface.ammo.length === 0) return null
  return (
    <Panel title="Ammo" icon={<Crosshair className="size-4 text-amber-500" />}>
      <Table>
        <thead>
          <tr>
            <Th>Used by</Th>
            <Th numeric>Count</Th>
            <Th>Loaded</Th>
            <Th>Better ammo</Th>
            <Th>Hits groups</Th>
            <Th>Where</Th>
          </tr>
        </thead>
        <tbody>
          {surface.ammo.map((check) => (
            <tr key={`${check.holder}/${check.loaded}`}>
              <Td>
                <Named name={check.holder} />
              </Td>
              <Td numeric>{fmt(check.count)}</Td>
              <Td>
                <Named name={check.loaded} />
              </Td>
              <Td>
                {check.best ? (
                  <span className="inline-flex items-center gap-2">
                    <Named name={check.best} />
                    <span className="text-xs text-amber-300">{check.gain}x faster</span>
                  </span>
                ) : (
                  <span className="text-xs text-neutral-400">No better ammo researched</span>
                )}
              </Td>
              <Td className="text-xs text-neutral-400">
                {check.area.length > 0 ? prettyNames(check.area.join(', ')) : '-'}
              </Td>
              <Td>
                <Positions positions={check.positions} />
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="mt-2 text-xs text-neutral-500">
        Compared by damage per hit against the enemies alive on this planet (their health and
        resistances), with your damage research.
      </p>
    </Panel>
  )
}

function SpidertronsPanel({ surface }: { surface: DefenseSurface }) {
  if (surface.spidertrons.length === 0) return null
  return (
    <Panel title="Spidertrons" icon={<Bug className="size-4 text-amber-500" />}>
      <Table>
        <thead>
          <tr>
            <Th>Spidertron</Th>
            <Th>Ammo</Th>
            <Th>Defense equipment</Th>
            <Th>Fires without a driver</Th>
          </tr>
        </thead>
        <tbody>
          {surface.spidertrons.map((row) => (
            <tr key={row.gps}>
              <Td>
                <Gps value={row.gps} />
              </Td>
              <Td>
                {row.ammo.length > 0 ? (
                  <ItemChips items={row.ammo} />
                ) : (
                  <span className="text-rose-300">None</span>
                )}
              </Td>
              <Td>
                <ItemChips items={row.equipment} />
              </Td>
              <Td>{row.auto_target ? 'Yes' : <span className="text-amber-300">No</span>}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Panel>
  )
}

function ArtilleryPanel({ surface }: { surface: DefenseSurface }) {
  const { artillery, land_mines: mines } = surface
  if (!artillery && !mines) return null
  return (
    <Panel title="Artillery and land mines" icon={<Target className="size-4 text-amber-500" />}>
      <div className="grid gap-6 md:grid-cols-2">
        {artillery && (
          <div className="space-y-1 text-sm">
            <h4 className="mb-2 text-xs font-medium text-neutral-400">Artillery</h4>
            <p>
              {fmt(artillery.turrets)} turrets, {fmt(artillery.wagons)} wagons
              {artillery.empty > 0 && (
                <span className="text-rose-300">, {fmt(artillery.empty)} without shells</span>
              )}
            </p>
            <p>
              Range {fmt(artillery.range)} tiles. {fmt(artillery.spawners_in_range)} of{' '}
              {fmt(artillery.spawners)} spawners in range.
            </p>
            {artillery.shells.length > 0 && <ItemChips items={artillery.shells} />}
          </div>
        )}
        {mines && (
          <div className="space-y-1 text-sm">
            <h4 className="mb-2 text-xs font-medium text-neutral-400">Land mines</h4>
            <p>
              {fmt(mines.placed)} placed, {fmt(mines.ghosts)} ghosts waiting to be built.
            </p>
            <p>
              Lost: {fmt(mines.lost.one_hour)} in the last hour, {fmt(mines.lost.ten_hours)} in 10
              hours, {fmt(mines.lost.fifty_hours)} in 50 hours.
            </p>
          </div>
        )}
      </div>
    </Panel>
  )
}

function LossesPanel({ surface }: { surface: DefenseSurface }) {
  if (!armed(surface)) return null
  const { kills } = surface
  return (
    <Panel title="Losses" icon={<Skull className="size-4 text-rose-400" />}>
      <p className="mb-3 text-xs text-neutral-400">
        Enemies killed: {fmt(kills.one_hour)} in the last hour, {fmt(kills.ten_hours)} in 10 hours,{' '}
        {fmt(kills.fifty_hours)} in 50 hours.
      </p>
      {surface.losses.length === 0 ? (
        <p className="text-sm text-neutral-400">
          Nothing destroyed by enemies in the last 50 hours.
        </p>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Destroyed</Th>
              {WINDOWS.map((window) => (
                <Th key={window.key} numeric>
                  {window.label}
                </Th>
              ))}
            </tr>
          </thead>
          <tbody>
            {surface.losses.map((row) => (
              <tr key={row.name}>
                <Td>
                  <Named name={row.name} />
                </Td>
                {WINDOWS.map((window) => (
                  <Td key={window.key} numeric>
                    {fmt(row[window.key])}
                  </Td>
                ))}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Panel>
  )
}

function SurfaceDetail({
  surface,
  focus,
  onFocus,
  onReset,
}: {
  surface: DefenseSurface
  focus: HotSpot | null
  onFocus: (spot: HotSpot) => void
  onReset: () => void
}) {
  const pollution = surface.pollution
  const hasEnemies = armed(surface)
  const empty = surface.warnings.find((warning) => warning.kind === 'empty')?.count ?? 0
  const lost = surface.losses.reduce((sum, row) => sum + row.ten_hours, 0)
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-3">
        <Stat label="Evolution" value={surface.evolution.toFixed(2)} />
        {pollution && (
          <Stat
            label={`${pollutantName(pollution.pollutant)} emitted / absorbed per min`}
            value={`${fmt(pollution.emitted.one_hour)} / ${fmt(pollution.absorbed.one_hour)}`}
          />
        )}
        {pollution && hasEnemies && (
          <Stat
            label="Spawners in the cloud"
            value={`${fmt(pollution.spawners_in_cloud)} / ${fmt(pollution.spawners)}`}
          />
        )}
        {hasEnemies && <Stat label="Turrets without ammo" value={fmt(empty)} />}
        {hasEnemies && <Stat label="Lost in 10 hours" value={fmt(lost)} />}
        {surface.artillery && (
          <Stat
            label="Spawners in artillery range"
            value={`${fmt(surface.artillery.spawners_in_range)} / ${fmt(surface.artillery.spawners)}`}
          />
        )}
      </div>
      <p className="mb-4 text-sm text-neutral-400">{enemyText(surface)}</p>
      <WarningsPanel surface={surface} />
      {surface.map && (
        <div id="defense-map">
          <MapPanel map={surface.map} focus={focus} onReset={onReset} />
        </div>
      )}
      {hasEnemies && <HotSpotsPanel spots={surface.hot_spots} onFocus={onFocus} />}
      <AdvicePanel surface={surface} />
      <PollutionPanel surface={surface} />
      <AmmoPanel surface={surface} />
      <TurretsPanel surface={surface} />
      <SpidertronsPanel surface={surface} />
      <ArtilleryPanel surface={surface} />
      <LossesPanel surface={surface} />
    </>
  )
}

export function DefenseView({ latest, options }: Props) {
  const [planet, setPlanet] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [focus, setFocus] = useState<HotSpot | null>(null)
  const { busy, error, run } = useQuery('defense')
  const report = latest?.result
  const current =
    report?.surfaces.find((surface) => surface.surface === selected) ?? report?.surfaces[0]

  const choose = (name: string) => {
    setSelected(name)
    setFocus(null)
  }
  const showSpot = (spot: HotSpot) => {
    setFocus(spot)
    document.getElementById('defense-map')?.scrollIntoView({ behavior: 'smooth' })
  }

  return (
    <>
      <PageHeader
        title="Defense"
        description="What drives attacks, where to cut pollution, whether turrets are ready, and where attacks landed."
      />
      <Panel>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={run(planet ? { surface: planet } : {})}
        >
          <Field label="Planet">
            <Select value={planet} onChange={(event) => setPlanet(event.target.value)}>
              <option value="">All planets</option>
              {options?.planets.map((name) => (
                <option key={name} value={name}>
                  {pretty(name)}
                </option>
              ))}
            </Select>
          </Field>
          <Button disabled={busy}>
            <Search className="size-4" /> Check defense
          </Button>
        </form>
      </Panel>
      <ErrorText error={error} />
      {!latest || !report ? (
        <Empty>
          No defense query yet. Run one above or ask the agent about attacks or pollution.
        </Empty>
      ) : !current ? (
        <Empty>No planet has enemies or pollution.</Empty>
      ) : (
        <>
          <Updated at={latest.at} />
          {report.surfaces.length > 1 && (
            <div className="mb-4 flex flex-wrap gap-2">
              {report.surfaces.map((surface) => (
                <button
                  key={surface.surface}
                  type="button"
                  onClick={() => choose(surface.surface)}
                  className={clsx(
                    'cursor-pointer rounded-sm px-3 py-1 ring-1 transition hover:transition-none',
                    surface.surface === current.surface
                      ? 'bg-neutral-800 text-amber-400 ring-amber-500/60'
                      : 'text-neutral-300 ring-neutral-700 hover:bg-neutral-800'
                  )}
                >
                  <Named name={surface.surface} />
                </button>
              ))}
            </div>
          )}
          <SurfaceDetail
            key={current.surface}
            surface={current}
            focus={focus}
            onFocus={showSpot}
            onReset={() => setFocus(null)}
          />
          <p className="text-xs text-neutral-500">
            {report.note}
            {!report.pollution_enabled && ' Pollution is turned off in the map settings.'}
            {!report.expansion_enabled && ' Enemy expansion is turned off.'}
          </p>
        </>
      )}
    </>
  )
}
