import {
  statusCategory,
  type ItemCount,
  type PowerNetwork,
  type PowerWarningKind,
  type ScheduleStop,
} from '@shared/types.ts'
import {
  createColumnHelper,
  createSortedRowModel,
  metaHelper,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
  type ColumnDef,
  type RowData,
  type SortingState,
} from '@tanstack/react-table'
import { useParentSize } from '@visx/responsive'
import { Zoom } from '@visx/zoom'
import { clsx } from 'clsx/lite'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import {
  Fragment,
  useState,
  type ButtonHTMLAttributes,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react'

import { api, fmt, pretty, withQuality } from '@/api.ts'

type Category = ReturnType<typeof statusCategory>

// Status category -> color, used by every view (legend, status bars, map tiles).
export const STATUS: Record<Category, { label: string; fill: string; stroke: string; bg: string }> =
  {
    working: {
      label: 'Working',
      fill: 'fill-emerald-500',
      stroke: 'stroke-emerald-500',
      bg: 'bg-emerald-500',
    },
    starved: {
      label: 'Starved for input',
      fill: 'fill-amber-400',
      stroke: 'stroke-amber-400',
      bg: 'bg-amber-400',
    },
    blocked: {
      label: 'Output blocked',
      fill: 'fill-rose-500',
      stroke: 'stroke-rose-500',
      bg: 'bg-rose-500',
    },
    power: {
      label: 'Power or fuel',
      fill: 'fill-violet-500',
      stroke: 'stroke-violet-500',
      bg: 'bg-violet-500',
    },
    idle: {
      label: 'Idle / other',
      fill: 'fill-neutral-500',
      stroke: 'stroke-neutral-500',
      bg: 'bg-neutral-500',
    },
  }
const CATEGORIES = Object.keys(STATUS) as Category[]

/** "fluid:water@rare" -> { name: "water", quality: "rare" } */
function parseSignal(signal: string) {
  const [withoutQuality = '', quality] = signal.split('@')
  return { name: withoutQuality.slice(withoutQuality.indexOf(':') + 1), quality }
}

/** In-game icon served from the local Factorio install. Renders nothing if the game has no icon for it. */
export function Icon({
  name,
  technology,
  achievement,
  className,
}: {
  name: string
  technology?: boolean
  achievement?: boolean
  className?: string
}) {
  const { name: base, quality } = parseSignal(name)
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return (
    <span
      className={clsx('relative inline-block size-6 shrink-0', className)}
      title={
        quality && quality !== 'normal' ? `${pretty(base)} (${pretty(quality)})` : pretty(base)
      }
    >
      {/* Icon files hold mipmaps side by side; cover + left keeps only the full-size one. */}
      <img
        src={
          technology
            ? `/icons/technology/${base}.png`
            : achievement
              ? `/icons/achievement/${base}.png`
              : `/icons/${base}.png`
        }
        alt=""
        loading="lazy"
        onError={() => setFailed(true)}
        className="size-full object-cover object-left"
      />
      {quality && quality !== 'normal' && (
        <img
          src={`/icons/quality-${quality}.png`}
          alt=""
          className="absolute bottom-0 left-0 size-1/2 object-cover object-left"
        />
      )}
    </span>
  )
}

/** In-game icon inside an SVG chart, centered on (x, y). Slice + xMin keeps only the full-size mipmap. */
export function SvgIcon({
  name,
  x,
  y,
  size,
}: {
  name: string
  x: number
  y: number
  size: number
}) {
  return (
    <image
      href={`/icons/${parseSignal(name).name}.png`}
      x={x - size / 2}
      y={y - size / 2}
      width={size}
      height={size}
      preserveAspectRatio="xMinYMid slice"
      className="pointer-events-none"
    />
  )
}

/** Icon in a dark inset square, like an inventory slot. */
export function Slot({
  name,
  count,
  technology,
}: {
  name: string
  count?: ReactNode
  technology?: boolean
}) {
  return (
    <span className="relative inline-flex size-10 shrink-0 items-center justify-center rounded-sm bg-neutral-950 shadow-inner ring-1 shadow-black ring-neutral-700">
      <Icon name={name} technology={technology} className="size-8" />
      {count !== undefined && (
        <span className="absolute right-0.5 bottom-0 text-xs font-semibold text-white tabular-nums text-shadow-black text-shadow-sm">
          {count}
        </span>
      )}
    </span>
  )
}

/** Icon followed by its readable name. A `name@quality` id reads "Name (quality)". */
export function Named({ name, className }: { name: string; className?: string }) {
  const [base = name, quality] = name.split('@')
  return (
    <span className={clsx('inline-flex items-center gap-2', className)}>
      <Icon name={name} className="size-5" />
      {quality ? `${pretty(base)} (${pretty(quality)})` : pretty(base)}
    </span>
  )
}

/** Renders Factorio rich text tags ("[item=thruster] Ferry") as icons. */
export function RichText({ text }: { text: string }) {
  const parts = text.split(/\[[a-z-]+=([a-z0-9-]+)\]/)
  return (
    <span className="inline-flex items-center gap-1">
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <Icon key={i} name={part} className="size-5" />
        ) : (
          <Fragment key={i}>{part}</Fragment>
        )
      )}
    </span>
  )
}

