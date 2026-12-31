import {
  formatDuration,
  PACK_TOLERANCE,
  type ResearchLabGroup,
  type ResearchLimit,
  type ResearchPack,
  type ResearchReport,
  type ResearchTech,
} from '@shared/types.ts'
import { FlaskConical, Search, TriangleAlert } from 'lucide-react'
import { useState } from 'react'

import { fmt, pretty, technologyName, withQuality, type Latest } from '@/api.ts'
import {
  Button,
  Empty,
  ErrorText,
  Field,
  Icon,
  Meter,
  Named,
  PageHeader,
  Panel,
  Select,
  Stat,
  StatusBar,
  Table,
  Td,
  Th,
  Updated,
  useQuery,
} from '@/components.tsx'

type Props = { latest: Latest['research'] }

const WINDOWS = [
  { value: '10m', label: '10 minutes' },
  { value: '1h', label: '1 hour' },
] as const

const duration = (seconds: number | null) => (seconds === null ? '-' : formatDuration(seconds))

/** The limit as a sentence with in-game names. The Overview uses the shorter `limitLabel`. */
function limitText({ limit, packs, capacity_per_min }: ResearchReport) {
  if (limit.kind !== 'pack') return limit.message
  if (limit.cause === 'delivery') {
    const labsText =
      limit.starved_labs > 0
        ? `${limit.starved_labs} of ${limit.labs_total} labs have none`
        : 'labs still run short now and then'
    const next =
      limit.headroom_per_min < capacity_per_min * PACK_TOLERANCE
        ? packs
            .filter((pack) => pack.need_per_min > 0)
            .reduce<ResearchPack | undefined>((lowest, pack) => {
              const share = (entry: ResearchPack) =>
                (entry.need_per_min - entry.shortfall_per_min) / entry.need_per_min
              return !lowest || share(pack) < share(lowest) ? pack : lowest
            }, undefined)
        : undefined
    const then =
      next && next.name !== limit.pack ? ` (then ${pretty(next.name)} production limits it)` : ''
    const fresh =
      limit.freshness !== undefined && limit.freshness < 1
        ? ` at ${Math.round(limit.freshness * 100)}% freshness`
        : ''
    const produced =
      packs.find((pack) => pack.name === limit.pack)?.produced_per_min ?? limit.supply_per_min
    const capacityText =
      limit.supply_per_min > produced
        ? ` (its machines can make ${fmt(limit.supply_per_min)}/min)`
        : ''
    return limit.supply_per_min >= limit.need_per_min
      ? `${pretty(limit.pack)}: produced ${fmt(produced)}/min${capacityText}, enough for the ${fmt(limit.need_per_min)}/min labs need${fresh}, but ${labsText} (delivery or spoilage). Fixing it raises research to at most ${Math.round(limit.headroom_per_min)}/min${then}`
      : `${pretty(limit.pack)}: produced ${fmt(produced)}/min${capacityText} of the ${fmt(limit.need_per_min)}/min labs need${fresh}, and ${labsText}. Fixing delivery raises research to at most ${Math.round(limit.headroom_per_min)}/min${then}`
  }
  const short = limit.need_per_min - limit.supply_per_min
  const others = limit.also.length > 0 ? ` and ${limit.also.length} other packs` : ''
  const waiting =
    limit.starved_labs > 0
      ? `, ${limit.starved_labs} of ${limit.labs_total} labs waiting on it`
      : ''
  const alsoShort =
    limit.also.length > 0 ? `. Also short: ${limit.also.map(pretty).join(', ')}` : ''
  return `${pretty(limit.pack)}${others}: labs need ${fmt(limit.need_per_min)}/min, supply is ${fmt(limit.supply_per_min)}/min (${fmt(short)}/min short)${waiting}${alsoShort}`
}

/** Short cause for the Overview line, or null when nothing is researched. */
export function limitLabel(limit: ResearchLimit) {
  switch (limit.kind) {
    case 'pack':
      if (limit.cause === 'delivery') return `${pretty(limit.pack)} delivery`
      return limit.also.length > 0
        ? `${pretty(limit.pack)} and ${limit.also.length} more`
        : pretty(limit.pack)
    case 'labs':
      return 'lab count'
    case 'power':
      return 'power'
    case 'no_labs':
      return 'missing labs'
    case 'idle':
      return null
  }
}

