import { AxisBottom, AxisLeft } from '@visx/axis'
import { localPoint } from '@visx/event'
import { GridRows } from '@visx/grid'
import { scaleLinear } from '@visx/scale'
import { AreaStack, Line, LinePath } from '@visx/shape'
import { TooltipWithBounds, useTooltip } from '@visx/tooltip'
import { clsx } from 'clsx/lite'
import { useCallback, useMemo, useState, type PointerEvent } from 'react'

import { pretty } from '@/api.ts'
import { Icon, Responsive } from '@/components.tsx'

// Categorical palette, dark mode, in its validated order (dataviz reference palette; all six checks pass on the
// neutral-950 chart surface). Slots are handed out by entity, never by rank. A ninth series folds into "other".
const SERIES_COLORS = [
  '#338ced',
  '#e76624',
  '#00a888',
  '#d28e05',
  '#e24d8b',
  '#0aac23',
  '#9887ef',
  '#eb6263',
]
// Folded "other" series: neutral, so it never reads as a ninth category.
const OTHER_COLOR = '#6b6b6b'
// Chart chrome: hairline grid and axis inks from the reference palette (dark).
const GRID_COLOR = '#303030'
const AXIS_COLOR = '#474747'
const TICK_COLOR = '#9c9c9c'
const SURFACE_COLOR = '#0a0a0a'

export type ChartSeries = { key: string; values: number[] }

/** Drops the slots of keys no longer shown and gives each new key the first free slot. */
function assignSlots(previous: Map<string, number>, keys: string[]) {
  const slots = new Map([...previous].filter(([key]) => keys.includes(key)))
  for (const key of keys) {
    if (key === 'other' || slots.has(key)) continue
    const used = new Set(slots.values())
    const free = SERIES_COLORS.findIndex((_, slot) => !used.has(slot))
    if (free >= 0) slots.set(key, free)
  }
  return slots
}

/**
 * Keeps each series' color while the set of series changes: a name keeps its slot as long as it stays on screen,
 * and new names take the first free slot.
 */
export function useSeriesColors(keys: string[]): (key: string) => string {
  const signature = keys.join('|')
  const [assigned, setAssigned] = useState({ signature: '', slots: new Map<string, number>() })
  let { slots } = assigned
  // Reassigning during render (not in an effect) keeps the first paint of a new key set in the right colors.
  if (assigned.signature !== signature) {
    slots = assignSlots(slots, keys)
    setAssigned({ signature, slots })
  }
  return useCallback(
    (key: string) => {
      const slot = slots.get(key)
      return slot === undefined ? OTHER_COLOR : (SERIES_COLORS[slot] ?? OTHER_COLOR)
    },
    [slots]
  )
}

/** Seconds before the save as a short axis label: "now", "-45s", "-10m", "-5h". */
export function agoLabel(seconds: number) {
  if (seconds < 0.5) return 'now'
  if (seconds < 120) return `-${Math.round(seconds)}s`
  if (seconds < 7200) return `-${Math.round(seconds / 60)}m`
  return `-${Math.round(seconds / 3600)}h`
}

// Tick spacings that read as round times, in seconds.
const TICK_STEPS = [
  1, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 18000, 36000, 86400, 172800, 360000,
]

/** Sample indexes that fall on round times before the save ("now", -10m, -20m...), at most `maxTicks`. */
function timeTicks(points: number, sampleSeconds: number, maxTicks: number) {
  const total = (points - 1) * sampleSeconds
  const step = TICK_STEPS.find((candidate) => total / candidate <= maxTicks) ?? total
  const ticks: number[] = []
  for (let seconds = 0; seconds <= total + 1e-6; seconds += step)
    ticks.push(points - 1 - seconds / sampleSeconds)
  return ticks
}

function agoText(seconds: number) {
  return seconds < 0.5 ? 'At save' : `${agoLabel(seconds).slice(1)} before save`
}

export function ChartLegend({
  keys,
  color,
  variant,
}: {
  keys: string[]
  color: (key: string) => string
  variant: 'line' | 'area'
}) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-neutral-300">
      {keys.map((key) => (
        <li key={key} className="inline-flex items-center gap-1.5">
          <svg viewBox="0 0 12 12" className="size-3" aria-hidden>
            {variant === 'line' ? (
              <line
                x1={0}
                y1={6}
                x2={12}
                y2={6}
                stroke={color(key)}
                strokeWidth={2}
                strokeLinecap="round"
              />
            ) : (
              <rect width={12} height={12} rx={2} fill={color(key)} />
            )}
          </svg>
          {key !== 'other' && <Icon name={key} className="size-4" />}
          {pretty(key)}
        </li>
      ))}
    </ul>
  )
}

type ChartProps = {
  series: ChartSeries[]
  sampleSeconds: number
  color: (key: string) => string
  format: (value: number) => string
  /** Lines compare series; stacked areas show parts of a whole (eg. power by source). */
  variant: 'line' | 'area'
  height?: number
  label: string
}

const MARGIN = { top: 12, right: 16, bottom: 28, left: 64 }