/** A surface as players know it: a platform by its own name, anything else by its planet or surface name. */
export function SurfaceName({ name, platform }: { name: string; platform?: string | undefined }) {
  return platform ? <RichText text={platform} /> : pretty(name)
}

/** Schedule stops with their wait conditions, current stop highlighted. `planetIcons` shows stations as planets with icons. */
export function ScheduleList({
  stops,
  interrupts,
  planetIcons,
}: {
  stops: ScheduleStop[]
  interrupts: string[]
  planetIcons?: boolean
}) {
  return (
    <>
      {stops.length === 0 ? (
        <p className="text-neutral-400">No schedule.</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {stops.map((stop, i) => (
            <li
              key={i}
              className={clsx(
                'flex flex-wrap items-center gap-3 rounded-sm px-2 py-1',
                stop.current && 'bg-neutral-800 ring-1 ring-amber-500/60'
              )}
            >
              {planetIcons ? <Named name={stop.station} /> : <RichText text={stop.station} />}
              <span className="text-xs text-neutral-400">{stop.wait}</span>
              {stop.current && <Chip>current</Chip>}
              {stop.temporary && <Chip>temporary</Chip>}
            </li>
          ))}
        </ol>
      )}
      {interrupts.length > 0 && (
        <p className="mt-3 text-xs text-neutral-400">Interrupts: {interrupts.join(', ')}</p>
      )}
    </>
  )
}

export function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="mr-1 mb-1 inline-flex items-center gap-1.5 rounded-sm bg-neutral-900 px-1.5 py-0.5 text-xs ring-1 ring-neutral-700">
      {children}
    </span>
  )
}

export function ItemChips({ items }: { items: ItemCount[] }) {
  return items.map((item) => (
    <Chip key={withQuality(item.name, item.quality)}>
      <Icon name={withQuality(item.name, item.quality)} className="size-4" /> {fmt(item.count)}
    </Chip>
  ))
}

/** Colored square followed by a label, like the status legend. */
export function Dot({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <i className={clsx('size-2.5 rounded-xs', color)} /> {children}
    </span>
  )
}

export function Legend() {
  return (
    <div className="flex flex-wrap gap-4 text-xs text-neutral-400">
      {CATEGORIES.map((category) => (
        <Dot key={category} color={STATUS[category].bg}>
          {STATUS[category].label}
        </Dot>
      ))}
    </div>
  )
}

export type BarPart = { key: string; value: number; className: string }

