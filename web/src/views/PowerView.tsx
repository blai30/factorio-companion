import { ChevronDown, ChevronRight, Search, TriangleAlert, Zap } from 'lucide-react'
import { Fragment, useState } from 'react'

import {
  formatDuration,
  type PowerEntry,
  type PowerNetwork,
  type PowerWarningKind,
} from '../../../src/shared/types.ts'
import { fmtWatts, pretty, type Latest, type Options } from '../api.ts'
import {
  Button,
  Empty,
  ErrorText,
  Field,
  Gps,
  Meter,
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
} from '../components.tsx'
import { PowerTrendPanel } from './StatisticsView.tsx'

type Props = { latest: Latest['power']; options: Options | null; reloads: number }

const PRECISIONS = [
  { value: 'one_minute', label: '1 minute' },
  { value: 'ten_minutes', label: '10 minutes' },
  { value: 'one_hour', label: '1 hour' },
] as const

const hasWarning = (network: PowerNetwork, kind: PowerWarningKind) =>
  network.warnings.some((warning) => warning.kind === kind)

/** Load meter color, shared with the Overview. */
export function loadFill(network: PowerNetwork) {
  if (hasWarning(network, 'overloaded') || (network.load ?? 0) >= 1) return 'fill-rose-500'
  if (hasWarning(network, 'near_capacity')) return 'fill-amber-500'
  return 'fill-emerald-500'
}

const Dash = () => <span className="text-neutral-500">-</span>

function EntryList({ title, entries }: { title: string; entries: PowerEntry[] }) {
  return (
    <div>
      <h4 className="mb-1 text-xs text-neutral-400">{title}</h4>
      {entries.length === 0 ? (
        <p className="text-neutral-500">None</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {entries.map((entry) => (
            <li key={entry.name} className="flex items-center gap-3">
              <Named name={entry.name} className="flex-1" />
              <span className="text-neutral-300 tabular-nums">{fmtWatts(entry.watts)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function NetworksTable({ networks }: { networks: PowerNetwork[] }) {
  const [open, setOpen] = useState<string | null>(null)
  return (
    <Table>
      <thead>
        <tr>
          <Th />
          <Th>Surface</Th>
          <Th numeric>Poles</Th>
          <Th numeric>Usage</Th>
          <Th numeric>Capacity</Th>
          <Th>Load</Th>
          <Th>Accumulators</Th>
          <Th>Warnings</Th>
        </tr>
      </thead>
      <tbody>
        {networks.map((network) => {
          const key = `${network.surface}/${network.network_id}`
          const expanded = open === key
          const charge = network.accumulator_charge
          return (
            <Fragment key={key}>
              <tr>
                <Td className="w-8">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-label={
                      expanded ? 'Hide consumers and producers' : 'Show consumers and producers'
                    }
                    onClick={() => setOpen(expanded ? null : key)}
                    className="cursor-pointer text-neutral-400 transition hover:text-amber-400 hover:transition-none"
                  >
                    {expanded ? (
                      <ChevronDown className="size-4" />
                    ) : (
                      <ChevronRight className="size-4" />
                    )}
                  </button>
                </Td>
                <Td>
                  <div>{pretty(network.surface)}</div>
                  <Gps value={network.sample_pole} />
                </Td>
                <Td numeric>{network.poles}</Td>
                <Td numeric>{fmtWatts(network.consumption_watts)}</Td>
                <Td numeric>{fmtWatts(network.capacity_watts)}</Td>
                <Td className="w-32">
                  {network.lightning ? (
                    <div className="text-xs text-neutral-300">
                      <div className="tabular-nums">
                        {fmtWatts(network.lightning.average_watts)} lightning
                      </div>
                      <div className="text-neutral-500">
                        {network.lightning.attractors} rods, 1 h average
                      </div>
                    </div>
                  ) : network.load === null ? (
                    <Dash />
                  ) : (
                    <Meter value={network.load} className={loadFill(network)} />
                  )}
                </Td>
                <Td className="w-40">
                  {charge === undefined ? (
                    <Dash />
                  ) : (
                    <div>
                      <div className="flex items-center gap-2">
                        <Meter
                          value={charge}
                          className={
                            hasWarning(network, 'draining') ? 'fill-rose-500' : 'fill-sky-500'
                          }
                        />
                        <span className="w-10 text-right text-xs text-neutral-300 tabular-nums">
                          {Math.round(charge * 100)}%
                        </span>
                      </div>
                      {network.runtime_seconds !== undefined && (
                        <div className="mt-0.5 text-xs text-neutral-500">
                          {network.runtime_seconds === 0
                            ? 'Storage empty'
                            : `${formatDuration(network.runtime_seconds)} on storage`}
                        </div>
                      )}
                    </div>
                  )}
                </Td>
                <Td>
                  <div className="flex flex-col gap-1">
                    {network.warnings.map((warning) => (
                      <span
                        key={warning.kind}
                        className="inline-flex items-center gap-1.5 text-xs text-rose-300"
                      >
                        <TriangleAlert className="size-3.5 shrink-0" /> {warning.message}
                      </span>
                    ))}
                  </div>
                </Td>
              </tr>
              {expanded && (
                <tr>
                  <td colSpan={8} className="border-b border-neutral-700/60 px-2 pt-1 pb-3">
                    <div className="grid gap-6 md:grid-cols-2">
                      <EntryList title="Top consumers" entries={network.top_consumers} />
                      <EntryList title="Top producers" entries={network.top_producers} />
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          )
        })}
      </tbody>
    </Table>
  )
}

export function PowerView({ latest, options, reloads }: Props) {
  const [surface, setSurface] = useState('')
  const [precision, setPrecision] = useState<string>('one_minute')
  const { busy, error, run } = useQuery('power')
  const report = latest?.result
  const networks = report?.networks ?? []
  const usage = networks.reduce((total, network) => total + network.consumption_watts, 0)
  const capacity = networks.reduce((total, network) => total + network.capacity_watts, 0)
  const warned = networks.filter((network) => network.warnings.length > 0).length

  return (
    <>
      <PageHeader
        title="Power"
        description="Every electric network with its load, accumulators, and brownout risk."
      />
      <Panel>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={run({ surface: surface || '*', precision })}
        >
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
          <Field label="Average over">
            <Select value={precision} onChange={(event) => setPrecision(event.target.value)}>
              {PRECISIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
          <Button disabled={busy}>
            <Search className="size-4" /> Show networks
          </Button>
        </form>
      </Panel>
      <ErrorText error={error} />
      {!latest || !report ? (
        <Empty>No power query yet. Run one above or ask the agent about your power.</Empty>
      ) : (
        <>
          <Updated at={latest.at} />
          <div className="mb-5 flex flex-wrap gap-3">
            <Stat label="Usage" value={fmtWatts(usage)} icon="steam-turbine" />
            <Stat label="Capacity" value={fmtWatts(capacity)} icon="steam-engine" />
            <Stat label="Networks" value={networks.length} icon="medium-electric-pole" />
            <Stat
              label="With warnings"
              value={<span className={warned > 0 ? 'text-rose-400' : undefined}>{warned}</span>}
            />
          </div>
          <PowerTrendPanel
            window="1h"
            surface={surface || null}
            options={options}
            reloads={reloads}
          />
          {networks.length === 0 ? (
            <Empty>No electric networks.</Empty>
          ) : (
            <Panel title="Networks" icon={<Zap className="size-4 text-amber-500" />}>
              <NetworksTable networks={networks} />
            </Panel>
          )}
        </>
      )}
    </>
  )
}
