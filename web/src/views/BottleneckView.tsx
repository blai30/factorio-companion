import { clsx } from 'clsx/lite'
import { ArrowDown, Crosshair, FlaskConical, Search, TriangleAlert } from 'lucide-react'
import { Fragment, useState } from 'react'

import type {
  BottleneckFinding,
  BottleneckStep,
  BottleneckVerdict,
} from '../../../src/shared/types.ts'
import { fmt, pretty, prettyNames, type Latest, type Options } from '../api.ts'
import {
  Button,
  Chip,
  Empty,
  ErrorText,
  Field,
  Gps,
  Icon,
  Input,
  Legend,
  Meter,
  Named,
  PageHeader,
  Panel,
  Select,
  StatusBar,
  Updated,
  useQuery,
} from '../components.tsx'

type Props = { latest: Latest['bottleneck']; options: Options | null }

const WINDOWS = [
  { value: '10m', label: '10 minutes' },
  { value: '1h', label: '1 hour' },
] as const

// Roots that need action are rose, steps that pass the blame on are amber or sky.
const VERDICTS: Record<BottleneckVerdict, { label: string; tone: string }> = {
  research: { label: 'Research', tone: 'text-sky-300' },
  no_power: { label: 'No power', tone: 'text-rose-300' },
  depleted: { label: 'Depleted', tone: 'text-rose-300' },
  starved: { label: 'Starved', tone: 'text-amber-300' },
  under_built: { label: 'Under-built', tone: 'text-rose-300' },
  backed_up: { label: 'Backed up', tone: 'text-amber-300' },
  byproduct: { label: 'Byproduct', tone: 'text-rose-300' },
  ok: { label: 'Keeps up', tone: 'text-emerald-300' },
  idle: { label: 'Idle', tone: 'text-rose-300' },
  imported: { label: 'Imported', tone: 'text-sky-300' },
  delivery: { label: 'Delivery', tone: 'text-rose-300' },
  stale: { label: 'Stale', tone: 'text-rose-300' },
  spoiling: { label: 'Spoiling', tone: 'text-amber-300' },
  raw: { label: 'Raw input', tone: 'text-neutral-300' },
  not_made: { label: 'Not made', tone: 'text-rose-300' },
  labs: { label: 'Labs', tone: 'text-rose-300' },
  elsewhere: { label: 'Also made', tone: 'text-neutral-300' },
  cut_off: { label: 'Cut off', tone: 'text-neutral-300' },
}

function VerdictChip({ verdict, root }: { verdict: BottleneckVerdict; root: boolean }) {
  const { label, tone } = VERDICTS[verdict]
  // A starved root is the cause itself (it's missing its own ingredient), not a hand-off.
  return (
    <Chip>
      <span className={root && verdict === 'starved' ? 'text-rose-300' : tone}>{label}</span>
    </Chip>
  )
}

type TitleProps = Pick<BottleneckStep, 'item' | 'surface' | 'verdict'> & { root?: boolean }

function Title({ item, surface, verdict, root = false }: TitleProps) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      {item === 'research' ? (
        <span className="inline-flex items-center gap-2">
          <FlaskConical className="size-5 text-sky-300" /> Research
        </span>
      ) : (
        <Named name={item} />
      )}
      {surface && <span className="text-xs text-neutral-400">on {pretty(surface)}</span>}
      <VerdictChip verdict={verdict} root={root} />
    </span>
  )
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

function Rates({ step }: { step: BottleneckStep }) {
  const parts =
    step.item === 'research'
      ? [`${fmt(step.produced_per_min)}/min of ${fmt(step.capacity_per_min)}/min lab capacity`]
      : [
          step.need_per_min !== null && `need ${fmt(step.need_per_min)}/min`,
          `made ${fmt(step.produced_per_min)}/min`,
          `used ${fmt(step.consumed_per_min)}/min`,
          step.machines > 0 &&
            `capacity ${fmt(step.capacity_per_min)}/min from ${step.machines} machines`,
          step.freshness !== undefined && `${Math.round(step.freshness * 100)}% fresh`,
        ]
  return <div className="mt-1 text-xs text-neutral-400">{parts.filter(Boolean).join(' · ')}</div>
}

