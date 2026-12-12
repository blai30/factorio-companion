// Turns the space platforms probe's raw numbers into a report with flagged problems.
import {
  asArray,
  type HubRequest,
  type ItemCount,
  type PlatformDetail,
  type PlatformFlow,
  type PlatformProblem,
  type PlatformsReport,
  type SpacePlatform,
  type WaitCondition,
} from "./shared/types.ts";

/** `LuaSpacePlatform.speed` is km per tick. The game shows km/s. */
const TICKS_PER_SECOND = 60;

/** Lua's table_to_json encodes empty tables as {}. */
type List<T> = T[] | Record<string, never>;

export type RawStop = { station: string; current: boolean; temporary: boolean; conditions: List<WaitCondition> };

/** What `platforms.lua` returns per platform. */
export type RawPlatform = Omit<SpacePlatform, "speed_kms" | "problems" | "detail" | "note"> & {
  speed: number;
  has_hub: boolean;
  stops: List<RawStop>;
  interrupts: List<string>;
  hub_requests: List<HubRequest>;
  thrusters: PlatformDetail["thrusters"];
  flows: List<PlatformFlow>;
  turrets: { total: number; ammo_turrets: number; by_name: Record<string, number>; ammo: List<ItemCount>; empty: number; empty_positions: List<string> };
  hub_inventory: { slots: number; free_slots: number; top_items: List<ItemCount> };
};

export type RawPlatformsReport = { platforms: List<RawPlatform>; detail: boolean; note?: string };

const seconds = (ticks = 0) => `${Math.round(ticks / TICKS_PER_SECOND)}s`;

function conditionText(condition: WaitCondition): string {
  const compare = `${condition.signal ?? "?"} ${condition.comparator ?? "<"} ${condition.second_signal ?? condition.constant ?? 0}`;
  switch (condition.type) {
    case "time":
      return `time ${seconds(condition.ticks)}`;
    case "inactivity":
      return `inactivity ${seconds(condition.ticks)}`;
    case "full":
      return "full cargo";
    case "empty":
      return "empty cargo";
    case "item_count":
    case "fluid_count":
      return compare;
    case "circuit":
      return `circuit ${compare}`;
    default:
      return condition.type.replaceAll("_", " ");
  }
}

/** Wait conditions as one line, eg. "inactivity 5s OR full cargo". */
export function waitText(conditions: WaitCondition[]): string {
  if (!conditions.length) return "no wait conditions";
  return conditions
    .map((condition, i) => (i === 0 ? "" : `${(condition.compare_type ?? "or").toUpperCase()} `) + conditionText(condition))
    .join(" ");
}

/** Problems in order of importance. */
export function platformProblems(platform: RawPlatform): PlatformProblem[] {
  const problems: PlatformProblem[] = [];
  if (platform.state === "no_path") problems.push({ kind: "no_path", message: "No path to the next stop" });
  if (platform.state === "no_schedule") problems.push({ kind: "no_schedule", message: "No schedule" });
  if (platform.waiting_on_delivery) problems.push({ kind: "waiting_on_delivery", message: "Waiting on a rocket delivery from the planet" });
  const noFuel = platform.thrusters.statuses.no_fuel ?? 0;
  if (noFuel > 0) {
    problems.push({ kind: "thrusters_no_fuel", message: `${noFuel} of ${platform.thrusters.total} thrusters out of fuel` });
  }
  if (platform.turrets.empty > 0) {
    problems.push({ kind: "turrets_no_ammo", message: `${platform.turrets.empty} of ${platform.turrets.ammo_turrets} turrets have no ammo` });
  }
  if (platform.has_hub && platform.hub_inventory.slots > 0 && platform.hub_inventory.free_slots === 0) {
    problems.push({ kind: "hub_full", message: "Hub inventory is full" });
  }
  return problems;
}

export function buildPlatformsReport(raw: RawPlatformsReport): PlatformsReport {
  const platforms = asArray(raw.platforms).map((platform): SpacePlatform => {
    const { speed, has_hub, stops, interrupts, hub_requests, thrusters, flows, turrets, hub_inventory, ...base } = platform;
    const summary: SpacePlatform = {
      ...base,
      speed_kms: Math.round(speed * TICKS_PER_SECOND * 10) / 10,
      problems: platformProblems(platform),
    };
    if (!has_hub) return { ...summary, note: "No hub yet (starter pack not applied)." };
    if (!raw.detail) return summary;
    return {
      ...summary,
      detail: {
        stops: asArray(stops).map(({ conditions, ...stop }) => ({ ...stop, wait: waitText(asArray(conditions)) })),
        interrupts: asArray(interrupts),
        hub_requests: asArray(hub_requests),
        thrusters,
        flows: asArray(flows),
        turrets: { ...turrets, ammo: asArray(turrets.ammo), empty_positions: asArray(turrets.empty_positions) },
        hub_inventory: { ...hub_inventory, top_items: asArray(hub_inventory.top_items) },
      },
    };
  });
  return { platforms, ...(raw.note ? { note: raw.note } : {}) };
}
