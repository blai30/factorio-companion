import { Sankey, sankeyJustify } from '@visx/sankey'
import { Pickaxe, Play, Table2, Workflow } from 'lucide-react'
import { useMemo, useState } from 'react'

import type { Flow, SolveResult } from '../../../src/shared/types.ts'
import { fmt, pretty, type Latest, type Options } from '../api.ts'
import {
  Button,
  Chip,
  Empty,
  ErrorText,
  Field,
  Icon,
  Input,
  Named,
  PageHeader,
  Panel,
  Responsive,
  Select,
  Stat,
  SvgIcon,
  Table,
  Td,
  Th,
  Updated,
  useQuery,
} from '../components.tsx'

type Props = { latest: Latest['ratios']; options: Options | null }

// Node kind -> fill/stroke classes for the flow diagram.
const NODE_STYLES = {
  recipe: { fill: 'fill-amber-500', stroke: 'stroke-amber-500' },
  raw: { fill: 'fill-stone-400', stroke: 'stroke-stone-400' },
  target: { fill: 'fill-emerald-500', stroke: 'stroke-emerald-500' },
  byproduct: { fill: 'fill-violet-400', stroke: 'stroke-violet-400' },
} as const

type NodeDatum = { id: string; kind: keyof typeof NODE_STYLES; name: string }
type LinkDatum = { item: string; rate: number }

function nodeOf(id: string): NodeDatum {
  const [kind, ...rest] = id.split(':')
  return { id, kind: kind as NodeDatum['kind'], name: rest.join(':') }
}

function FlowDiagram({ flows, width }: { flows: Flow[]; width: number }) {
  const graph = useMemo(() => {
    const ids = [...new Set(flows.flatMap((flow) => [flow.from, flow.to]))]
    return {
      nodes: ids.map(nodeOf),
      links: flows.map((flow) => ({
        source: flow.from,
        target: flow.to,
        value: flow.rate,
        item: flow.item,
        rate: flow.rate,
      })),
    }
  }, [flows])
  const height = Math.max(320, graph.nodes.length * 30)
  const margin = 150

  return (
    <svg
      width={width}
      height={height}
      className="rounded-sm bg-neutral-950 shadow-inner shadow-black"
    >
      <Sankey<NodeDatum, LinkDatum>
        root={graph}
        nodeId={(node) => node.id}
        nodeAlign={sankeyJustify}
        nodeWidth={10}
        nodePadding={18}
        extent={[
          [margin, 16],
          [width - margin, height - 16],
        ]}
      >
        {({ graph: layout, createPath }) => (
          <g>
            {layout.links.map((link, i) => (
              <path
                key={i}
                d={createPath(link) ?? ''}
                fill="none"
                strokeOpacity={0.3}
                strokeWidth={Math.max(1, link.width ?? 1)}
                className={NODE_STYLES[(link.source as NodeDatum).kind].stroke}
              >
                <title>{`${pretty(link.item)}: ${fmt(link.rate)}/min`}</title>
              </path>
            ))}
            {layout.nodes.map((node) => {
              const x0 = node.x0 ?? 0
              const x1 = node.x1 ?? 0
              const y0 = node.y0 ?? 0
              const y1 = node.y1 ?? 0
              const middle = (y0 + y1) / 2
              const leftSide = x0 < width / 2
              const iconX = leftSide ? x0 - 16 : x1 + 16
              return (
                <g key={node.id}>
                  <rect
                    x={x0}
                    y={y0}
                    width={x1 - x0}
                    height={Math.max(1, y1 - y0)}
                    rx={1}
                    className={NODE_STYLES[node.kind].fill}
                  />
                  <SvgIcon name={node.name} x={iconX} y={middle} size={20} />
                  <text
                    x={leftSide ? iconX - 14 : iconX + 14}
                    y={middle}
                    dy="0.35em"
                    textAnchor={leftSide ? 'end' : 'start'}
                    className="fill-neutral-200 text-xs"
                  >
                    {pretty(node.name)}
                  </text>
                </g>
              )
            })}
          </g>
        )}
      </Sankey>
    </svg>
  )
}

