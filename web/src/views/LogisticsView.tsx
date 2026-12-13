import { Bot, PackageX, Search } from 'lucide-react'
import { useState } from 'react'

import { asArray, type LogisticNetwork, type ShortfallCause } from '../../../src/shared/types.ts'
import { fmt, pretty, withQuality, type Latest, type Options } from '../api.ts'
import {
  Button,
  Dot,
  Empty,
  ErrorText,
  Field,
  Gps,
  Input,
  ItemChips,
  Named,
  PageHeader,
  Panel,
  Select,
  Stat,
  STATUS,
  Table,
  Td,
  Th,
  Updated,
  useQuery,
} from '../components.tsx'

type Props = { latest: Latest['logistics']; options: Options | null }

// Colors reuse the machine status palette.
const CAUSES: Record<ShortfallCause, { label: string; bg: string }> = {
  not_in_network: { label: 'Not in network', bg: STATUS.blocked.bg },
  insufficient_stock: { label: 'Low stock', bg: STATUS.starved.bg },
  robots_busy: { label: 'Robots busy', bg: STATUS.idle.bg },
  charging_congestion: { label: 'Charging queue', bg: STATUS.power.bg },
  in_progress: { label: 'In progress', bg: STATUS.working.bg },
}

function CauseBadge({ cause }: { cause: ShortfallCause }) {
  return <Dot color={CAUSES[cause].bg}>{CAUSES[cause].label}</Dot>
}

const ROBOT_PARTS = [
  { label: 'Idle', status: 'working' },
  { label: 'Busy', status: 'starved' },
  { label: 'Charging', status: 'power' },
] as const

/** Logistic robots split into idle, busy, and charging (charging counts can include construction robots). */
function RobotBar({ network }: { network: LogisticNetwork }) {
  const { total, available } = network.logistic_robots
  const charging = Math.min(network.charging.charging + network.charging.waiting, total - available)
  const counts = {
    working: available,
    starved: Math.max(0, total - available - charging),
    power: charging,
  }
  let x = 0
  return (
    <svg
      viewBox="0 0 100 1"
      preserveAspectRatio="none"
      className="h-2.5 w-full overflow-hidden rounded-xs bg-neutral-900"
    >
      <title>{ROBOT_PARTS.map((part) => `${part.label}: ${counts[part.status]}`).join('\n')}</title>
      {ROBOT_PARTS.map((part) => {
        const width = (counts[part.status] / total) * 100
        const rect = (
          <rect
            key={part.label}
            x={x}
            width={width}
            height={1}
            className={STATUS[part.status].fill}
          />
        )
        x += width
        return rect
      })}
    </svg>
  )
}

function NetworkCard({ network }: { network: LogisticNetwork }) {
  const {
    logistic_robots: logistic,
    construction_robots: construction,
    charging,
    storage,
  } = network
  const busiest = asArray(charging.busiest_roboports)
  const topItems = asArray(storage.top_items)
  return (
    <Panel
      title={`${pretty(network.surface)} #${network.network_id}`}
      icon={<Bot className="size-4 text-amber-500" />}
      actions={<Gps value={network.sample_position} />}
    >
      <div className="mb-3 flex flex-wrap gap-3">
        <Stat
          label="Logistic robots free"
          value={`${fmt(logistic.available)} / ${fmt(logistic.total)}`}
          icon="logistic-robot"
        />
        <Stat
          label="Construction robots free"
          value={`${fmt(construction.available)} / ${fmt(construction.total)}`}
          icon="construction-robot"
        />
        <Stat
          label="Charging / waiting"
          value={`${fmt(charging.charging)} / ${fmt(charging.waiting)}`}
          icon="roboport"
        />
        <Stat
          label="Storage slots free"
          value={`${fmt(storage.free_slots)} / ${fmt(storage.slots)}`}
          icon="storage-chest"
        />
      </div>
      {logistic.total > 0 && (
        <>
          <RobotBar network={network} />
          <div className="mt-1.5 flex flex-wrap gap-4 text-xs text-neutral-400">
            {ROBOT_PARTS.map((part) => (
              <Dot key={part.label} color={STATUS[part.status].bg}>
                {part.label}
              </Dot>
            ))}
          </div>
        </>
      )}
      {busiest.length > 0 && (
        <p className="mt-3 flex flex-wrap items-center gap-2 text-xs text-neutral-400">
          Longest charge queues:
          {busiest.map((port) => (
            <span key={port.position}>
              <Gps value={port.position} /> ({port.waiting})
            </span>
          ))}
        </p>
      )}
      {topItems.length > 0 && (
        <div className="mt-3">
          <p className="mb-1 text-xs text-neutral-400">Top storage</p>
          <ItemChips items={topItems} />
        </div>
      )}
    </Panel>
  )
}

