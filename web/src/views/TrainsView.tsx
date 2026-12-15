import { clsx } from 'clsx/lite'
import {
  ArrowLeft,
  CalendarClock,
  Package,
  Search,
  TrainFront,
  TriangleAlert,
  Warehouse,
} from 'lucide-react'
import { useState } from 'react'

import type { Station, TrainDetail, TrainsReport, TrainSummary } from '../../../src/shared/types.ts'
import { fmt, pretty, type Latest, type Options } from '../api.ts'
import {
  Button,
  Chip,
  Dot,
  Empty,
  ErrorText,
  Field,
  Gps,
  ItemChips,
  PageHeader,
  Panel,
  RichText,
  ScheduleList,
  Select,
  Stat,
  STATUS,
  Table,
  Td,
  Th,
  Updated,
  useQuery,
} from '../components.tsx'

type Props = { latest: Latest['trains']; options: Options | null }

const STATE_COLORS: Record<string, string> = {
  on_the_path: STATUS.working.bg,
  wait_signal: STATUS.starved.bg,
  no_path: STATUS.blocked.bg,
  destination_full: STATUS.blocked.bg,
  no_schedule: STATUS.blocked.bg,
}

const stateLabel = (state: string) => pretty(state.replaceAll('_', ' '))

function StateBadge({ state }: { state: string }) {
  return <Dot color={STATE_COLORS[state] ?? STATUS.idle.bg}>{stateLabel(state)}</Dot>
}

function StationName({ name }: { name?: string }) {
  return name ? <RichText text={name} /> : <span className="text-xs text-neutral-500">None</span>
}

