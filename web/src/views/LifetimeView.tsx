import {
  formatPlayTime,
  type LifetimeCount,
  type LifetimeFlow,
  type LifetimeReport,
} from '@shared/types.ts'
import {
  ArrowLeftRight,
  Cloud,
  Crosshair,
  Hammer,
  Rocket,
  Search,
  Skull,
  Sparkles,
  Swords,
  Trophy,
} from 'lucide-react'
import { useState } from 'react'

import { fmt, pretty, type Latest, type Options } from '@/api.ts'
import {
  Button,
  columnHelper,
  DataTable,
  Empty,
  ErrorText,
  Field,
  Gps,
  Input,
  Named,
  PageHeader,
  Panel,
  Select,
  Stat,
  Table,
  Td,
  Th,
  Updated,
  useQuery,
} from '@/components.tsx'

type Props = { latest: Latest['lifetime']; options: Options | null }

type Building = LifetimeReport['building'][number]

const KILL_GROUPS = [
  { key: 'enemies', title: 'Enemies' },
  { key: 'asteroids', title: 'Asteroids' },
  { key: 'nature', title: 'Trees and rocks' },
  { key: 'other', title: 'Other' },
] as const

const whole = (value: number) => Math.round(value).toLocaleString()

const flowColumn = columnHelper<LifetimeFlow>()
const flowColumns = flowColumn.columns([
  flowColumn.accessor((row) => pretty(row.name), {
    id: 'name',
    header: 'Name',
    cell: ({ row }) => <Named name={row.original.name} />,
  }),
  flowColumn.accessor('produced', {
    header: 'Produced',
    cell: ({ getValue }) => whole(getValue()),
    meta: { numeric: true },
  }),
  flowColumn.accessor('used', {
    header: 'Used',
    cell: ({ getValue }) => whole(getValue()),
    meta: { numeric: true },
  }),
])

const buildingColumn = columnHelper<Building>()
const buildingColumns = buildingColumn.columns([
  buildingColumn.accessor((row) => pretty(row.name), {
    id: 'name',
    header: 'Entity',
    cell: ({ row }) => <Named name={row.original.name} />,
  }),
  buildingColumn.accessor('built', {
    header: 'Built',
    cell: ({ getValue }) => whole(getValue()),
    meta: { numeric: true },
  }),
  buildingColumn.accessor('mined', {
    header: 'Mined',
    cell: ({ getValue }) => whole(getValue()),
    meta: { numeric: true },
  }),
])

function CountList({ rows }: { rows: LifetimeCount[] }) {
  return (
    <ul className="max-h-96 divide-y divide-neutral-700/60 overflow-y-auto pr-2 scheme-dark">
      {rows.map((row) => (
        <li key={row.name} className="flex items-center justify-between gap-4 py-1.5">
          <Named name={row.name} />
          <span className="tabular-nums">{whole(row.count)}</span>
        </li>
      ))}
    </ul>
  )
}

function FlowsPanel({ flows }: { flows: LifetimeFlow[] }) {
  const [kind, setKind] = useState<LifetimeFlow['kind']>('item')
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const shown = flows.filter(
    (row) =>
      row.kind === kind &&
      (!query || row.name.includes(query) || pretty(row.name).toLowerCase().includes(query))
  )
  return (
    <Panel
      title="Produced and used"
      icon={<ArrowLeftRight className="size-4 text-amber-500" />}
      actions={
        <div className="flex flex-wrap gap-2">
          <Select
            aria-label="Items or fluids"
            value={kind}
            onChange={(event) => setKind(event.target.value as LifetimeFlow['kind'])}
          >
            <option value="item">Items</option>
            <option value="fluid">Fluids</option>
          </Select>
          <Input
            aria-label="Search items or fluids"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search"
          />
        </div>
      }
    >
      {shown.length === 0 ? (
        <p className="text-neutral-400">Nothing matches.</p>
      ) : (
        <div className="max-h-128 overflow-y-auto pr-2 scheme-dark">
          <DataTable
            columns={flowColumns}
            data={shown}
            sorting={[{ id: 'produced', desc: true }]}
          />
        </div>
      )}
      <p className="mt-2 text-sm text-neutral-400">
        Used counts everything consumed. Ammo includes both firing and crafting.
      </p>
    </Panel>
  )
}

function KillsPanel({ kills }: { kills: LifetimeReport['kills'] }) {
  const groups = KILL_GROUPS.filter(({ key }) => kills[key].length > 0)
  return (
    <Panel title="Kills" icon={<Swords className="size-4 text-amber-500" />}>
      {groups.length === 0 ? (
        <p className="text-neutral-400">Nothing killed yet.</p>
      ) : (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {groups.map(({ key, title }) => (
            <div key={key}>
              <h4 className="mb-2 text-xs font-medium text-neutral-400">{title}</h4>
              <CountList rows={kills[key]} />
            </div>
          ))}
        </div>
      )}
    </Panel>
  )
}

function WeaponsPanel({ weapons }: { weapons: LifetimeReport['weapons'] }) {
  if (weapons.rows.length === 0 && weapons.unattributed === 0) return null
  return (
    <Panel title="Kills by weapon" icon={<Crosshair className="size-4 text-amber-500" />}>
      <Table>
        <thead>
          <tr>
            <Th>Weapon</Th>
            <Th numeric>Placed</Th>
            <Th numeric>Kills</Th>
            <Th numeric>Damage</Th>
          </tr>
        </thead>
        <tbody>
          {weapons.rows.map((row) => (
            <tr key={row.name}>
              <Td>
                <Named name={row.name} />
              </Td>
              <Td numeric>{whole(row.placed)}</Td>
              <Td numeric>{whole(row.kills)}</Td>
              <Td numeric>{row.damage === null ? '-' : fmt(row.damage)}</Td>
            </tr>
          ))}
          <tr>
            <Td className="text-neutral-400">Other or unknown</Td>
            <Td numeric>-</Td>
            <Td numeric>{whole(weapons.unattributed)}</Td>
            <Td numeric>-</Td>
          </tr>
        </tbody>
      </Table>
      <p className="mt-2 text-sm text-neutral-400">
        Only turrets and trains keep a kill count, and it's gone once they're removed or destroyed.
        Land mines, grenades, spidertrons, and lost turrets are under "Other or unknown".
      </p>
    </Panel>
  )
}

