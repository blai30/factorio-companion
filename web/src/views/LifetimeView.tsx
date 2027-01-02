import {
  formatPlayTime,
  type LifetimeCount,
  type LifetimeFlow,
  type LifetimeName,
  type LifetimeReport,
} from '@shared/types.ts'
import {
  ArrowLeftRight,
  Cloud,
  Crosshair,
  Hammer,
  Recycle,
  Rocket,
  Search,
  Skull,
  Sparkles,
  Swords,
  Trophy,
} from 'lucide-react'
import { useState, type ComponentProps, type ReactNode } from 'react'

import { fmt, pretty, withQuality, type Latest, type Options } from '@/api.ts'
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

type Column<Row extends LifetimeName> = ComponentProps<typeof DataTable<Row>>['columns']
type Kill = LifetimeCount & { category: keyof LifetimeReport['kills'] }
type Building = LifetimeReport['building'][number]
type Recycled = LifetimeReport['recycled']['rows'][number]

const KILL_CATEGORIES = {
  enemies: 'Enemies',
  asteroids: 'Asteroids',
  nature: 'Trees and rocks',
  other: 'Other',
}
const KILL_KEYS = Object.keys(KILL_CATEGORIES) as Kill['category'][]

const whole = (value: number) => Math.round(value).toLocaleString()

const nameOf = (row: LifetimeName) => withQuality(row.name, row.quality)