/** Parts laid end to end as shares of their total, with `title` as the hover text. */
export function StackedBar({
  parts,
  title,
  className,
}: {
  parts: BarPart[]
  title: string
  className?: string
}) {
  const total = parts.reduce((sum, part) => sum + part.value, 0)
  const widths = parts.map((part) => (total > 0 ? (part.value / total) * 100 : 0))
  return (
    <svg
      viewBox="0 0 100 1"
      preserveAspectRatio="none"
      className={clsx('h-2.5 overflow-hidden rounded-xs bg-neutral-900', className)}
    >
      <title>{title}</title>
      {parts.map((part, i) => (
        <rect
          key={part.key}
          x={widths.slice(0, i).reduce((sum, width) => sum + width, 0)}
          width={widths[i]}
          height={1}
          className={part.className}
        />
      ))}
    </svg>
  )
}

/** Share of machines in each status category, as a stacked bar. */
export function StatusBar({ status }: { status: Record<string, number> }) {
  const totals = new Map<Category, number>()
  for (const [name, count] of Object.entries(status)) {
    const category = statusCategory(name)
    totals.set(category, (totals.get(category) ?? 0) + count)
  }
  return (
    <StackedBar
      className="w-32"
      title={Object.entries(status)
        .map(([name, count]) => `${name}: ${count}`)
        .join('\n')}
      parts={CATEGORIES.map((category) => ({
        key: category,
        value: totals.get(category) ?? 0,
        className: STATUS[category].fill,
      }))}
    />
  )
}

/** A `[gps=...]` string; click to copy, then paste into Factorio chat to ping the spot. */
export function Gps({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    await navigator.clipboard.writeText(value)
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }
  return (
    <button
      type="button"
      onClick={copy}
      title="Copy, then paste into Factorio chat"
      className="cursor-copy font-mono text-xs text-neutral-400 transition hover:text-amber-400 hover:transition-none"
    >
      {copied ? 'copied' : value}
    </button>
  )
}

/** Horizontal bar filled to `value` (0 to 1). `className` sets the fill color, eg. `fill-emerald-500`. */
export function Meter({ value, className }: { value: number; className: string }) {
  const percent = Math.max(0, Math.min(1, value)) * 100
  return (
    <svg
      role="progressbar"
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      viewBox="0 0 100 1"
      preserveAspectRatio="none"
      className="h-2 w-full overflow-hidden rounded-xs bg-neutral-950"
    >
      <rect width={percent} height={1} className={className} />
    </svg>
  )
}

export const hasWarning = (network: PowerNetwork, kind: PowerWarningKind) =>
  network.warnings.some((warning) => warning.kind === kind)

/** Fill color for a power network's load `Meter`. */
export function loadFill(network: PowerNetwork) {
  if (hasWarning(network, 'overloaded') || (network.load ?? 0) >= 1) return 'fill-rose-500'
  if (hasWarning(network, 'near_capacity')) return 'fill-amber-500'
  return 'fill-emerald-500'
}

export function Stat({
  label,
  value,
  detail,
  icon,
}: {
  label: ReactNode
  value: ReactNode
  detail?: string
  icon?: string
}) {
  return (
    <div className="flex min-w-40 items-center gap-3 rounded-md border border-neutral-700 border-t-neutral-600 bg-neutral-800 px-4 py-3 shadow-md shadow-black/40">
      {icon && <Slot name={icon} />}
      <div>
        <div className="text-xs text-neutral-400">{label}</div>
        <div className="font-display text-2xl leading-tight font-bold">{value}</div>
        {detail && <div className="text-xs text-neutral-400">{detail}</div>}
      </div>
    </div>
  )
}

export function Panel({
  title,
  icon,
  actions,
  children,
  className,
}: {
  title?: ReactNode
  icon?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      className={clsx(
        'mb-4 rounded-md border border-neutral-700 border-t-neutral-600 bg-neutral-800 p-4 shadow-lg shadow-black/40',
        className
      )}
    >
      {title && (
        <header className="mb-3 flex items-center gap-2">
          {icon}
          <h3 className="font-display text-base font-semibold tracking-wide">{title}</h3>
          <div className="ml-auto">{actions}</div>
        </header>
      )}
      {children}
    </section>
  )
}