function TopTurretsPanel({ turrets }: { turrets: LifetimeReport['weapons']['top_turrets'] }) {
  if (turrets.length === 0) return null
  return (
    <Panel title="Top turrets" icon={<Trophy className="size-4 text-amber-500" />}>
      <Table>
        <thead>
          <tr>
            <Th>Turret</Th>
            <Th>Where</Th>
            <Th numeric>Kills</Th>
            <Th numeric>Damage</Th>
          </tr>
        </thead>
        <tbody>
          {turrets.map((turret) => (
            <tr key={turret.gps}>
              <Td>
                <Named name={turret.name} />
              </Td>
              <Td>
                <Gps value={turret.gps} />
              </Td>
              <Td numeric>{whole(turret.kills)}</Td>
              <Td numeric>{fmt(turret.damage)}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Panel>
  )
}

function NotablePanel({ rows }: { rows: LifetimeFlow[] }) {
  if (rows.length === 0) return null
  return (
    <Panel title="Oddities" icon={<Sparkles className="size-4 text-amber-500" />}>
      <Table>
        <thead>
          <tr>
            <Th>Item</Th>
            <Th numeric>Produced</Th>
            <Th numeric>Used</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.name}>
              <Td>
                <Named name={row.name} />
              </Td>
              <Td numeric>{whole(row.produced)}</Td>
              <Td numeric>{whole(row.used)}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Panel>
  )
}

function PollutionPanel({ rows }: { rows: LifetimeReport['pollution'] }) {
  if (rows.length === 0) return null
  return (
    <Panel title="Pollution" icon={<Cloud className="size-4 text-amber-500" />}>
      <Table>
        <thead>
          <tr>
            <Th>Planet</Th>
            <Th>Type</Th>
            <Th numeric>Emitted</Th>
            <Th numeric>Absorbed</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.surface}>
              <Td>
                <Named name={row.surface} />
              </Td>
              <Td>{pretty(row.pollutant)}</Td>
              <Td numeric>{fmt(row.emitted)}</Td>
              <Td numeric>{fmt(row.absorbed)}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Panel>
  )
}

function Report({ report }: { report: LifetimeReport }) {
  const { totals, rockets } = report
  return (
    <>
      <div className="mb-5 flex flex-wrap gap-3">
        <Stat label="Play time" value={formatPlayTime(report.ticks_played)} />
        <Stat label="Items produced" value={fmt(totals.items_produced)} />
        <Stat label="Enemies killed" value={whole(totals.enemies_killed)} />
        <Stat label="Asteroids destroyed" value={whole(totals.asteroids_destroyed)} />
        <Stat
          label="Entities built"
          value={whole(totals.built)}
          detail={`${whole(totals.mined)} mined`}
        />
        <Stat label="Entities lost" value={whole(totals.lost)} />
        <Stat label="Rockets launched" value={whole(rockets.launched)} detail="Whole save" />
      </div>
      <FlowsPanel flows={report.flows} />
      <KillsPanel kills={report.kills} />
      <div className="grid grid-cols-1 items-start gap-x-4 xl:grid-cols-2">
        <WeaponsPanel weapons={report.weapons} />
        <TopTurretsPanel turrets={report.weapons.top_turrets} />
        <Panel title="Built and mined" icon={<Hammer className="size-4 text-amber-500" />}>
          <div className="max-h-96 overflow-y-auto pr-2 scheme-dark">
            <DataTable
              columns={buildingColumns}
              data={report.building}
              sorting={[{ id: 'built', desc: true }]}
            />
          </div>
        </Panel>
        {report.lost.length > 0 && (
          <Panel title="Losses" icon={<Skull className="size-4 text-rose-400" />}>
            <CountList rows={report.lost} />
          </Panel>
        )}
        <NotablePanel rows={report.notable} />
        {rockets.cargo.length > 0 && (
          <Panel
            title="Rocket cargo (whole save)"
            icon={<Rocket className="size-4 text-amber-500" />}
          >
            <CountList rows={rockets.cargo} />
          </Panel>
        )}
        <PollutionPanel rows={report.pollution} />
      </div>
    </>
  )
}

export function LifetimeView({ latest, options }: Props) {
  const [surface, setSurface] = useState('')
  const { busy, error, run } = useQuery('lifetime')
  return (
    <>
      <PageHeader
        title="Lifetime stats"
        description="Everything made, used, killed, built, and lost since the save started."
      />
      <Panel>
        <form className="flex flex-wrap items-end gap-3" onSubmit={run(surface ? { surface } : {})}>
          <Field label="Surface">
            <Select value={surface} onChange={(event) => setSurface(event.target.value)}>
              <option value="">All surfaces</option>
              {options?.surfaces.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          <Button disabled={busy}>
            <Search className="size-4" /> Show stats
          </Button>
        </form>
      </Panel>
      <ErrorText error={error} />
      {latest ? (
        <>
          <Updated at={latest.at} />
          <Report report={latest.result} />
        </>
      ) : (
        <Empty>No lifetime stats yet. Load them above or ask the agent about your totals.</Empty>
      )}
    </>
  )
}
