import { clsx } from 'clsx/lite'
import { Gem, Recycle, Search, Warehouse } from 'lucide-react'
import { useState } from 'react'

import type {
  QualityLoop,
  QualityLoopTier,
  QualityShare,
  QualitySource,
  QualityStock,
  QualityUpgrade,
} from '../../../src/shared/types.ts'
import { fmt, pretty, prettyNames, withQuality, type Latest, type Options } from '../api.ts'
import {
  Button,
  Chip,
  Empty,
  ErrorText,
  Field,
  Gps,
  Named,
  PageHeader,
  Panel,
  Select,
  StatusBar,
  Table,
  Td,
  Th,
  Updated,
  useQuery,
} from '../components.tsx'

type Props = { latest: Latest['quality']; options: Options | null }

const WINDOWS = [
  { value: '10m', label: '10 minutes' },
  { value: '1h', label: '1 hour' },
] as const

// The game's quality colors: uncommon green, rare blue, epic purple, legendary orange.
const QUALITY_COLORS: Record<string, { bg: string; text: string }> = {
  normal: { bg: 'bg-neutral-400', text: 'text-neutral-300' },
  uncommon: { bg: 'bg-emerald-400', text: 'text-emerald-300' },
  rare: { bg: 'bg-sky-400', text: 'text-sky-300' },
  epic: { bg: 'bg-purple-400', text: 'text-purple-300' },
  legendary: { bg: 'bg-amber-400', text: 'text-amber-300' },
}
const FALLBACK_COLOR = { bg: 'bg-neutral-500', text: 'text-neutral-300' }
const colorOf = (quality: string) => QUALITY_COLORS[quality] ?? FALLBACK_COLOR

const percent = (value: number) => `${(value * 100).toFixed(value > 0 && value < 0.01 ? 2 : 1)}%`