export function PageHeader({
  title,
  description,
  children,
}: {
  title: string
  description: string
  children?: ReactNode
}) {
  return (
    <header className="mb-5 flex flex-wrap items-end gap-4">
      <div>
        <h2 className="font-display text-3xl font-bold">{title}</h2>
        <p className="text-neutral-400">{description}</p>
      </div>
      <div className="ml-auto">{children}</div>
    </header>
  )
}

export function Field({
  label,
  children,
  className,
}: {
  label: string
  children: ReactNode
  className?: string
}) {
  return (
    <label className={clsx('flex flex-col gap-1 text-xs text-neutral-400', className)}>
      {label}
      {children}
    </label>
  )
}

export function Button({ className, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={clsx(
        'inline-flex cursor-pointer items-center gap-1.5 rounded-sm bg-amber-500 px-4 py-1.5 font-semibold text-neutral-950 shadow-md shadow-black/40 transition hover:bg-amber-400 hover:transition-none active:translate-y-px disabled:cursor-default disabled:opacity-50',
        className
      )}
    />
  )
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={clsx(
        'rounded-sm border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-sm text-neutral-100 shadow-inner shadow-black outline-none focus:border-amber-500',
        className
      )}
    />
  )
}

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={clsx(
        'rounded-sm border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-sm text-neutral-100 shadow-inner shadow-black outline-none focus:border-amber-500',
        className
      )}
    />
  )
}

/** Posts a query to the dashboard API. The result arrives through `useServerEvents`, same as agent queries. */
export function useQuery(path: string) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = (body: unknown) => (event?: FormEvent) => {
    event?.preventDefault()
    setBusy(true)
    setError(null)
    api(path, body)
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false))
  }
  return { busy, error, run }
}

export function ErrorText({ error }: { error: string | null }) {
  return error ? <p className="mb-4 text-rose-400">{error}</p> : null
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-10 text-neutral-400">{children}</p>
}

export function Updated({ at }: { at: number }) {
  return (
    <p className="mb-3 text-xs text-neutral-400">Updated {new Date(at).toLocaleTimeString()}</p>
  )
}

/** Renders a chart at the container's width; the chart sets its own height. */
export function Responsive({ children }: { children: (width: number) => ReactNode }) {
  const { parentRef, width } = useParentSize({ debounceTime: 50, ignoreDimensions: 'height' })
  return <div ref={parentRef}>{width > 0 && children(width)}</div>
}

export type MapProjection = {
  toX: (x: number) => number
  toY: (y: number) => number
  scale: number
}

/** Pannable, zoomable map of a circular area. `children` draw with `toX`/`toY` and `scale` (pixels per tile). */
export function MapCanvas({
  center,
  radius,
  width,
  height = 640,
  children,
}: {
  center: { x: number; y: number }
  radius: number
  width: number
  height?: number
  children: (projection: MapProjection) => ReactNode
}) {
  // Fit the search circle into the view; one world tile becomes `scale` pixels.
  const scale = Math.min(width, height) / (radius * 2)
  const toX = (x: number) => (x - center.x) * scale + width / 2
  const toY = (y: number) => (y - center.y) * scale + height / 2
  return (
    <Zoom<SVGSVGElement>
      width={width}
      height={height}
      scaleXMin={0.5}
      scaleXMax={12}
      scaleYMin={0.5}
      scaleYMax={12}
    >
      {(zoom) => (
        <svg
          width={width}
          height={height}
          ref={zoom.containerRef}
          className={clsx(
            'touch-none rounded-sm bg-neutral-950 shadow-inner shadow-black',
            zoom.isDragging ? 'cursor-grabbing' : 'cursor-grab'
          )}
          onPointerDown={zoom.dragStart}
          onPointerMove={zoom.dragMove}
          onPointerUp={zoom.dragEnd}
          onPointerLeave={zoom.dragEnd}
          onDoubleClick={zoom.reset}
        >
          <g transform={zoom.toString()}>{children({ toX, toY, scale })}</g>
        </svg>
      )}
    </Zoom>
  )
}

