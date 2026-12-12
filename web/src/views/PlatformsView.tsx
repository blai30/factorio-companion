import clsx from "clsx/lite";
import { ArrowLeft, CalendarClock, Fuel, Rocket, Search, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { HISTORY_WINDOWS, type HistoryWindow, type PlatformDetail, type SpacePlatform } from "../../../src/shared/types.ts";
import { fmt, pretty, withQuality, type Latest } from "../api.ts";
import {
  Button,
  Chip,
  Empty,
  ErrorText,
  Field,
  Gps,
  Icon,
  ItemChips,
  Named,
  PageHeader,
  Panel,
  RichText,
  Select,
  Stat,
  STATUS,
  Table,
  Td,
  Th,
  Updated,
  useQuery,
} from "../components.tsx";

type Props = { latest: Latest["platforms"] };

function StateBadge({ platform }: { platform: SpacePlatform }) {
  const color =
    platform.state === "on_the_path"
      ? STATUS.working.bg
      : platform.state === "no_path" || platform.state === "no_schedule"
        ? STATUS.blocked.bg
        : STATUS.idle.bg;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <i className={clsx("size-2.5 rounded-xs", color)} /> {pretty(platform.state.replaceAll("_", " "))}
    </span>
  );
}

/** Stopped location, or the route with a progress bar. */
function Where({ platform }: { platform: SpacePlatform }) {
  if (!platform.route) {
    return platform.location ? <Named name={platform.location} /> : <span className="text-xs text-neutral-500">In space</span>;
  }
  const { from, to, progress } = platform.route;
  return (
    <div className="min-w-40">
      <div className="mb-1 text-xs text-neutral-300">
        {pretty(from)} to {pretty(to)} ({Math.round(progress * 100)}%)
      </div>
      <div className="h-1.5 overflow-hidden rounded-xs bg-neutral-900">
        <div className={clsx("h-full", STATUS.working.bg)} style={{ width: `${progress * 100}%` }} />
      </div>
    </div>
  );
}

function Problems({ platform }: { platform: SpacePlatform }) {
  if (!platform.problems.length) return <span className="text-xs text-neutral-500">None</span>;
  return (
    <span className="flex flex-col items-start gap-0.5 text-xs text-rose-300">
      {platform.problems.map((problem) => (
        <span key={problem.kind + problem.message}>{problem.message}</span>
      ))}
    </span>
  );
}

