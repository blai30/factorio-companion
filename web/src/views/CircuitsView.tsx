import { Zoom } from '@visx/zoom'
import { clsx } from 'clsx/lite'
import { Cable, ListTree, Network, Search } from 'lucide-react'
import { useMemo, useState } from 'react'

import { asArray, type CircuitEntity, type CircuitReport } from '../../../src/shared/types.ts'
import { pretty, type Latest, type Options } from '../api.ts'
import {
  Button,
  Chip,
  Empty,
  ErrorText,
  Field,
  Gps,
  Icon,
  Input,
  PageHeader,
  Panel,
  Responsive,
  Select,
  Slot,
  Stat,
  SvgIcon,
  Table,
  Td,
  Th,
  Updated,
  useQuery,
} from '../components.tsx'

type Props = { latest: Latest['circuits']; options: Options | null }

type WireColor = 'red' | 'green'
type Wire = { from: CircuitEntity; to: CircuitEntity; color: WireColor; key: string }

const HEIGHT = 560

// Wire color -> stroke/background classes.
const WIRE_STYLES: Record<WireColor, { stroke: string; bg: string }> = {
  red: { stroke: 'stroke-red-500', bg: 'bg-red-500' },
  green: { stroke: 'stroke-green-500', bg: 'bg-green-500' },
}

const colorOfConnector = (connector: string): WireColor =>
  connector.includes('green') ? 'green' : 'red'
/** "decider-combinator#123" -> "decider-combinator" */
const nameOf = (ref: string) => ref.slice(0, ref.indexOf('#'))

/** One line per wire, deduplicated (each wire is listed on both of its ends). */
function wiresOf(entities: CircuitEntity[]): Wire[] {
  const byRef = new Map(entities.map((entity) => [entity.ref, entity]))
  const wires = new Map<string, Wire>()
  for (const entity of entities) {
    for (const wire of entity.wires) {
      for (const target of wire.connected_to) {
        const other = byRef.get(target.slice(0, target.lastIndexOf(':')))
        if (!other) continue
        const key = [`${entity.ref}:${wire.connector}`, target].sort().join('|')
        if (!wires.has(key))
          wires.set(key, { from: entity, to: other, color: colorOfConnector(wire.connector), key })
      }
    }
  }
  return [...wires.values()]
}

function WireGraph({
  entities,
  width,
  selected,
  onSelect,
}: {
  entities: CircuitEntity[]
  width: number
  selected: string | null
  onSelect: (ref: string) => void
}) {
  const wires = useMemo(() => wiresOf(entities), [entities])
  // Fit the view to entities wired to each other; lone entities (eg. a pump far away) would shrink everything else.
  // They stay at their real positions and can be reached by panning.
  const wired = new Set(wires.flatMap((wire) => [wire.from.ref, wire.to.ref]))
  const framed = wired.size ? entities.filter((entity) => wired.has(entity.ref)) : entities
  const xs = framed.map((entity) => entity.position.x)
  const ys = framed.map((entity) => entity.position.y)
  const minX = Math.min(...xs) - 1
  const minY = Math.min(...ys) - 1
  const spanX = Math.max(8, Math.max(...xs) + 1 - minX)
  const spanY = Math.max(6, Math.max(...ys) + 1 - minY)
  const scale = Math.min(width / spanX, HEIGHT / spanY)
  const toX = (x: number) => (x - minX) * scale + (width - spanX * scale) / 2
  const toY = (y: number) => (y - minY) * scale + (HEIGHT - spanY * scale) / 2
  // Red and green wires between the same pair would overlap; nudge them apart.
  const offset = (color: WireColor) => (color === 'red' ? -0.12 : 0.12) * scale
  // Most circuit entities are one tile; draw them a bit smaller so wires between neighbors stay visible.
  const size = scale * 0.8

  return (
    <Zoom<SVGSVGElement>
      width={width}
      height={HEIGHT}
      scaleXMin={0.2}
      scaleXMax={8}
      scaleYMin={0.2}
      scaleYMax={8}
    >
      {(zoom) => (
        <svg
          width={width}
          height={HEIGHT}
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
          <g transform={zoom.toString()}>
            {entities.map((entity) => (
              <g key={entity.ref} onClick={() => onSelect(entity.ref)} className="cursor-pointer">
                <rect
                  x={toX(entity.position.x) - size / 2}
                  y={toY(entity.position.y) - size / 2}
                  width={size}
                  height={size}
                  rx={size * 0.1}
                  className={clsx(
                    'fill-neutral-800',
                    entity.ref === selected ? 'stroke-amber-400' : 'stroke-neutral-600'
                  )}
                  strokeWidth={entity.ref === selected ? 2 : 1}
                />
                <SvgIcon
                  name={nameOf(entity.ref)}
                  x={toX(entity.position.x)}
                  y={toY(entity.position.y)}
                  size={size * 0.85}
                />
                <title>{`${pretty(entity.ref)}${entity.expression ? `\n${entity.expression}` : ''}`}</title>
              </g>
            ))}
            {/* Wires on top of entities, like the in-game wire overlay. */}
            {wires.map((wire) => (
              <line
                key={wire.key}
                x1={toX(wire.from.position.x) + offset(wire.color)}
                y1={toY(wire.from.position.y) + offset(wire.color)}
                x2={toX(wire.to.position.x) + offset(wire.color)}
                y2={toY(wire.to.position.y) + offset(wire.color)}
                strokeWidth={Math.max(1.5, scale * 0.06)}
                strokeLinecap="round"
                className={clsx(WIRE_STYLES[wire.color].stroke, 'pointer-events-none')}
              />
            ))}
          </g>
        </svg>
      )}
    </Zoom>
  )
}