function QualityName({ quality }: { quality: string }) {
  return <span className={colorOf(quality).text}>{pretty(quality)}</span>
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

function Distribution({ shares }: { shares: QualityShare[] }) {
  return (
    <div
      className="flex h-2.5 w-32 overflow-hidden rounded-xs bg-neutral-900"
      title={shares.map((share) => `${pretty(share.quality)}: ${percent(share.share)}`).join('\n')}
    >
      {shares.map((share) => (
        <div
          key={share.quality}
          className={colorOf(share.quality).bg}
          style={{ width: `${share.share * 100}%` }}
        />
      ))}
    </div>
  )
}

function TierCell({ tier }: { tier: QualityLoopTier }) {
  return (
    <div
      className={clsx(
        'min-w-0 rounded-sm bg-neutral-900 p-2 ring-1',
        tier.stall ? 'ring-rose-500/60' : 'ring-neutral-800'
      )}
    >
      <div className="font-medium">
        <QualityName quality={tier.quality} />
      </div>
      <div className="mt-1 text-xs text-neutral-400">
        {tier.crafters} crafting · {percent(tier.craft_chance)} quality
        {tier.productivity > 0 && ` · +${percent(tier.productivity)} productivity`}
      </div>
      {tier.crafters > 0 && (
        <div className="mt-1">
          <StatusBar status={tier.statuses} />
        </div>
      )}
      <ul className="mt-2 space-y-0.5 text-xs">
        {tier.items.map((item) => (
          <li key={item.name} className="flex items-center justify-between gap-2">
            <Named name={withQuality(item.name, tier.quality)} className="truncate" />
            <span className="text-neutral-400 tabular-nums">
              {fmt(item.produced_per_min, 2)} / {fmt(item.consumed_per_min, 2)}
            </span>
          </li>
        ))}
      </ul>
      {tier.stall && (
        <p className="mt-2 text-xs text-rose-300">{prettyNames(tier.stall.message)}</p>
      )}
    </div>
  )
}

function LoopCard({ loop }: { loop: QualityLoop }) {
  const top = pretty(loop.top)
  return (
    <li className="rounded-sm bg-neutral-950 p-3 ring-1 ring-neutral-800">
      <div className="flex flex-wrap items-center gap-2">
        <Named name={loop.item} />
        <span className="text-xs text-neutral-400">on {pretty(loop.surface)}</span>
        <Chip>{loop.kind === 'self_recycle' ? 'Self-recycling' : 'Craft + recycle'}</Chip>
      </div>
      <p className="mt-2 text-sm">
        {loop.yield === null
          ? 'Every pass returns as much as it takes. The yield has no limit.'
          : `Expected ${fmt(loop.yield, 4)} ${top} per normal item of input.`}{' '}
        <span className="text-neutral-400">
          Measured {top} output:{' '}
          {loop.top_per_min.length > 0
            ? loop.top_per_min
                .map((entry) => `${pretty(entry.name)} ${fmt(entry.per_min, 2)}/min`)
                .join(', ')
            : 'none yet'}
        </span>
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
        <span>
          {loop.recyclers.count} recyclers · {percent(loop.recyclers.chance)} quality (every tier
          below {top})
        </span>
        <StatusBar status={loop.recyclers.statuses} />
      </div>
      {loop.recycler_stall && (
        <p className="mt-1 text-sm text-rose-300">{prettyNames(loop.recycler_stall.message)}</p>
      )}
      <p className="mt-2 text-xs text-neutral-500">Per tier: made / used per minute.</p>
      <div className="overflow-x-auto">
        <div
          className="mt-2 grid gap-2"
          style={{ gridTemplateColumns: `repeat(${loop.tiers.length}, minmax(11rem, 1fr))` }}
        >
          {loop.tiers.map((tier) => (
            <TierCell key={tier.quality} tier={tier} />
          ))}
        </div>
      </div>
      <Positions positions={loop.positions} />
    </li>
  )
}

function SourcesTable({ sources }: { sources: QualitySource[] }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Recipe</Th>
          <Th>Surface</Th>
          <Th numeric>Machines</Th>
          <Th numeric>Chance</Th>
          <Th>Output</Th>
          <Th numeric>Expected uncommon+</Th>
          <Th>Measured</Th>
          <Th>Where</Th>
        </tr>
      </thead>
      <tbody>
        {sources.map((source) => (
          <tr key={`${source.surface}/${source.recipe}/${source.tier}`}>
            <Td>
              <Named name={withQuality(source.recipe, source.tier)} />
            </Td>
            <Td>{pretty(source.surface)}</Td>
            <Td
              numeric
              title={[source.machine_text, source.modules_text].filter(Boolean).join('\n')}
            >
              {source.machines}
            </Td>
            <Td numeric>{percent(source.chance)}</Td>
            <Td>
              <Distribution shares={source.distribution} />
            </Td>
            <Td numeric>{fmt(source.expected_per_min, 2)}/min</Td>
            <Td>
              {source.measured.length > 0 ? (
                source.measured.map((entry) => (
                  <Chip key={entry.quality}>
                    <QualityName quality={entry.quality} /> {fmt(entry.per_min, 2)}/min ·{' '}
                    {fmt(entry.lifetime)} total
                  </Chip>
                ))
              ) : (
                <span className="text-neutral-500">none</span>
              )}
            </Td>
            <Td>
              <Positions positions={source.positions.slice(0, 1)} />
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

function UpgradeItem({ upgrade }: { upgrade: QualityUpgrade }) {
  return (
    <li className="border-b border-neutral-800 py-2 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <Named name={withQuality(upgrade.name, upgrade.quality)} />
        <span className="text-xs text-neutral-400">{fmt(upgrade.held)} held</span>
      </div>
      <ul className="mt-1 space-y-1 text-sm">
        {upgrade.targets.map((target) => (
          <li key={`${target.surface}/${target.recipe}/${target.tier}`}>
            Replace {fmt(target.replace)} <QualityName quality={target.from} /> in{' '}
            <Named name={withQuality(target.recipe, target.tier)} /> on {pretty(target.surface)}{' '}
            <span className="text-neutral-400">
              ({Math.round(target.utilization * 100)}% used, {prettyNames(target.gain)})
            </span>
            <Positions positions={target.positions.slice(0, 1)} />
          </li>
        ))}
      </ul>
    </li>
  )
}

function StockPanel({ stock }: { stock: QualityStock }) {
  return (
    <Panel title="Stock" icon={<Warehouse className="size-4 text-amber-500" />}>
      <h4 className="mb-1 text-sm font-semibold">Upgrades you already own</h4>
      {stock.upgrades.length === 0 ? (
        <p className="text-sm text-neutral-400">
          No idle quality machines or modules that beat what's placed.
        </p>
      ) : (
        <ul>
          {stock.upgrades.map((upgrade) => (
            <UpgradeItem key={`${upgrade.name}@${upgrade.quality}`} upgrade={upgrade} />
          ))}
        </ul>
      )}
      {stock.wasted.length > 0 && (
        <>
          <h4 className="mt-4 mb-1 text-sm font-semibold">Quality modules doing nothing</h4>
          <ul className="space-y-1 text-sm">
            {stock.wasted.map((entry) => (
              <li key={`${entry.surface}/${entry.machine}/${entry.recipe}`}>
                {entry.count} <Named name={entry.machine} /> on {pretty(entry.surface)} run{' '}
                <Named name={entry.recipe} />, which blocks quality
                <Positions positions={entry.positions} />
              </li>
            ))}
          </ul>
        </>
      )}
      <details className="mt-4">
        <summary className="cursor-pointer text-sm text-neutral-300">
          Held vs placed ({stock.rows.length} items)
        </summary>
        <Table>
          <thead>
            <tr>
              <Th>Item</Th>
              <Th numeric>Held</Th>
              <Th numeric>Placed</Th>
              <Th>Held on</Th>
            </tr>
          </thead>
          <tbody>
            {stock.rows.map((row) => (
              <tr key={`${row.name}@${row.quality}`}>
                <Td>
                  <Named name={withQuality(row.name, row.quality)} />
                </Td>
                <Td numeric>{fmt(row.held)}</Td>
                <Td numeric>{fmt(row.placed)}</Td>
                <Td className="text-xs text-neutral-400">
                  {Object.entries(row.held_on)
                    .map(([surface, count]) => `${pretty(surface)} ${fmt(count)}`)
                    .join(', ')}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </details>
    </Panel>
  )
}

export function QualityView({ latest, options }: Props) {
  const [surface, setSurface] = useState('')
  const [averageOver, setAverageOver] = useState<string>('10m')
  const { busy, error, run } = useQuery('quality')
  const report = latest?.result

  return (
    <>
      <PageHeader
        title="Quality"
        description="Where quality comes from, upcycling loops, and uncommon+ items you could put to use."
      />
      <Panel>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={run({ window: averageOver, ...(surface ? { surface } : {}) })}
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
            <Select value={averageOver} onChange={(event) => setAverageOver(event.target.value)}>
              {WINDOWS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
          <Button disabled={busy}>
            <Search className="size-4" /> Check quality
          </Button>
        </form>
      </Panel>
      <ErrorText error={error} />
      {!latest || !report ? (
        <Empty>No quality query yet. Run one above or ask the agent about quality.</Empty>
      ) : (
        <>
          <Updated at={latest.at} />
          <Panel title="Upcycling loops" icon={<Recycle className="size-4 text-amber-500" />}>
            {report.loops.length === 0 ? (
              <p className="text-sm text-neutral-400">
                No upcycling loops found. A loop is a recycler with quality modules on an item's
                recycling recipe plus machines crafting that item on the same surface, or a recycler
                with quality modules on an item that recycles into itself.
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {report.loops.map((loop) => (
                  <LoopCard key={`${loop.surface}/${loop.item}`} loop={loop} />
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Quality sources" icon={<Gem className="size-4 text-amber-500" />}>
            {report.sources.length === 0 ? (
              <p className="text-sm text-neutral-400">
                No machines with a quality chance outside loops.
              </p>
            ) : (
              <SourcesTable sources={report.sources} />
            )}
          </Panel>
          <StockPanel stock={report.stock} />
          <p className="text-xs text-neutral-500">
            {report.note} Best unlocked quality: {pretty(report.top)}.
          </p>
        </>
      )}
    </>
  )
}
