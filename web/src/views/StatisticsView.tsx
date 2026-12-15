import { clsx } from 'clsx/lite'
import { Factory, Plus, X, Zap } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import {
  asArray,
  HISTORY_WINDOWS,
  type HistoryWindow,
  type ItemHistory,
  type PowerHistory,
  type PowerSeries,
} from '../../../src/shared/types.ts'
import { fmt, fmtWatts, pretty, useItemHistory, usePowerHistory, type Options } from '../api.ts'
import { ChartLegend, TimeChart, useSeriesColors } from '../charts.tsx'
import {
  Button,
  Empty,
  ErrorText,
  Input,
  Named,
  PageHeader,
  Panel,
  Select,
  Table,
  Td,
  Th,
} from '../components.tsx'

const MAX_SERIES = 8
const average = (values: number[]) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0
const perMinute = (value: number) => `${fmt(value)}/min`

export function WindowPicker({
  value,
  onChange,
}: {
  value: HistoryWindow
  onChange: (window: HistoryWindow) => void
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Time window"
      className="inline-flex overflow-hidden rounded-sm border border-neutral-700 bg-neutral-950"
    >
      {HISTORY_WINDOWS.map((window) => (
        <button
          key={window}
          type="button"
          role="radio"
          aria-checked={value === window}
          onClick={() => onChange(window)}
          className={clsx(
            'cursor-pointer px-3 py-1.5 text-xs font-semibold tabular-nums transition hover:transition-none',
            value === window
              ? 'bg-amber-500 text-neutral-950'
              : 'text-neutral-300 hover:bg-neutral-800'
          )}
        >
          {window}
        </button>
      ))}
    </div>
  )
}

function ItemCharts({
  history,
  loading,
  compact,
}: {
  history: ItemHistory
  loading: boolean
  compact?: boolean
}) {
  const series = asArray(history.series)
  const color = useSeriesColors(series.map((entry) => entry.name))
  const keys = series.map((entry) => entry.name)
  if (!series.length) return <Empty>No production in this window.</Empty>
  return (
    <>
      <div className="mb-3">
        <ChartLegend keys={keys} color={color} variant="line" />
      </div>
      <div className={clsx('grid gap-4', !compact && 'xl:grid-cols-2')}>
        <div>
          <h4 className="mb-2 text-xs text-neutral-400">Produced per minute</h4>
          <TimeChart
            label="Produced per minute"
            variant="line"
            series={series.map((entry) => ({ key: entry.name, values: entry.produced }))}
            sampleSeconds={history.sample_seconds}
            color={color}
            format={fmt}
            loading={loading}
          />
        </div>
        {!compact && (
          <div>
            <h4 className="mb-2 text-xs text-neutral-400">Consumed per minute</h4>
            <TimeChart
              label="Consumed per minute"
              variant="line"
              series={series.map((entry) => ({ key: entry.name, values: entry.consumed }))}
              sampleSeconds={history.sample_seconds}
              color={color}
              format={fmt}
              loading={loading}
            />
          </div>
        )}
      </div>
      {!compact && (
        <div className="mt-4">
          <Table>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th numeric>Produced (avg)</Th>
                <Th numeric>Consumed (avg)</Th>
                <Th numeric>Net</Th>
              </tr>
            </thead>
            <tbody>
              {series.map((entry) => {
                const net = average(entry.produced) - average(entry.consumed)
                return (
                  <tr key={entry.name}>
                    <Td>
                      <Named name={entry.name} />
                    </Td>
                    <Td numeric>{perMinute(average(entry.produced))}</Td>
                    <Td numeric>{perMinute(average(entry.consumed))}</Td>
                    <Td numeric className={net < 0 ? 'text-rose-400' : 'text-neutral-300'}>
                      {(net > 0 ? '+' : '') + perMinute(net)}
                    </Td>
                  </tr>
                )
              })}
            </tbody>
          </Table>
        </div>
      )}
    </>
  )
}

