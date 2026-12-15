import { ChevronsRight, Lightbulb, Search, Split } from 'lucide-react'
import { useState } from 'react'

import {
  asArray,
  type BeltAdviceKind,
  type BeltLane,
  type BeltReport,
  type LaneState,
} from '../../../src/shared/types.ts'
import { fmt, pretty, type Latest, type Options } from '../api.ts'
import {
  Button,
  Dot,
  Empty,
  ErrorText,
  Field,
  Gps,
  Input,
  ItemChips,
  MapCanvas,
  Named,
  PageHeader,
  Panel,
  Responsive,
  Select,
  Stat,
  STATUS,
  Table,
  Td,
  Th,
  Updated,
  useQuery,
} from '../components.tsx'

type Props = { latest: Latest['belts']; options: Options | null }

// Lane states use the machine status colors.
const LANE_STATUS: Record<LaneState, { label: string; stroke: string; bg: string }> = {
  backed_up: { label: 'Backed up', stroke: STATUS.blocked.stroke, bg: STATUS.blocked.bg },
  at_capacity: { label: 'At capacity', stroke: STATUS.starved.stroke, bg: STATUS.starved.bg },
  flowing: { label: 'Flowing', stroke: STATUS.working.stroke, bg: STATUS.working.bg },
  sparse: { label: 'Sparse', stroke: STATUS.idle.stroke, bg: STATUS.idle.bg },
  empty: { label: 'Empty', stroke: 'stroke-neutral-700', bg: 'bg-neutral-700' },
}
const LANE_STATES = Object.keys(LANE_STATUS) as LaneState[]

// Throughput costs in red, missing balancers in amber, clean-up in gray.
const ADVICE_STYLE: Record<BeltAdviceKind, { label: string; bg: string; stroke: string }> = {
  throughput_limited: {
    label: 'May limit throughput',
    bg: STATUS.blocked.bg,
    stroke: STATUS.blocked.stroke,
  },
  not_balancing: { label: 'Not balancing', bg: STATUS.blocked.bg, stroke: STATUS.blocked.stroke },
  uneven_parallel_belts: {
    label: 'Uneven parallel belts',
    bg: STATUS.starved.bg,
    stroke: STATUS.starved.stroke,
  },
  single_lane: { label: 'One lane only', bg: STATUS.starved.bg, stroke: STATUS.starved.stroke },
  unnecessary: { label: 'Unnecessary', bg: STATUS.idle.bg, stroke: STATUS.idle.stroke },
}

function LaneCell({ lane }: { lane: BeltLane }) {
  return (
    <span className="flex flex-col">
      <Dot color={LANE_STATUS[lane.state].bg}>{LANE_STATUS[lane.state].label}</Dot>
      <span className="text-xs text-neutral-400 tabular-nums">
        {fmt(lane.items_per_s)} / {fmt(lane.capacity)} per s, {Math.round(lane.fill * 100)}% full
      </span>
    </span>
  )
}

function BeltMap({ report, width }: { report: BeltReport; width: number }) {
  return (
    <MapCanvas center={report.center} radius={report.radius} width={width}>
      {({ toX, toY, scale }) => (
        <>
          {report.runs.map((run) => {
            const points = run.points.length === 1 ? [run.points[0]!, run.points[0]!] : run.points
            return (
              <polyline
                key={run.id}
                points={points.map((point) => `${toX(point.x)},${toY(point.y)}`).join(' ')}
                fill="none"
                strokeWidth={Math.max(1.5, scale * 0.6)}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={run.imbalance ? `${scale} ${scale / 2}` : undefined}
                className={LANE_STATUS[run.state].stroke}
              >
                <title>{`Run ${run.id}: ${LANE_STATUS[run.state].label}${run.imbalance ? ', imbalanced' : ''}\nleft ${fmt(run.left.items_per_s)}/s, right ${fmt(run.right.items_per_s)}/s`}</title>
              </polyline>
            )
          })}
          {report.splitters.map((splitter) => (
            <rect
              key={splitter.id}
              x={toX(splitter.x - 0.5)}
              y={toY(splitter.y - 0.5)}
              width={scale}
              height={scale}
              className="fill-neutral-300"
            />
          ))}
          {report.advice.map((item) => (
            <circle
              key={`${item.kind}:${item.position}`}
              cx={toX(item.x)}
              cy={toY(item.y)}
              r={scale * 1.5}
              fill="none"
              strokeWidth={Math.max(1, scale * 0.2)}
              className={ADVICE_STYLE[item.kind].stroke}
            >
              <title>{item.message}</title>
            </circle>
          ))}
        </>
      )}
    </MapCanvas>
  )
}