function Plot({
  series,
  sampleSeconds,
  color,
  format,
  variant,
  height = 260,
  width,
  label,
}: ChartProps & { width: number }) {
  const points = series[0]?.values.length ?? 0
  const innerWidth = width - MARGIN.left - MARGIN.right
  const innerHeight = height - MARGIN.top - MARGIN.bottom
  const keys = series.map((entry) => entry.key)
  const rows = useMemo(
    () =>
      Array.from(
        { length: points },
        (_, index) =>
          Object.fromEntries([
            ['index', index],
            ...series.map((entry) => [entry.key, entry.values[index] ?? 0]),
          ]) as Record<string, number>
      ),
    [series, points]
  )
  const max = Math.max(
    1,
    ...(variant === 'area'
      ? rows.map((row) => keys.reduce((sum, key) => sum + (row[key] ?? 0), 0))
      : series.flatMap((entry) => entry.values))
  )
  const xScale = scaleLinear({ domain: [0, Math.max(1, points - 1)], range: [0, innerWidth] })
  const yScale = scaleLinear({ domain: [0, max], range: [innerHeight, 0], nice: true })
  const secondsAgo = (index: number) => (points - 1 - index) * sampleSeconds
  const { tooltipData, tooltipLeft, tooltipTop, showTooltip, hideTooltip } = useTooltip<number>()

  const onPointerMove = (event: PointerEvent<SVGRectElement>) => {
    const point = localPoint(event)
    if (!point) return
    const index = Math.max(
      0,
      Math.min(points - 1, Math.round(xScale.invert(point.x - MARGIN.left)))
    )
    showTooltip({
      tooltipData: index,
      tooltipLeft: xScale(index) + MARGIN.left,
      tooltipTop: point.y,
    })
  }

  const hovered = tooltipData === undefined ? null : rows[tooltipData]

  return (
    <div className="relative">
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={label}
        className="rounded-sm bg-neutral-950 shadow-inner shadow-black"
      >
        <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
          <GridRows
            scale={yScale}
            width={innerWidth}
            numTicks={4}
            stroke={GRID_COLOR}
            strokeWidth={1}
          />
          {variant === 'area' ? (
            <AreaStack<Record<string, number>, string>
              keys={keys}
              data={rows}
              x={(datum) => xScale(datum.data.index ?? 0)}
              y0={(datum) => yScale(datum[0])}
              y1={(datum) => yScale(datum[1])}
            >
              {({ stacks, path }) =>
                stacks.map((stack) => (
                  // The surface-colored stroke is the 2px gap that separates stacked fills.
                  <path
                    key={stack.key}
                    d={path(stack) ?? ''}
                    fill={color(stack.key)}
                    fillOpacity={0.85}
                    stroke={SURFACE_COLOR}
                    strokeWidth={1}
                  />
                ))
              }
            </AreaStack>
          ) : (
            series.map((entry) => (
              <LinePath
                key={entry.key}
                data={entry.values}
                x={(_, index) => xScale(index)}
                y={(value) => yScale(value)}
                stroke={color(entry.key)}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))
          )}
          <AxisLeft
            scale={yScale}
            numTicks={4}
            tickFormat={(value) => format(Number(value))}
            stroke={AXIS_COLOR}
            hideTicks
            hideAxisLine
            tickLabelProps={{ fill: TICK_COLOR, fontSize: 11, className: 'tabular-nums' }}
          />
          <AxisBottom
            top={innerHeight}
            scale={xScale}
            tickValues={timeTicks(points, sampleSeconds, Math.max(2, Math.floor(innerWidth / 90)))}
            tickFormat={(value) => agoLabel(secondsAgo(Number(value)))}
            stroke={AXIS_COLOR}
            tickStroke={AXIS_COLOR}
            tickLabelProps={{ fill: TICK_COLOR, fontSize: 11 }}
          />
          {hovered && tooltipData !== undefined && (
            <g className="pointer-events-none">
              <Line
                from={{ x: xScale(tooltipData), y: 0 }}
                to={{ x: xScale(tooltipData), y: innerHeight }}
                stroke={TICK_COLOR}
                strokeWidth={1}
              />
              {variant === 'line' &&
                series.map((entry) => (
                  <circle
                    key={entry.key}
                    cx={xScale(tooltipData)}
                    cy={yScale(hovered[entry.key] ?? 0)}
                    r={4}
                    fill={color(entry.key)}
                    stroke={SURFACE_COLOR}
                    strokeWidth={2}
                  />
                ))}
            </g>
          )}
          {/* Hit area covers the whole plot: the crosshair finds the time, the reader never has to land on a line. */}
          <rect
            width={innerWidth}
            height={innerHeight}
            fill="transparent"
            onPointerMove={onPointerMove}
            onPointerLeave={hideTooltip}
          />
        </g>
      </svg>
      {hovered && tooltipData !== undefined && (
        <TooltipWithBounds
          left={tooltipLeft}
          top={tooltipTop}
          unstyled
          className="pointer-events-none absolute z-10 rounded-sm border border-neutral-700 bg-neutral-900/95 px-3 py-2 text-xs shadow-lg shadow-black"
        >
          <div className="mb-1.5 text-neutral-400">{agoText(secondsAgo(tooltipData))}</div>
          <ul className="flex flex-col gap-1">
            {[...keys]
              .sort((a, b) => (hovered[b] ?? 0) - (hovered[a] ?? 0))
              .map((key) => (
                <li key={key} className="flex items-center gap-2">
                  <svg viewBox="0 0 12 2" className="h-0.5 w-3" aria-hidden>
                    <line x1={0} y1={1} x2={12} y2={1} stroke={color(key)} strokeWidth={2} />
                  </svg>
                  <span className="font-semibold text-neutral-100 tabular-nums">
                    {format(hovered[key] ?? 0)}
                  </span>
                  <span className="text-neutral-400">{pretty(key)}</span>
                </li>
              ))}
          </ul>
        </TooltipWithBounds>
      )}
    </div>
  )
}

/** Time series chart that fills its container's width. */
export function TimeChart(props: ChartProps & { loading?: boolean }) {
  return (
    <div className={clsx('transition-opacity', props.loading && 'opacity-50')}>
      <Responsive>{(width) => <Plot {...props} width={width} />}</Responsive>
    </div>
  )
}