export function LogisticsView({ latest, options }: Props) {
  const [surface, setSurface] = useState('')
  const [tag, setTag] = useState('')
  const [radius, setRadius] = useState('')
  const { busy, error, run } = useQuery('logistics')
  const report = latest?.result
  const fixedNetworks = report?.networks.filter((network) => !network.mobile) ?? []
  const mobileNetworks = report?.networks.filter((network) => network.mobile) ?? []
  const total = report?.networks.reduce((sum, network) => sum + network.unfulfilled_count, 0) ?? 0

  const request = {
    ...(surface ? { surface } : {}),
    ...(tag ? { tag } : {}),
    ...(radius ? { radius: Number(radius) } : {}),
  }

  return (
    <>
      <PageHeader
        title="Logistics"
        description="Robot networks, charging, storage, and requests robots haven't filled yet."
      />
      <Panel>
        <form className="flex flex-wrap items-end gap-3" onSubmit={run(request)}>
          <Field label="Surface">
            <Select value={surface} onChange={(event) => setSurface(event.target.value)}>
              <option value="">My current surface</option>
              <option value="*">All surfaces</option>
              {options?.surfaces.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Map tag">
            <Select value={tag} onChange={(event) => setTag(event.target.value)}>
              <option value="">None</option>
              {asArray(options?.tags).map((mapTag, i) => (
                <option key={i} value={mapTag.text}>
                  {mapTag.text} ({mapTag.surface})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Radius (optional)">
            <Input
              type="number"
              min={5}
              value={radius}
              onChange={(event) => setRadius(event.target.value)}
              placeholder="auto"
              className="w-32"
            />
          </Field>
          <Button disabled={busy}>
            <Search className="size-4" /> Find
          </Button>
        </form>
      </Panel>
      <ErrorText error={error} />
      {!latest || !report ? (
        <Empty>
          No logistics query yet. Run one above or ask the agent about your bot network.
        </Empty>
      ) : report.networks.length === 0 ? (
        <Empty>{report.note ?? 'No logistic networks found.'}</Empty>
      ) : (
        <>
          <Updated at={latest.at} />
          <Panel
            title={
              report.unfulfilled.length < total
                ? `Unfulfilled requests (top ${report.unfulfilled.length} of ${total})`
                : 'Unfulfilled requests'
            }
            icon={<PackageX className="size-4 text-amber-500" />}
          >
            {report.unfulfilled.length === 0 ? (
              <p className="text-neutral-400">Every request is being filled.</p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Item</Th>
                    <Th numeric>Missing</Th>
                    <Th numeric>Requesters</Th>
                    <Th numeric>In network</Th>
                    <Th>Cause</Th>
                    <Th>Network</Th>
                    <Th>Where</Th>
                  </tr>
                </thead>
                <tbody>
                  {report.unfulfilled.map((row) => (
                    <tr key={`${row.network_id}:${row.name}@${row.quality}`}>
                      <Td>
                        <Named name={withQuality(row.name, row.quality)} />
                      </Td>
                      <Td numeric>{fmt(row.missing)}</Td>
                      <Td numeric>{row.requesters}</Td>
                      <Td numeric>{fmt(row.available_stock)}</Td>
                      <Td>
                        <CauseBadge cause={row.cause} />
                      </Td>
                      <Td>
                        {pretty(row.surface)} #{row.network_id}
                      </Td>
                      <Td>
                        <span className="flex flex-col items-start">
                          {asArray(row.requester_positions).map((position) => (
                            <Gps key={position} value={position} />
                          ))}
                        </span>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Panel>
          {fixedNetworks.map((network) => (
            <NetworkCard key={`${network.surface}:${network.network_id}`} network={network} />
          ))}
          {mobileNetworks.length > 0 && (
            <Panel
              title={`Personal roboports (${mobileNetworks.length})`}
              icon={<Bot className="size-4 text-amber-500" />}
            >
              <Table>
                <thead>
                  <tr>
                    <Th>Network</Th>
                    <Th numeric>Logistic robots</Th>
                    <Th numeric>Construction robots</Th>
                    <Th>Where</Th>
                  </tr>
                </thead>
                <tbody>
                  {mobileNetworks.map((network) => (
                    <tr key={`${network.surface}:${network.network_id}`}>
                      <Td>
                        {pretty(network.surface)} #{network.network_id}
                      </Td>
                      <Td numeric>
                        {fmt(network.logistic_robots.available)} /{' '}
                        {fmt(network.logistic_robots.total)}
                      </Td>
                      <Td numeric>
                        {fmt(network.construction_robots.available)} /{' '}
                        {fmt(network.construction_robots.total)}
                      </Td>
                      <Td>
                        <Gps value={network.sample_position} />
                      </Td>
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