export function BeltsView({ latest, options }: Props) {
  const [surface, setSurface] = useState('')
  const [tag, setTag] = useState('')
  const [radius, setRadius] = useState(16)
  const [item, setItem] = useState('')
  const { busy, error, run } = useQuery('belts')
  const report = latest?.result
  const request = {
    radius,
    ...(surface ? { surface } : {}),
    ...(tag ? { tag } : {}),
    ...(item ? { item } : {}),
  }

  return (
    <>
      <PageHeader
        title="Belts"
        description="Lane fill and measured items/s against capacity. Measuring runs the snapshot forward about a second."
      />
      <Panel>
        <form className="flex flex-wrap items-end gap-3" onSubmit={run(request)}>
          <Field label="Surface">
            <Select value={surface} onChange={(event) => setSurface(event.target.value)}>
              <option value="">My current surface</option>
              {options?.surfaces.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Map tag">
            <Select value={tag} onChange={(event) => setTag(event.target.value)}>
              <option value="">None (player position)</option>
              {asArray(options?.tags).map((mapTag, i) => (
                <option key={i} value={mapTag.text}>
                  {mapTag.text} ({mapTag.surface})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Radius">
            <Input
              type="number"
              min={4}
              max={48}
              value={radius}
              onChange={(event) => setRadius(Number(event.target.value))}
              className="w-24"
            />
          </Field>
          <Field label="Item (optional)">
            <Input
              list="belt-items"
              value={item}
              onChange={(event) => setItem(event.target.value)}
              placeholder="any"
            />
          </Field>
          <Button disabled={busy}>
            <Search className="size-4" /> {busy ? 'Measuring...' : 'Measure'}
          </Button>
          <datalist id="belt-items">
            {options?.items.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </form>
      </Panel>
      <ErrorText error={error} />
      {!latest || !report ? (
        <Empty>No belt measurement yet. Run one above or ask the agent about a belt line.</Empty>
      ) : report.runs.length === 0 ? (
        <Empty>{report.note ?? 'No belts found.'}</Empty>
      ) : (
        <>
          <Updated at={latest.at} />
          <div className="mb-5 flex flex-wrap gap-3">
            <Stat label="Runs" value={report.runs.length} icon="express-transport-belt" />
            <Stat label="Belt stack size" value={report.stack_size} />
            <Stat label="Samples" value={report.samples} />
            {report.ticks_advanced > 0 && (
              <Stat label="Snapshot advanced" value={`${report.ticks_advanced} ticks`} />
            )}
          </div>
          {report.note && <p className="mb-3 text-xs text-neutral-400">{report.note}</p>}
          {report.advice.length > 0 && (
            <Panel title="Balancer advice" icon={<Lightbulb className="size-4 text-amber-500" />}>
              <ul className="flex flex-col gap-2">
                {report.advice.map((advice) => (
                  <li
                    key={`${advice.kind}:${advice.position}`}
                    className="flex flex-wrap items-center gap-3 text-sm"
                  >
                    <Dot color={ADVICE_STYLE[advice.kind].bg}>
                      {ADVICE_STYLE[advice.kind].label}
                    </Dot>
                    <span className="text-neutral-300">{advice.message}</span>
                    <Gps value={advice.position} />
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          <Panel
            title={`${pretty(report.surface)} around ${report.center.x}, ${report.center.y}`}
            icon={<ChevronsRight className="size-4 text-amber-500" />}
            actions={
              <div className="flex flex-wrap gap-4 text-xs text-neutral-400">
                {LANE_STATES.map((state) => (
                  <Dot key={state} color={LANE_STATUS[state].bg}>
                    {LANE_STATUS[state].label}
                    {report.state_counts[state] ? ` (${report.state_counts[state]})` : ''}
                  </Dot>
                ))}
                <span>dashed: imbalanced</span>
              </div>
            }
          >
            <Responsive>{(width) => <BeltMap report={report} width={width} />}</Responsive>
          </Panel>
          <Panel title="Runs" icon={<ChevronsRight className="size-4 text-amber-500" />}>
            <Table>
              <thead>
                <tr>
                  <Th>Run</Th>
                  <Th>Belt</Th>
                  <Th>Items</Th>
                  <Th>Left lane</Th>
                  <Th>Right lane</Th>
                  <Th numeric>Tiles</Th>
                  <Th>Where</Th>
                </tr>
              </thead>
              <tbody>
                {report.runs.map((belt) => (
                  <tr key={belt.id}>
                    <Td>
                      #{belt.id}
                      {belt.imbalance && (
                        <span className="ml-2 text-xs text-amber-400">imbalanced</span>
                      )}
                    </Td>
                    <Td>
                      <Named name={belt.tier} />
                    </Td>
                    <Td>
                      <ItemChips items={belt.items} />
                    </Td>
                    <Td>
                      <LaneCell lane={belt.left} />
                    </Td>
                    <Td>
                      <LaneCell lane={belt.right} />
                    </Td>
                    <Td numeric>{fmt(belt.length)}</Td>
                    <Td>
                      <span className="flex flex-col items-start">
                        <Gps value={belt.start} />
                        <Gps value={belt.end} />
                      </span>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Panel>
          {report.splitters.length > 0 && (
            <Panel title="Splitters" icon={<Split className="size-4 text-amber-500" />}>
              <Table>
                <thead>
                  <tr>
                    <Th>Where</Th>
                    <Th>Inputs (left / right, items/s)</Th>
                    <Th>Outputs (left / right, items/s)</Th>
                  </tr>
                </thead>
                <tbody>
                  {report.splitters.map((splitter) => (
                    <tr key={splitter.id}>
                      <Td>
                        <Gps value={splitter.position} />
                      </Td>
                      <Td>{splitter.inputs.map((side) => fmt(side.items_per_s)).join(' / ')}</Td>
                      <Td>{splitter.outputs.map((side) => fmt(side.items_per_s)).join(' / ')}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Panel>
          )}
        </>
      )}
    </>
  )
}