const flowColumn = columnHelper<LifetimeFlow>()
const flowColumns = flowColumn.columns([
  flowColumn.accessor((row) => pretty(row.name), {
    id: 'name',
    header: 'Name',
    cell: ({ row }) => <Named name={nameOf(row.original)} />,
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

const killColumn = columnHelper<Kill>()
const killColumns = killColumn.columns([
  killColumn.accessor((row) => pretty(row.name), {
    id: 'name',
    header: 'Name',
    cell: ({ row }) => <Named name={nameOf(row.original)} />,
  }),
  killColumn.accessor((row) => KILL_CATEGORIES[row.category], { id: 'category', header: 'Type' }),
  killColumn.accessor('count', {
    header: 'Killed',
    cell: ({ getValue }) => whole(getValue()),
    meta: { numeric: true },
  }),
])

const countColumn = columnHelper<LifetimeCount>()
const countColumns = (header: string) =>
  countColumn.columns([
    countColumn.accessor((row) => pretty(row.name), {
      id: 'name',
      header: 'Name',
      cell: ({ row }) => <Named name={nameOf(row.original)} />,
    }),
    countColumn.accessor('count', {
      header,
      cell: ({ getValue }) => whole(getValue()),
      meta: { numeric: true },
    }),
  ])
const lostColumns = countColumns('Lost')
const cargoColumns = countColumns('Launched')

const buildingColumn = columnHelper<Building>()
const buildingColumns = buildingColumn.columns([
  buildingColumn.accessor((row) => pretty(row.name), {
    id: 'name',
    header: 'Entity',
    cell: ({ row }) => <Named name={nameOf(row.original)} />,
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

const recycledColumn = columnHelper<Recycled>()
const recycledColumns = recycledColumn.columns([
  recycledColumn.accessor((row) => pretty(row.name), {
    id: 'name',
    header: 'Item',
    cell: ({ row }) => <Named name={row.original.name} />,
  }),
  recycledColumn.accessor('machines', {
    header: 'Recyclers',
    cell: ({ getValue }) => whole(getValue()),
    meta: { numeric: true },
  }),
  recycledColumn.accessor('count', {
    header: 'Recycled',
    cell: ({ getValue }) => whole(getValue()),
    meta: { numeric: true },
  }),
])

/** A sortable table with a search box, a quality filter when rows have different qualities, and an optional extra filter. */
function TablePanel<Row extends LifetimeName>({
  title,
  icon,
  columns,
  rows,
  sortBy,
  filter,
  note,
}: {
  title: string
  icon: ReactNode
  columns: Column<Row>
  rows: Row[]
  sortBy: string
  filter?: {
    label: string
    initial: string
    options: { value: string; label: string }[]
    matches: (row: Row, value: string) => boolean
  }
  note?: string
}) {
  const [search, setSearch] = useState('')
  const [quality, setQuality] = useState('')
  const [filterValue, setFilterValue] = useState(filter?.initial ?? '')
  const qualities = [...new Set(rows.map((row) => row.quality ?? 'normal'))]
  // A surface change can remove the chosen options.
  const activeQuality = qualities.includes(quality) ? quality : ''
  const activeFilter = filter?.options.some((option) => option.value === filterValue)
    ? filterValue
    : (filter?.initial ?? '')
  const query = search.trim().toLowerCase()
  const shown = rows.filter(
    (row) =>
      (!activeQuality || (row.quality ?? 'normal') === activeQuality) &&
      (!filter || filter.matches(row, activeFilter)) &&
      (!query || row.name.includes(query) || pretty(row.name).toLowerCase().includes(query))
  )
  return (
    <Panel title={title} icon={icon}>
      <div className="mb-3 flex flex-wrap gap-2">
        <Input
          aria-label={`Search ${title.toLowerCase()}`}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search"
        />
        {filter && (
          <Select
            aria-label={filter.label}
            value={activeFilter}
            onChange={(event) => setFilterValue(event.target.value)}
          >
            {filter.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        )}
        {qualities.length > 1 && (
          <Select
            aria-label="Quality"
            value={activeQuality}
            onChange={(event) => setQuality(event.target.value)}
          >
            <option value="">Any quality</option>
            {qualities.map((name) => (
              <option key={name} value={name}>
                {pretty(name)}
              </option>
            ))}
          </Select>
        )}
      </div>
      {shown.length === 0 ? (
        <p className="text-neutral-400">
          {rows.length === 0 ? 'Nothing yet.' : 'Nothing matches.'}
        </p>
      ) : (
        <div className="max-h-112 overflow-y-auto pr-2 scheme-dark">
          <DataTable columns={columns} data={shown} sorting={[{ id: sortBy, desc: true }]} />
        </div>
      )}
      {note && <p className="mt-2 text-sm text-neutral-400">{note}</p>}
    </Panel>
  )
}

function WeaponsPanel({ weapons }: { weapons: LifetimeReport['weapons'] }) {
  const mines = weapons.land_mines
  if (weapons.rows.length === 0 && !mines && weapons.unattributed === 0) return null
  return (
    <Panel title="Kills by weapon" icon={<Crosshair className="size-4 text-neutral-400" />}>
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
            <tr key={nameOf(row)}>
              <Td>
                <Named name={nameOf(row)} />
              </Td>
              <Td numeric>{whole(row.placed)}</Td>
              <Td numeric>{whole(row.kills)}</Td>
              <Td numeric>{row.damage === null ? '-' : fmt(row.damage)}</Td>
            </tr>
          ))}
          {mines && (
            <tr>
              <Td>
                <Named name="land-mine" />
                <div className="text-xs text-neutral-400">
                  {whole(mines.exploded)} exploded, {whole(mines.destroyed)} destroyed
                </div>
              </Td>
              <Td numeric>{whole(mines.placed)}</Td>
              <Td numeric className="text-neutral-400">
                Unknown
              </Td>
              <Td numeric>-</Td>
            </tr>
          )}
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
    <Panel title="Top turrets" icon={<Trophy className="size-4 text-neutral-400" />}>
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
                <Named name={nameOf(turret)} />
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

function PollutionPanel({ rows }: { rows: LifetimeReport['pollution'] }) {
  if (rows.length === 0) return null
  return (
    <Panel title="Pollution" icon={<Cloud className="size-4 text-neutral-400" />}>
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
  const kills = KILL_KEYS.flatMap((category) =>
    report.kills[category].map((row): Kill => ({ ...row, category }))
  )
  return (
    <>
      <div className="mb-8 flex flex-wrap gap-x-10 gap-y-4">
        <Stat label="Play time" value={formatPlayTime(report.ticks_played)} />
        <Stat label="Items produced" value={fmt(totals.items_produced)} />
        <Stat label="Items recycled" value={fmt(totals.items_recycled)} />
        <Stat label="Enemies killed" value={whole(totals.enemies_killed)} />
        <Stat label="Asteroids destroyed" value={whole(totals.asteroids_destroyed)} />
        <Stat
          label="Entities built"
          value={whole(totals.built)}
          detail={`${whole(totals.mined)} mined`}
        />
        <Stat label="Entities lost" value={whole(totals.lost)} />
        <Stat label="Player deaths" value={whole(totals.player_deaths)} />
        <Stat label="Rockets launched" value={whole(rockets.launched)} detail="Whole save" />
      </div>
      <TablePanel
        title="Produced and used"
        icon={<ArrowLeftRight className="size-4 text-neutral-400" />}
        columns={flowColumns}
        rows={report.flows}
        sortBy="produced"
        filter={{
          label: 'Items or fluids',
          initial: 'item',
          options: [
            { value: 'item', label: 'Items' },
            { value: 'fluid', label: 'Fluids' },
          ],
          matches: (row, value) => row.kind === value,
        }}
        note="Used counts everything consumed. Ammo includes both firing and crafting."
      />
      <div className="grid grid-cols-1 items-start gap-x-4 xl:grid-cols-2">
        <TablePanel
          title="Kills"
          icon={<Swords className="size-4 text-neutral-400" />}
          columns={killColumns}
          rows={kills}
          sortBy="count"
          filter={{
            label: 'Type',
            initial: '',
            options: [
              { value: '', label: 'Any type' },
              ...KILL_KEYS.filter((key) => report.kills[key].length > 0).map((key) => ({
                value: key,
                label: KILL_CATEGORIES[key],
              })),
            ],
            matches: (row, value) => !value || row.category === value,
          }}
        />
        <WeaponsPanel weapons={report.weapons} />
        <TopTurretsPanel turrets={report.weapons.top_turrets} />
        <TablePanel
          title="Losses"
          icon={<Skull className="size-4 text-neutral-400" />}
          columns={lostColumns}
          rows={report.lost}
          sortBy="count"
          note="The game doesn't record items lost inside destroyed chests."
        />
        <TablePanel
          title="Built and mined"
          icon={<Hammer className="size-4 text-neutral-400" />}
          columns={buildingColumns}
          rows={report.building}
          sortBy="built"
        />
        <TablePanel
          title="Recycled"
          icon={<Recycle className="size-4 text-neutral-400" />}
          columns={recycledColumns}
          rows={report.recycled.rows}
          sortBy="count"
          note={`Estimated from standing recyclers, by what each one is set to now.${
            report.recycled.earlier > 0
              ? ` They also took ${whole(report.recycled.earlier)} other items earlier.`
              : ''
          }`}
        />
        <TablePanel
          title="Oddities"
          icon={<Sparkles className="size-4 text-neutral-400" />}
          columns={flowColumns}
          rows={report.notable}
          sortBy="used"
        />
        <TablePanel
          title="Rocket cargo (whole save)"
          icon={<Rocket className="size-4 text-neutral-400" />}
          columns={cargoColumns}
          rows={rockets.cargo}
          sortBy="count"
          note="The game doesn't record the quality of launched items."
        />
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