function Summary({ platforms, onOpen }: { platforms: SpacePlatform[]; onOpen: (platform: SpacePlatform) => void }) {
  return (
    <Panel title="Platforms" icon={<Rocket className="size-4 text-amber-500" />}>
      <Table>
        <thead>
          <tr>
            <Th>Platform</Th>
            <Th>State</Th>
            <Th>Where</Th>
            <Th numeric>Speed</Th>
            <Th className="pl-6">Problems</Th>
            <Th />
          </tr>
        </thead>
        <tbody>
          {platforms.map((platform) => (
            <tr key={platform.surface || platform.name}>
              <Td><RichText text={platform.name} /></Td>
              <Td><StateBadge platform={platform} /></Td>
              <Td><Where platform={platform} /></Td>
              <Td numeric>{platform.speed_kms ? `${fmt(platform.speed_kms)} km/s` : ""}</Td>
              <Td className="pl-6"><Problems platform={platform} /></Td>
              <Td>
                {platform.surface && (
                  <Button type="button" onClick={() => onOpen(platform)}>
                    Details
                  </Button>
                )}
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Panel>
  );
}

function Schedule({ detail }: { detail: PlatformDetail }) {
  return (
    <Panel title="Schedule" icon={<CalendarClock className="size-4 text-amber-500" />}>
      {detail.stops.length === 0 ? (
        <p className="text-neutral-400">No schedule.</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {detail.stops.map((stop, i) => (
            <li key={i} className={clsx("flex flex-wrap items-center gap-3 rounded-sm px-2 py-1", stop.current && "bg-neutral-800 ring-1 ring-amber-500/60")}>
              <Named name={stop.station} />
              <span className="text-xs text-neutral-400">{stop.wait}</span>
              {stop.current && <Chip>current</Chip>}
              {stop.temporary && <Chip>temporary</Chip>}
            </li>
          ))}
        </ol>
      )}
      {detail.interrupts.length > 0 && <p className="mt-3 text-xs text-neutral-400">Interrupts: {detail.interrupts.join(", ")}</p>}
    </Panel>
  );
}

function Supply({ detail }: { detail: PlatformDetail }) {
  return (
    <Panel title="Supply" icon={<Fuel className="size-4 text-amber-500" />}>
      <div className="mb-3 flex flex-wrap gap-2 text-xs">
        {Object.entries(detail.thrusters.statuses).map(([status, count]) => (
          <Chip key={status}>
            {pretty(status.replaceAll("_", " "))}: {count}
          </Chip>
        ))}
        <Chip>
          <Icon name="thruster-fuel" className="size-4" /> {fmt(detail.thrusters.fuel)} in thrusters
        </Chip>
        <Chip>
          <Icon name="thruster-oxidizer" className="size-4" /> {fmt(detail.thrusters.oxidizer)} in thrusters
        </Chip>
      </div>
      {detail.flows.length === 0 ? (
        <p className="text-neutral-400">No fuel, asteroid chunk, or ammo flow in this window.</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Item</Th>
              <Th numeric>Made/min</Th>
              <Th numeric>Used/min</Th>
              <Th numeric>Net/min</Th>
            </tr>
          </thead>
          <tbody>
            {detail.flows.map((flow) => {
              const net = flow.produced_per_min - flow.consumed_per_min;
              return (
                <tr key={flow.name}>
                  <Td><Named name={flow.name} /></Td>
                  <Td numeric>{fmt(flow.produced_per_min)}</Td>
                  <Td numeric>{fmt(flow.consumed_per_min)}</Td>
                  <Td numeric className={net < 0 ? "text-rose-400" : undefined}>{fmt(net)}</Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
    </Panel>
  );
}

function Hub({ detail }: { detail: PlatformDetail }) {
  return (
    <Panel title="Hub" icon={<Icon name="space-platform-hub" className="size-4" />}>
      <p className="mb-2 text-xs text-neutral-400">Requests not delivered yet</p>
      {detail.hub_requests.length === 0 ? (
        <p className="mb-4 text-neutral-400">Every request is delivered.</p>
      ) : (
        <div className="mb-4">
          <Table>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th numeric>Missing</Th>
                <Th numeric>On the way</Th>
              </tr>
            </thead>
            <tbody>
              {detail.hub_requests.map((request) => (
                <tr key={`${request.name}@${request.quality}`}>
                  <Td><Named name={withQuality(request.name, request.quality)} /></Td>
                  <Td numeric>{fmt(request.missing)}</Td>
                  <Td numeric>{fmt(request.incoming)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
      <p className="mb-1 text-xs text-neutral-400">
        Inventory ({fmt(detail.hub_inventory.free_slots)} of {fmt(detail.hub_inventory.slots)} slots free)
      </p>
      <ItemChips items={detail.hub_inventory.top_items} />
    </Panel>
  );
}

function Turrets({ detail }: { detail: PlatformDetail }) {
  const { turrets } = detail;
  return (
    <Panel title="Turrets" icon={<Icon name="gun-turret" className="size-4" />}>
      <div className="mb-2">
        {Object.entries(turrets.by_name).map(([name, count]) => (
          <Chip key={name}>
            <Icon name={name} className="size-4" /> {count}
          </Chip>
        ))}
        <ItemChips items={turrets.ammo} />
      </div>
      {turrets.empty > 0 && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-rose-300">
          {turrets.empty} without ammo:
          {turrets.empty_positions.map((position) => <Gps key={position} value={position} />)}
        </p>
      )}
    </Panel>
  );
}

function PlatformDetails({ platform, detail }: { platform: SpacePlatform; detail: PlatformDetail }) {
  const working = detail.thrusters.statuses.working ?? 0;
  return (
    <>
      <Panel title={<RichText text={platform.name} />} icon={<Rocket className="size-4 text-amber-500" />} actions={platform.hub_position && <Gps value={platform.hub_position} />}>
        <div className="mb-3 flex flex-wrap gap-3">
          <Stat label="Speed" value={`${fmt(platform.speed_kms)} km/s`} icon="thruster" />
          <Stat label="Weight" value={fmt(platform.weight)} />
          <Stat label="Thrusters working" value={`${working} / ${detail.thrusters.total}`} icon="thruster" />
          <Stat label="Turrets with ammo" value={`${detail.turrets.ammo_turrets - detail.turrets.empty} / ${detail.turrets.ammo_turrets}`} icon="gun-turret" />
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <StateBadge platform={platform} />
          <Where platform={platform} />
          <span className="text-xs text-neutral-400">{platform.completed_trips} trips</span>
        </div>
        {platform.problems.length > 0 && (
          <div className="mt-3 flex items-start gap-2">
            <TriangleAlert className="size-4 shrink-0 text-rose-400" />
            <Problems platform={platform} />
          </div>
        )}
      </Panel>
      <Schedule detail={detail} />
      <Supply detail={detail} />
      <Hub detail={detail} />
      <Turrets detail={detail} />
    </>
  );
}

export function PlatformsView({ latest }: Props) {
  const [flowWindow, setFlowWindow] = useState<HistoryWindow>("10m");
  const { busy, error, run } = useQuery("platforms");
  const report = latest?.result;
  const focused = report?.platforms.find((platform) => platform.detail);

  return (
    <>
      <PageHeader title="Space platforms" description="Where each platform is, what it's waiting on, and whether fuel, chunks, and ammo keep up." />
      <Panel>
        <form className="flex flex-wrap items-end gap-3" onSubmit={run({ window: flowWindow })}>
          <Field label="Flow window">
            <Select
              value={flowWindow}
              onChange={(event) => {
                const value = event.target.value as HistoryWindow;
                setFlowWindow(value);
                if (focused) run({ platform: focused.surface, window: value })();
              }}
            >
              {HISTORY_WINDOWS.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </Select>
          </Field>
          {focused ? (
            <Button type="button" disabled={busy} onClick={() => run({ window: flowWindow })()}>
              <ArrowLeft className="size-4" /> Back to all
            </Button>
          ) : (
            <Button disabled={busy}>
              <Search className="size-4" /> All platforms
            </Button>
          )}
        </form>
      </Panel>
      <ErrorText error={error} />
      {!latest || !report ? (
        <Empty>No platform query yet. Run one above or ask the agent about your space platforms.</Empty>
      ) : report.platforms.length === 0 ? (
        <Empty>{report.note ?? "No space platforms found."}</Empty>
      ) : (
        <>
          <Updated at={latest.at} />
          {focused?.detail ? (
            <PlatformDetails platform={focused} detail={focused.detail} />
          ) : (
            <Summary platforms={report.platforms} onOpen={(platform) => run({ platform: platform.surface, window: flowWindow })()} />
          )}
        </>
      )}
    </>
  );
}