function StepCard({ step, root }: { step: BottleneckStep; root: boolean }) {
  const target = step.need_per_min ?? step.capacity_per_min
  const research = step.item === 'research'
  const meterLabel = research
    ? 'Rate vs lab capacity'
    : step.need_per_min !== null
      ? 'Made vs need'
      : 'Made vs capacity'
  return (
    <li
      className={clsx(
        'rounded-sm bg-neutral-900 p-3 ring-1',
        root ? 'ring-rose-500/60' : 'ring-neutral-700'
      )}
    >
      <Title {...step} root={root} />
      <p className="mt-2">{prettyNames(step.message)}</p>
      {step.fix && <p className="mt-1 text-amber-300">{prettyNames(step.fix)}</p>}
      <div className="mt-3 flex flex-wrap items-end gap-6">
        {target > 0 && (research || step.machines > 0) && (
          <div className="w-48">
            <div className="mb-1 flex justify-between text-xs text-neutral-400">
              <span>{meterLabel}</span>
              <span className="tabular-nums">
                {Math.round((step.produced_per_min / target) * 100)}%
              </span>
            </div>
            <Meter value={step.produced_per_min / target} className="fill-sky-400" />
          </div>
        )}
        {step.machines > 0 && (
          <div>
            <div className="mb-1 text-xs text-neutral-400">{research ? 'Labs' : 'Machines'}</div>
            <StatusBar status={step.statuses} />
          </div>
        )}
      </div>
      <Rates step={step} />
      <Positions positions={step.positions} />
    </li>
  )
}

function Finding({ finding }: { finding: BottleneckFinding }) {
  return (
    <li className="border-b border-neutral-800 py-2 last:border-b-0">
      <Title {...finding} />
      <p className="mt-1">{prettyNames(finding.message)}</p>
      {finding.fix && <p className="mt-1 text-amber-300">{prettyNames(finding.fix)}</p>}
      <Positions positions={finding.positions} />
    </li>
  )
}

export function BottleneckView({ latest, options }: Props) {
  const [target, setTarget] = useState('research')
  const [surface, setSurface] = useState('')
  const [rate, setRate] = useState('')
  const [averageOver, setAverageOver] = useState<string>('10m')
  const { busy, error, run } = useQuery('bottleneck')
  const report = latest?.result
  const root = report?.chain.at(-1)
  const item = target !== 'research'

  return (
    <>
      <PageHeader
        title="Bottleneck"
        description="Why research or an item is slow, traced step by step down to the root cause."
      />
      <Panel>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={run({
            target,
            window: averageOver,
            ...(item && surface ? { surface } : {}),
            ...(item && Number(rate) > 0 ? { rate: Number(rate) } : {}),
          })}
        >
          <Field label="Target">
            <span className="flex items-center gap-2">
              {item ? (
                <Icon name={target} key={target} />
              ) : (
                <FlaskConical className="size-6 shrink-0 text-sky-300" />
              )}
              <Input
                list="bottleneck-items"
                value={target}
                onChange={(event) => setTarget(event.target.value)}
              />
            </span>
          </Field>
          <Field label="Surface">
            <Select
              value={surface}
              disabled={!item}
              onChange={(event) => setSurface(event.target.value)}
            >
              <option value="">Most capacity</option>
              {options?.surfaces.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Rate per minute (optional)">
            <Input
              type="number"
              min={1}
              value={rate}
              disabled={!item}
              placeholder="capacity"
              onChange={(event) => setRate(event.target.value)}
            />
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
            <Search className="size-4" /> Find bottleneck
          </Button>
          <datalist id="bottleneck-items">
            <option value="research" />
            {options?.items.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </form>
      </Panel>
      <ErrorText error={error} />
      {!latest || !report || !root ? (
        <Empty>
          <span className="flex flex-col items-start gap-3">
            No bottleneck query yet. Run one above or ask the agent why something is slow.
            <Button disabled={busy} onClick={run({ target: 'research', window: '10m' })}>
              <FlaskConical className="size-4" /> Find research bottleneck
            </Button>
          </span>
        </Empty>
      ) : (
        <>
          <Updated at={latest.at} />
          <Panel title="Root cause" icon={<TriangleAlert className="size-4 text-rose-400" />}>
            <Title {...root} root />
            <p className="mt-2">{prettyNames(root.message)}</p>
            {root.fix && <p className="mt-1 text-amber-300">{prettyNames(root.fix)}</p>}
            <Positions positions={root.positions} />
          </Panel>
          <Panel
            title="Chain"
            icon={<Crosshair className="size-4 text-amber-500" />}
            actions={<Legend />}
          >
            <ol className="flex flex-col gap-1">
              {report.chain.map((step, i) => (
                <Fragment key={`${step.item}@${step.surface}/${i}`}>
                  {i > 0 && (
                    <li aria-hidden className="flex justify-center">
                      <ArrowDown className="size-4 text-neutral-600" />
                    </li>
                  )}
                  <StepCard step={step} root={i === report.chain.length - 1} />
                </Fragment>
              ))}
            </ol>
          </Panel>
          {report.also.length > 0 && (
            <Panel title="Also found">
              <ul>
                {report.also.map((finding, i) => (
                  <Finding key={`${finding.message}/${i}`} finding={finding} />
                ))}
              </ul>
            </Panel>
          )}
          <p className="text-xs text-neutral-500">{report.note}</p>
        </>
      )}
    </>
  )
}
