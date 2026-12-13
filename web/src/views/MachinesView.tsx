import { Factory, Search } from 'lucide-react'
import { useState } from 'react'

import { asArray, type MachineGroup } from '../../../src/shared/types.ts'
import { fmt, pretty, type Latest, type Options } from '../api.ts'
import {
  Button,
  Chip,
  columnHelper,
  DataTable,
  Empty,
  ErrorText,
  Field,
  Gps,
  Icon,
  Input,
  Legend,
  Named,
  PageHeader,
  Panel,
  Select,
  Slot,
  Stat,
  StatusBar,
  Updated,
  useQuery,
} from '../components.tsx'

type Props = { latest: Latest['machines']; options: Options | null }

/** Crafting groups list `outputs`; mining drill groups only have `output_per_min_total`. */
function outputRates(group: MachineGroup) {
  const totals =
    group.outputs?.map((flow) => [flow.name, flow.per_min_total] as const) ??
    Object.entries(group.output_per_min_total ?? {})
  return totals.map(([name, rate]) => (
    <Chip key={name}>
      <Icon name={name} className="size-4" /> {fmt(rate)}
    </Chip>
  ))
}

/** The recipe a crafting group runs, or the resource a drill group mines. */
function GroupTarget({ group }: { group: MachineGroup }) {
  const name = group.recipe ?? group.resource
  return name ? <Named name={name} /> : <span className="text-neutral-500">No recipe</span>
}

const helper = columnHelper<MachineGroup>()
const columns = helper.columns([
  helper.accessor('count', {
    header: 'Machine',
    cell: ({ row: { original: group } }) => (
      <span className="flex items-center gap-2" title={pretty(group.machine)}>
        <Slot
          name={
            group.machine_quality === 'normal'
              ? group.machine
              : `${group.machine}@${group.machine_quality}`
          }
          count={group.count}
        />
      </span>
    ),
  }),
  helper.accessor((group) => pretty(group.recipe ?? group.resource ?? ''), {
    id: 'recipe',
    header: 'Recipe',
    cell: (info) => <GroupTarget group={info.row.original} />,
  }),
  helper.accessor((group) => pretty(group.surface), { id: 'surface', header: 'Surface' }),
  helper.accessor('working_fraction', {
    header: 'Status',
    cell: (info) => <StatusBar status={info.row.original.status} />,
  }),
  helper.accessor('crafting_speed', {
    header: 'Speed',
    meta: { numeric: true },
    sortUndefined: 'last',
    cell: (info) => {
      const speed = info.getValue()
      return speed === undefined ? '' : fmt(speed, 2)
    },
  }),
  helper.accessor('productivity', {
    header: 'Prod',
    meta: { numeric: true },
    cell: (info) => (info.getValue() ? `+${Math.round(info.getValue() * 100)}%` : ''),
  }),
  helper.display({
    id: 'modules',
    header: 'Modules',
    cell: ({ row: { original: group } }) => (
      <>
        {asArray(group.modules).map((module) => (
          <Chip key={`${module.name}${module.quality}`}>
            <Icon
              name={module.quality ? `${module.name}@${module.quality}` : module.name}
              className="size-4"
            />{' '}
            {module.count}
          </Chip>
        ))}
        {group.beacon_count ? (
          <Chip>
            <Icon name="beacon" className="size-4" /> {group.beacon_count}
          </Chip>
        ) : null}
      </>
    ),
  }),
  helper.display({
    id: 'output',
    header: 'Output/min',
    cell: (info) => outputRates(info.row.original),
  }),
  helper.display({
    id: 'example',
    header: 'Example',
    cell: (info) =>
      info.row.original.sample_positions[0] && (
        <Gps value={info.row.original.sample_positions[0]} />
      ),
  }),
])

export function MachinesView({ latest, options }: Props) {
  const [item, setItem] = useState('')
  const [surface, setSurface] = useState('*')
  const { busy, error, run } = useQuery('machines')
  const groups = asArray(latest?.result.groups)
  const total = groups.reduce((sum, group) => sum + group.count, 0)
  const working = groups.reduce((sum, group) => sum + group.working_fraction * group.count, 0)

  return (
    <>
      <PageHeader
        title="Machines"
        description="Machines grouped by recipe and setup, with what each group is doing right now."
      />
      <Panel>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={run({ surface, limit: 80, ...(item ? { item } : {}) })}
        >
          <Field label="Item (optional)">
            <span className="flex items-center gap-2">
              <Icon name={item} key={item} />
              <Input
                list="machine-items"
                value={item}
                onChange={(event) => setItem(event.target.value)}
                placeholder="any"
              />
            </span>
          </Field>
          <Field label="Surface">
            <Select value={surface} onChange={(event) => setSurface(event.target.value)}>
              <option value="*">All surfaces</option>
              {options?.surfaces.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          <Button disabled={busy}>
            <Search className="size-4" /> Find
          </Button>
          <datalist id="machine-items">
            {options?.items.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </form>
      </Panel>
      <ErrorText error={error} />
      {!latest ? (
        <Empty>No machine query yet. Run one above or ask the agent about your machines.</Empty>
      ) : (
        <>
          <Updated at={latest.at} />
          <div className="mb-5 flex flex-wrap gap-3">
            <Stat label="Machines" value={total.toLocaleString()} icon="assembling-machine-3" />
            <Stat label="Groups" value={groups.length} />
            <Stat label="Working" value={total ? `${Math.round((working / total) * 100)}%` : '-'} />
          </div>
          <Panel
            title="Groups"
            icon={<Factory className="size-4 text-amber-500" />}
            actions={<Legend />}
          >
            <DataTable columns={columns} data={groups} />
          </Panel>
        </>
      )}
    </>
  )
}