function Swatch({ color }: { color: WireColor }) {
  return <i className={clsx('inline-block size-2.5 rounded-xs', WIRE_STYLES[color].bg)} />
}

function EntityRow({
  entity,
  selected,
  onSelect,
}: {
  entity: CircuitEntity
  selected: boolean
  onSelect: (ref: string) => void
}) {
  return (
    <tr
      onClick={() => onSelect(entity.ref)}
      className={clsx(
        'cursor-pointer transition hover:bg-neutral-700/30 hover:transition-none',
        selected && 'bg-neutral-700/40'
      )}
    >
      <Td>
        <span className="flex items-center gap-3">
          <Slot name={nameOf(entity.ref)} />
          <span>
            <span className="block">{pretty(nameOf(entity.ref))}</span>
            <span className="text-xs text-neutral-500">
              #{entity.ref.slice(entity.ref.indexOf('#') + 1)}
            </span>
          </span>
        </span>
      </Td>
      <Td>
        {entity.expression ? (
          <code className="font-mono text-xs text-amber-200">{entity.expression}</code>
        ) : entity.recipe ? (
          <span className="inline-flex items-center gap-2">
            <Icon name={entity.recipe} className="size-5" /> {pretty(entity.recipe)}
          </span>
        ) : null}
      </Td>
      <Td>
        {entity.wires.map((wire) => (
          <div key={wire.connector} className="flex items-center gap-1.5 text-xs">
            <Swatch color={colorOfConnector(wire.connector)} />{' '}
            {wire.connector.replaceAll('_', ' ')} #{wire.network_id}
          </div>
        ))}
      </Td>
      <Td>
        <Gps value={entity.gps} />
      </Td>
    </tr>
  )
}

export function CircuitsView({ latest, options }: Props) {
  const [tag, setTag] = useState('')
  const [radius, setRadius] = useState(20)
  const [selected, setSelected] = useState<string | null>(null)
  const { busy, error, run } = useQuery('circuits')
  const report: CircuitReport | undefined = latest?.result
  const networks = asArray(report?.networks)
  const entities = useMemo(() => asArray(report?.entities), [report])

  return (
    <>
      <PageHeader
        title="Circuit networks"
        description="Wiring at real map positions, with each combinator's logic and the live signals on every network."
      />
      <Panel>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={run({ radius, ...(tag ? { tag } : {}) })}
        >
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
              min={1}
              max={200}
              value={radius}
              onChange={(event) => setRadius(Number(event.target.value))}
              className="w-24"
            />
          </Field>
          <Button disabled={busy}>
            <Search className="size-4" /> Inspect
          </Button>
        </form>
      </Panel>
      <ErrorText error={error} />
      {!latest || !report ? (
        <Empty>
          No circuit query yet. Inspect an area above or ask the agent to debug a circuit.
        </Empty>
      ) : (
        <>
          <Updated at={latest.at} />
          <div className="mb-5 flex flex-wrap gap-3">
            <Stat label="Networks" value={report.network_count} icon="decider-combinator" />
            <Stat label="Wired entities" value={report.entity_count} icon="green-wire" />
            <Stat label="Game tick" value={report.tick.toLocaleString()} />
          </div>
          {entities.length > 0 && (
            <Panel title="Wiring" icon={<Cable className="size-4 text-amber-500" />}>
              <Responsive>
                {(width) => (
                  <WireGraph
                    entities={entities}
                    width={width}
                    selected={selected}
                    onSelect={setSelected}
                  />
                )}
              </Responsive>
            </Panel>
          )}
          <Panel title="Networks" icon={<Network className="size-4 text-amber-500" />}>
            <Table>
              <thead>
                <tr>
                  <Th>Network</Th>
                  <Th numeric>Members</Th>
                  <Th>Signals</Th>
                </tr>
              </thead>
              <tbody>
                {networks.map((network) => (
                  <tr key={network.network_id}>
                    <Td>
                      <span className="flex items-center gap-2">
                        <Swatch color={network.color} /> #{network.network_id}
                      </span>
                    </Td>
                    <Td numeric>{network.members.length}</Td>
                    <Td>
                      {asArray(network.signals).map((signal) => (
                        <Chip key={signal.signal}>
                          <Icon name={signal.signal} className="size-4" />{' '}
                          {signal.count.toLocaleString()}
                        </Chip>
                      ))}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Panel>
          <Panel title="Entities" icon={<ListTree className="size-4 text-amber-500" />}>
            <Table>
              <thead>
                <tr>
                  <Th>Entity</Th>
                  <Th>Logic</Th>
                  <Th>Wires</Th>
                  <Th>Location</Th>
                </tr>
              </thead>
              <tbody>
                {entities.map((entity) => (
                  <EntityRow
                    key={entity.ref}
                    entity={entity}
                    selected={entity.ref === selected}
                    onSelect={setSelected}
                  />
                ))}
              </tbody>
            </Table>
          </Panel>
        </>
      )}
    </>
  )
}