function QueueTable({ queue }: { queue: ResearchTech[] }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Technology</Th>
          <Th>Packs</Th>
          <Th numeric>Units left</Th>
          <Th>Progress</Th>
          <Th numeric>Rate</Th>
          <Th numeric>Time</Th>
          <Th numeric>Done in</Th>
        </tr>
      </thead>
      <tbody>
        {queue.map((tech, i) => (
          <tr key={`${tech.name}/${tech.level}/${i}`}>
            <Td>
              <span className="flex items-center gap-2">
                <Icon name={tech.name} technology className="size-8" />
                {technologyName(tech.name, tech.level)}
              </span>
            </Td>
            <Td>
              <span className="flex gap-0.5">
                {tech.ingredients.map((ingredient) => (
                  <Icon key={ingredient.name} name={ingredient.name} className="size-5" />
                ))}
              </span>
            </Td>
            <Td numeric>{fmt(tech.units_remaining)}</Td>
            <Td className="w-32">
              {tech.current && <Meter value={tech.progress} className="fill-sky-400" />}
            </Td>
            <Td numeric>{fmt(tech.rate_per_min)}/min</Td>
            <Td numeric>{duration(tech.eta_seconds)}</Td>
            <Td numeric>{duration(tech.cumulative_seconds)}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

function PacksTable({ packs, limit }: { packs: ResearchPack[]; limit: ResearchLimit }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Pack</Th>
          <Th numeric>Labs need</Th>
          <Th numeric>Produced</Th>
          <Th numeric>Capacity</Th>
          <Th numeric>Consumed</Th>
          <Th numeric>Short</Th>
          <Th numeric>Fresh</Th>
          <Th numeric>Labs waiting</Th>
        </tr>
      </thead>
      <tbody>
        {packs.map((pack) => (
          <tr
            key={pack.name}
            className={
              limit.kind === 'pack' && (limit.pack === pack.name || limit.also.includes(pack.name))
                ? 'text-rose-300'
                : undefined
            }
          >
            <Td>
              <Named name={pack.name} />
            </Td>
            <Td numeric>{fmt(pack.need_per_min)}/min</Td>
            <Td numeric>{fmt(pack.produced_per_min)}/min</Td>
            <Td numeric>
              {fmt(pack.capacity_per_min)}/min
              {pack.backed_up && <span className="ml-1 text-xs text-neutral-400">(backed up)</span>}
            </Td>
            <Td numeric>{fmt(pack.consumed_per_min)}/min</Td>
            <Td numeric>
              {pack.shortfall_per_min > 0 ? `${fmt(pack.shortfall_per_min)}/min` : '-'}
            </Td>
            <Td numeric>
              {pack.freshness === undefined ? '-' : `${Math.round(pack.freshness * 100)}%`}
            </Td>
            <Td numeric>{pack.starved_labs || '-'}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

function LabsTable({ labs }: { labs: ResearchLabGroup[] }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Lab</Th>
          <Th numeric>Count</Th>
          <Th>Status</Th>
          <Th numeric>Speed</Th>
          <Th numeric>Productivity</Th>
        </tr>
      </thead>
      <tbody>
        {labs.map((lab) => (
          <tr key={`${lab.name}/${lab.quality}`}>
            <Td>
              <Named name={withQuality(lab.name, lab.quality)} />
            </Td>
            <Td numeric>{lab.count}</Td>
            <Td>
              <StatusBar status={lab.statuses} />
            </Td>
            <Td numeric>{fmt(lab.speed, 2)}x</Td>
            <Td numeric>+{Math.round(lab.productivity * 100)}%</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

export function ResearchView({ latest }: Props) {
  const [averageOver, setAverageOver] = useState<string>('10m')
  const { busy, error, run } = useQuery('research')
  const report = latest?.result
  const blocked = report && report.limit.kind !== 'labs' && report.limit.kind !== 'idle'

  return (
    <>
      <PageHeader
        title="Research"
        description="Queue ETA, research rate against lab capacity, and which science pack holds research back."
      />
      <Panel>
        <form className="flex flex-wrap items-end gap-3" onSubmit={run({ window: averageOver })}>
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
            <Search className="size-4" /> Show research
          </Button>
        </form>
      </Panel>
      <ErrorText error={error} />
      {!latest || !report ? (
        <Empty>No research query yet. Run one above or ask the agent about your research.</Empty>
      ) : report.limit.kind === 'idle' ? (
        <Empty>Nothing being researched.</Empty>
      ) : (
        <>
          <Updated at={latest.at} />
          <div className="mb-5 flex flex-wrap gap-3">
            <Stat
              label="eSPM"
              value={fmt(report.espm)}
              detail={report.spm === null ? undefined : `${fmt(report.spm)} SPM`}
              icon="lab"
            />
            <Stat label="Lab capacity" value={`${fmt(report.capacity_per_min)}/min`} />
            <Stat label="Labs working" value={`${report.labs_working} / ${report.labs_total}`} />
            <Stat
              label="Queue done in"
              value={
                report.blocked
                  ? [
                      report.queue_seconds !== null && duration(report.queue_seconds),
                      `${report.blocked.count} blocked`,
                    ]
                      .filter(Boolean)
                      .join(' + ')
                  : duration(report.queue_seconds)
              }
            />
          </div>
          <Panel
            title="What limits research"
            icon={
              blocked ? (
                <TriangleAlert className="size-4 text-rose-400" />
              ) : (
                <FlaskConical className="size-4 text-amber-500" />
              )
            }
          >
            <p className={blocked ? 'text-rose-300' : 'text-neutral-300'}>{limitText(report)}</p>
          </Panel>
          <Panel title="Queue" icon={<FlaskConical className="size-4 text-amber-500" />}>
            <QueueTable queue={report.queue} />
          </Panel>
          {report.packs.length > 0 && (
            <Panel title="Science packs">
              <PacksTable packs={report.packs} limit={report.limit} />
            </Panel>
          )}
          {report.labs.length > 0 && (
            <Panel title="Labs">
              <LabsTable labs={report.labs} />
            </Panel>
          )}
        </>
      )}
    </>
  )
}