function Results({ result }: { result: SolveResult }) {
  const machineCount = result.recipes.reduce((sum, row) => sum + row.machines, 0)
  const raw = Object.entries(result.raw_inputs_per_min)
  const [target] = Object.keys(result.targets_per_min)
  return (
    <>
      <div className="mb-5 flex flex-wrap gap-3">
        {target && (
          <Stat
            label="Target"
            value={`${fmt(result.targets_per_min[target] ?? 0)}/min`}
            icon={target}
          />
        )}
        <Stat label="Machines" value={machineCount} icon="assembling-machine-3" />
        <Stat label="Power" value={`${fmt(result.total_power_mw)} MW`} icon="steam-turbine" />
        <Stat label="Raw inputs" value={raw.length} icon="iron-ore" />
      </div>
      {result.flows.length > 0 && (
        <Panel title="Flow (per minute)" icon={<Workflow className="size-4 text-amber-500" />}>
          <Responsive>{(width) => <FlowDiagram flows={result.flows} width={width} />}</Responsive>
        </Panel>
      )}
      <Panel title="Machines" icon={<Table2 className="size-4 text-amber-500" />}>
        <Table>
          <thead>
            <tr>
              <Th>Recipe</Th>
              <Th>Machine</Th>
              <Th numeric>Count</Th>
              <Th numeric>Speed</Th>
              <Th numeric>Prod</Th>
              <Th>Modules</Th>
              <Th>Outputs/min</Th>
            </tr>
          </thead>
          <tbody>
            {result.recipes.map((row) => (
              <tr key={row.recipe}>
                <Td>
                  <Named name={row.recipe} />
                </Td>
                <Td>
                  <Named name={row.machine} />
                </Td>
                <Td numeric title={`${row.machines_exact} exact`}>
                  {row.machines}
                </Td>
                <Td numeric>{fmt(row.effective_crafting_speed, 2)}</Td>
                <Td numeric>
                  {row.productivity_bonus ? `+${Math.round(row.productivity_bonus * 100)}%` : ''}
                </Td>
                <Td>
                  {row.modules?.map((module, i) => (
                    <Chip key={i}>
                      <Icon name={module.replace(/^\d+x /, '')} className="size-4" />{' '}
                      {module.match(/^\d+x/)?.[0] ?? ''}
                    </Chip>
                  ))}
                </Td>
                <Td>
                  {Object.entries(row.outputs_per_min).map(([item, rate]) => (
                    <Chip key={item}>
                      <Icon name={item} className="size-4" /> {fmt(rate)}
                    </Chip>
                  ))}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Panel>
      {raw.length > 0 && (
        <Panel title="Raw inputs" icon={<Pickaxe className="size-4 text-amber-500" />}>
          <div className="mb-3">
            {raw.map(([item, rate]) => (
              <Chip key={item}>
                <Icon name={item} className="size-4" /> {pretty(item)} {fmt(rate)}/min
              </Chip>
            ))}
          </div>
          {result.mining.length > 0 && (
            <Table>
              <thead>
                <tr>
                  <Th>Resource</Th>
                  <Th>Drill</Th>
                  <Th numeric>Drills</Th>
                  <Th numeric>Per drill/min</Th>
                </tr>
              </thead>
              <tbody>
                {result.mining.map((row) => (
                  <tr key={row.item}>
                    <Td>
                      <Named name={row.item} />
                    </Td>
                    <Td>
                      <Named name={row.drill} />
                    </Td>
                    <Td numeric>{row.drills}</Td>
                    <Td numeric>{fmt(row.per_drill_per_min)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Panel>
      )}
    </>
  )
}

export function RatiosView({ latest, options }: Props) {
  const [item, setItem] = useState('')
  const [rate, setRate] = useState(60)
  const [machine, setMachine] = useState('')
  const [useFactory, setUseFactory] = useState(true)
  const { busy, error, run } = useQuery('ratios')

  const request = {
    targets: { [item]: rate },
    use_factory_setups: useFactory,
    ...(machine ? { machine_defaults: { machine } } : {}),
  }

  return (
    <>
      <PageHeader
        title="Production chain"
        description="Machine counts and flows for a target rate, using your research and module setups."
      />
      <Panel>
        <form className="flex flex-wrap items-end gap-3" onSubmit={run(request)}>
          <Field label="Item">
            <span className="flex items-center gap-2">
              <Icon name={item} key={item} />
              <Input
                list="items"
                value={item}
                onChange={(event) => setItem(event.target.value)}
                placeholder="electronic-circuit"
                required
              />
            </span>
          </Field>
          <Field label="Per minute">
            <Input
              type="number"
              min={0}
              step="any"
              value={rate}
              onChange={(event) => setRate(Number(event.target.value))}
              className="w-24"
            />
          </Field>
          <Field label="Machine">
            <Select value={machine} onChange={(event) => setMachine(event.target.value)}>
              <option value="">Best unlocked</option>
              {options?.machines.map((name) => (
                <option key={name} value={name}>
                  {pretty(name)}
                </option>
              ))}
            </Select>
          </Field>
          <label className="flex items-center gap-2 py-1.5 text-neutral-300">
            <input
              type="checkbox"
              checked={useFactory}
              onChange={(event) => setUseFactory(event.target.checked)}
              className="accent-amber-500"
            />
            Use setups from my factory
          </label>
          <Button disabled={busy || !item}>
            <Play className="size-4" /> Calculate
          </Button>
          <datalist id="items">
            {options?.items.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </form>
      </Panel>
      <ErrorText error={error} />
      {latest ? (
        <>
          <Updated at={latest.at} />
          <Results result={latest.result} />
        </>
      ) : (
        <Empty>No calculation yet. Run one above or ask the agent for ratios.</Empty>
      )}
    </>
  )
}