export function Table({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">{children}</table>
    </div>
  )
}

const dataTableFeatures = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns,
  columnMeta: metaHelper<{ numeric?: boolean }>(),
})

type DataTableFeatures = typeof dataTableFeatures

/** Column helper for `DataTable`. Define columns at module scope so the table doesn't rebuild them every render. */
export const columnHelper = <TData extends RowData>() =>
  createColumnHelper<DataTableFeatures, TData>()

const SORT_ICONS = { asc: ArrowUp, desc: ArrowDown, none: ArrowUpDown }

/** A `Table` whose headers sort the rows when clicked. Numbers sort high to low first. */
export function DataTable<TData extends RowData>({
  columns,
  data,
  sorting,
}: {
  columns: ColumnDef<DataTableFeatures, TData, unknown>[]
  data: TData[]
  sorting?: SortingState
}) {
  const table = useTable({
    features: dataTableFeatures,
    columns,
    data,
    initialState: { sorting: sorting ?? [] },
  })
  return (
    <Table>
      <thead>
        {table.getHeaderGroups().map((group) => (
          <tr key={group.id}>
            {group.headers.map((header) => {
              const { column } = header
              const numeric = column.columnDef.meta?.numeric
              const sorted = column.getIsSorted()
              const SortIcon = SORT_ICONS[sorted || 'none']
              return (
                <Th
                  key={header.id}
                  numeric={numeric}
                  ariaSort={sorted ? (sorted === 'asc' ? 'ascending' : 'descending') : undefined}
                >
                  {column.getCanSort() ? (
                    <button
                      type="button"
                      onClick={column.getToggleSortingHandler()}
                      className={clsx(
                        'group inline-flex cursor-pointer items-center gap-1 transition hover:text-neutral-100 hover:transition-none',
                        numeric && 'flex-row-reverse',
                        sorted && 'text-amber-400'
                      )}
                    >
                      <table.FlexRender header={header} />
                      <SortIcon
                        className={clsx(
                          'size-3.5 transition-opacity group-hover:transition-none',
                          !sorted &&
                            'opacity-0 group-hover:opacity-60 group-focus-visible:opacity-60'
                        )}
                      />
                    </button>
                  ) : (
                    <table.FlexRender header={header} />
                  )}
                </Th>
              )
            })}
          </tr>
        ))}
      </thead>
      <tbody>
        {table.getRowModel().rows.map((row) => (
          <tr key={row.id}>
            {row.getAllCells().map((cell) => (
              <Td key={cell.id} numeric={cell.column.columnDef.meta?.numeric}>
                <table.FlexRender cell={cell} />
              </Td>
            ))}
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

export function Th({
  children,
  numeric,
  className,
  ariaSort,
}: {
  children?: ReactNode
  numeric?: boolean
  className?: string
  ariaSort?: 'ascending' | 'descending'
}) {
  return (
    <th
      aria-sort={ariaSort}
      className={clsx(
        'px-2 pb-2 text-xs font-medium text-neutral-400',
        numeric ? 'text-right' : 'text-left',
        className
      )}
    >
      {children}
    </th>
  )
}

export function Td({
  children,
  numeric,
  className,
  title,
}: {
  children?: ReactNode
  numeric?: boolean
  className?: string
  title?: string
}) {
  return (
    <td
      title={title}
      className={clsx(
        'border-b border-neutral-700/60 px-2 py-1.5 align-middle',
        numeric && 'text-right tabular-nums',
        className
      )}
    >
      {children}
    </td>
  )
}