function TrainsTable({ trains, onOpen }: { trains: TrainSummary[]; onOpen: (id: number) => void }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Train</Th>
          <Th>State</Th>
          <Th>Heading to</Th>
          <Th>Where</Th>
          <Th />
        </tr>
      </thead>
      <tbody>
        {trains.map((train) => (
          <tr key={train.id}>
            <Td>#{train.id}</Td>
            <Td>
              <StateBadge state={train.state} />
            </Td>
            <Td>
              <StationName name={train.destination} />
            </Td>
            <Td>
              <span className="flex flex-col items-start">
                <Gps value={train.position} />
                {train.signal && (
                  <span className="text-xs text-neutral-500">
                    signal <Gps value={train.signal} />
                  </span>
                )}
              </span>
            </Td>
            <Td>
              <Button type="button" onClick={() => onOpen(train.id)}>
                Details
              </Button>
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

function StationsTable({
  stations,
  onOpen,
}: {
  stations: Station[]
  onOpen: (name: string, surface: string) => void
}) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Station</Th>
          <Th>Surface</Th>
          <Th numeric>Stops</Th>
          <Th numeric>Limit</Th>
          <Th numeric>Assigned</Th>
          <Th numeric>Heading</Th>
          <Th numeric>Queued</Th>
          <Th />
          <Th />
        </tr>
      </thead>
      <tbody>
        {stations.map((station) => (
          <tr key={`${station.surface}:${station.name}`}>
            <Td>
              <RichText text={station.name} />
            </Td>
            <Td>{pretty(station.surface)}</Td>
            <Td numeric>{station.stops}</Td>
            <Td numeric>{station.limit ?? 'none'}</Td>
            <Td numeric>{station.assigned}</Td>
            <Td numeric>{station.heading}</Td>
            <Td numeric>{station.queued}</Td>
            <Td>{station.full && <Dot color={STATUS.blocked.bg}>Full</Dot>}</Td>
            <Td>
              <Button type="button" onClick={() => onOpen(station.name, station.surface)}>
                Details
              </Button>
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

function StationDetail({
  detail,
  onOpenTrain,
}: {
  detail: NonNullable<TrainsReport['station_detail']>
  onOpenTrain: (id: number) => void
}) {
  return (
    <>
      <Panel
        title={<RichText text={detail.name} />}
        icon={<Warehouse className="size-4 text-amber-500" />}
      >
        <Table>
          <thead>
            <tr>
              <Th>Stop</Th>
              <Th>Surface</Th>
              <Th numeric>Limit</Th>
              <Th numeric>Assigned</Th>
              <Th numeric>Priority</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {detail.stops.map((stop) => (
              <tr key={stop.position}>
                <Td>
                  <Gps value={stop.position} />
                </Td>
                <Td>{pretty(stop.surface)}</Td>
                <Td numeric>{stop.limit ?? 'none'}</Td>
                <Td numeric>{stop.count}</Td>
                <Td numeric>{stop.priority}</Td>
                <Td>{stateLabel(stop.status)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
        {detail.serving.length > 0 && (
          <p className="mt-3 text-xs text-neutral-400">
            Trains with this station in their schedule:{' '}
            {detail.serving.map((id) => `#${id}`).join(', ')}
          </p>
        )}
      </Panel>
      <Panel title="Trains heading here" icon={<TrainFront className="size-4 text-amber-500" />}>
        {detail.heading.length === 0 ? (
          <p className="text-neutral-400">No trains heading here.</p>
        ) : (
          <TrainsTable trains={detail.heading} onOpen={onOpenTrain} />
        )}
      </Panel>
    </>
  )
}

function TrainDetailView({ train }: { train: TrainDetail }) {
  return (
    <>
      <Panel
        title={`Train #${train.id}`}
        icon={<TrainFront className="size-4 text-amber-500" />}
        actions={<Gps value={train.position} />}
      >
        <div className="mb-3 flex flex-wrap gap-3">
          <Stat label="State" value={stateLabel(train.state)} />
          <Stat label="Speed" value={`${train.speed_kmh} km/h`} icon="locomotive" />
          <Stat
            label="Locomotives / wagons"
            value={`${train.locomotives} / ${train.cargo_wagons + train.fluid_wagons}`}
            icon="cargo-wagon"
          />
          <Stat label="Weight" value={fmt(train.weight)} />
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs text-neutral-300">
          <span className="inline-flex items-center gap-1">
            At: <StationName name={train.station} />
          </span>
          <span className="inline-flex items-center gap-1">
            Heading to: <StationName name={train.destination} />
          </span>
          {train.group && <Chip>group {train.group}</Chip>}
          {train.signal && (
            <span>
              Waiting at signal <Gps value={train.signal} />
            </span>
          )}
        </div>
        {train.path && train.path.total > 0 && (
          <div className="mt-3 max-w-md">
            <div className="mb-1 text-xs text-neutral-400">
              Path {fmt(train.path.traveled)} of {fmt(train.path.total)} tiles
            </div>
            <div className="h-1.5 overflow-hidden rounded-xs bg-neutral-900">
              <div
                className={clsx('h-full', STATUS.working.bg)}
                style={{ width: `${(train.path.traveled / train.path.total) * 100}%` }}
              />
            </div>
          </div>
        )}
      </Panel>
      <Panel title="Schedule" icon={<CalendarClock className="size-4 text-amber-500" />}>
        <ScheduleList stops={train.stops} interrupts={train.interrupts} />
      </Panel>
      <Panel title="Cargo" icon={<Package className="size-4 text-amber-500" />}>
        {train.cargo.length === 0 ? (
          <p className="text-neutral-400">Empty.</p>
        ) : (
          <ItemChips items={train.cargo} />
        )}
      </Panel>
    </>
  )
}

export function TrainsView({ latest, options }: Props) {
  const [surface, setSurface] = useState('')
  const { busy, error, run } = useQuery('trains')
  const report = latest?.result
  const base = surface ? { surface } : {}
  const focused = Boolean(report?.station_detail || report?.train_detail)
  const openTrain = (id: number) => run({ train: id })()
  const openStation = (name: string, stationSurface: string) =>
    run({ surface: stationSurface, station: name })()

  return (
    <>
      <PageHeader
        title="Trains"
        description="Stuck trains, station limits against trains heading there, and each train's schedule and cargo."
      />
      <Panel>
        <form className="flex flex-wrap items-end gap-3" onSubmit={run(base)}>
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
          {focused ? (
            <Button type="button" disabled={busy} onClick={() => run(base)()}>
              <ArrowLeft className="size-4" /> Back to all
            </Button>
          ) : (
            <Button disabled={busy}>
              <Search className="size-4" /> All trains
            </Button>
          )}
        </form>
      </Panel>
      <ErrorText error={error} />
      {!latest || !report ? (
        <Empty>No train query yet. Run one above or ask the agent about your trains.</Empty>
      ) : report.stations.length === 0 && Object.keys(report.state_counts).length === 0 ? (
        <Empty>{report.note ?? 'No trains found.'}</Empty>
      ) : (
        <>
          <Updated at={latest.at} />
          {report.train_detail ? (
            <TrainDetailView train={report.train_detail} />
          ) : report.station_detail ? (
            <StationDetail detail={report.station_detail} onOpenTrain={openTrain} />
          ) : (
            <>
              {report.problems.length > 0 && (
                <Panel title="Problems" icon={<TriangleAlert className="size-4 text-rose-400" />}>
                  <ul className="flex flex-col gap-1 text-sm text-rose-300">
                    {report.problems.map((problem) => (
                      <li key={problem.kind + problem.message}>
                        <RichText text={problem.message} />
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
              <div className="mb-5 flex flex-wrap gap-2">
                {Object.entries(report.state_counts).map(([state, count]) => (
                  <Chip key={state}>
                    {stateLabel(state)}: {count}
                  </Chip>
                ))}
              </div>
              {report.problem_trains.length > 0 && (
                <Panel
                  title="Trains needing attention"
                  icon={<TrainFront className="size-4 text-amber-500" />}
                >
                  <TrainsTable trains={report.problem_trains} onOpen={openTrain} />
                </Panel>
              )}
              <Panel title="Stations" icon={<Warehouse className="size-4 text-amber-500" />}>
                <StationsTable stations={report.stations} onOpen={openStation} />
              </Panel>
            </>
          )}
        </>
      )}
    </>
  )
}