/** Production and consumption over time. `names` null means "top items by production". */
export function ItemTrendPanel({
  window,
  names,
  onNamesChange,
  options,
  compact,
  reloads = 0,
}: {
  window: HistoryWindow
  names: string[] | null
  onNamesChange?: (names: string[] | null) => void
  options?: Options | null
  compact?: boolean
  reloads?: number
}) {
  const { data, error, loading } = useItemHistory(window, names, reloads)
  const [draft, setDraft] = useState('')
  const shown = data ? asArray(data.series).map((entry) => entry.name) : []

  const add = (event: FormEvent) => {
    event.preventDefault()
    const name = draft.trim()
    if (!name || shown.includes(name) || !onNamesChange) return
    onNamesChange([...shown, name].slice(-MAX_SERIES))
    setDraft('')
  }
  const remove = (name: string) => onNamesChange?.(shown.filter((other) => other !== name))

  return (
    <Panel
      title={compact ? 'Production trend' : 'Items and fluids'}
      icon={<Factory className="size-4 text-amber-500" />}
    >
      {onNamesChange && (
        <form onSubmit={add} className="mb-4 flex flex-wrap items-center gap-2">
          {shown.map((name) => (
            <span
              key={name}
              className="inline-flex items-center gap-1.5 rounded-sm bg-neutral-900 py-1 pr-1 pl-2 text-xs ring-1 ring-neutral-700"
            >
              <Named name={name} />
              <button
                type="button"
                onClick={() => remove(name)}
                aria-label={`Remove ${pretty(name)}`}
                className="cursor-pointer rounded-xs p-0.5 text-neutral-500 transition hover:bg-neutral-700 hover:text-neutral-100 hover:transition-none"
              >
                <X className="size-3.5" />
              </button>
            </span>
          ))}
          {shown.length < MAX_SERIES && (
            <>
              <Input
                list="history-items"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Add item or fluid"
                className="w-48"
              />
              <Button type="submit" disabled={!draft.trim()} className="px-2">
                <Plus className="size-4" />
              </Button>
            </>
          )}
          {names && (
            <button
              type="button"
              onClick={() => onNamesChange(null)}
              className="cursor-pointer text-xs text-neutral-400 underline-offset-2 transition hover:text-amber-400 hover:underline hover:transition-none"
            >
              Reset to top items
            </button>
          )}
          <datalist id="history-items">
            {options?.items.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </form>
      )}
      <ErrorText error={error} />
      {data ? (
        <ItemCharts history={data} loading={loading} compact={compact} />
      ) : (
        <Empty>{loading ? 'Loading statistics...' : 'No data.'}</Empty>
      )}
    </Panel>
  )
}

function PowerTable({ rows }: { rows: PowerSeries[] }) {
  return (
    <Table>
      <tbody>
        {rows.map((row) => (
          <tr key={row.name}>
            <Td>
              {row.name === 'other' ? (
                <span title={row.includes?.map(pretty).join(', ')}>
                  Other ({row.includes?.length})
                </span>
              ) : (
                <Named name={row.name} />
              )}
            </Td>
            <Td numeric>{fmtWatts(row.average_watts)}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

function PowerCharts({
  history,
  loading,
  compact,
}: {
  history: PowerHistory
  loading: boolean
  compact?: boolean
}) {
  const producers = asArray(history.producers).filter(
    (row) => row.average_watts > 0 || row.watts.some((value) => value > 0)
  )
  const consumers = asArray(history.consumers)
  const keys = [...new Set([...producers, ...consumers].map((row) => row.name))]
  const color = useSeriesColors(keys)
  const toSeries = (rows: PowerSeries[]) =>
    rows.map((row) => ({ key: row.name, values: row.watts }))
  return (
    <div className={clsx('grid gap-4', !compact && 'xl:grid-cols-2')}>
      <div>
        <h4 className="mb-2 text-xs text-neutral-400">Generation by source</h4>
        <div className="mb-3">
          <ChartLegend keys={producers.map((row) => row.name)} color={color} variant="area" />
        </div>
        <TimeChart
          label="Generation by source"
          variant="area"
          series={toSeries(producers)}
          sampleSeconds={history.sample_seconds}
          color={color}
          format={fmtWatts}
          loading={loading}
        />
        {!compact && (
          <div className="mt-3">
            <PowerTable rows={producers} />
          </div>
        )}
      </div>
      {!compact && (
        <div>
          <h4 className="mb-2 text-xs text-neutral-400">Consumption by machine type</h4>
          <div className="mb-3">
            <ChartLegend keys={consumers.map((row) => row.name)} color={color} variant="area" />
          </div>
          <TimeChart
            label="Consumption by machine type"
            variant="area"
            series={toSeries(consumers)}
            sampleSeconds={history.sample_seconds}
            color={color}
            format={fmtWatts}
            loading={loading}
          />
          <div className="mt-3">
            <PowerTable rows={consumers} />
          </div>
        </div>
      )}
    </div>
  )
}

/** Electricity over time on one surface's main network. `surface` null means the player's surface. */
export function PowerTrendPanel({
  window,
  surface,
  onSurfaceChange,
  options,
  compact,
  reloads = 0,
}: {
  window: HistoryWindow
  surface: string | null
  onSurfaceChange?: (surface: string | null) => void
  options?: Options | null
  compact?: boolean
  reloads?: number
}) {
  const { data, error, loading } = usePowerHistory(window, surface, reloads)
  return (
    <Panel
      title={data ? `Electricity on ${pretty(data.surface)}` : 'Electricity'}
      icon={<Zap className="size-4 text-amber-500" />}
      actions={
        onSurfaceChange && (
          <Select
            value={surface ?? ''}
            onChange={(event) => onSurfaceChange(event.target.value || null)}
          >
            <option value="">My current surface</option>
            {options?.surfaces.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
        )
      }
    >
      <ErrorText error={error} />
      {data ? (
        <PowerCharts history={data} loading={loading} compact={compact} />
      ) : (
        <Empty>{loading ? 'Loading statistics...' : 'No data.'}</Empty>
      )}
    </Panel>
  )
}

export function StatisticsView({ options, reloads }: { options: Options | null; reloads: number }) {
  const [window, setWindow] = useState<HistoryWindow>('1h')
  const [names, setNames] = useState<string[] | null>(null)
  const [surface, setSurface] = useState<string | null>(null)
  return (
    <>
      <PageHeader
        title="Statistics"
        description="Production and electricity over time, from the same history as the in-game statistics windows."
      />
      <div className="mb-5">
        <WindowPicker value={window} onChange={setWindow} />
      </div>
      <ItemTrendPanel
        window={window}
        names={names}
        onNamesChange={setNames}
        options={options}
        reloads={reloads}
      />
      <PowerTrendPanel
        window={window}
        surface={surface}
        onSurfaceChange={setSurface}
        options={options}
        reloads={reloads}
      />
    </>
  )
}
