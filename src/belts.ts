// Groups belt lanes into runs and measures lane fill and flow from sampled item movement.
import { asArray, type BeltLane, type BeltReport, type BeltRun, type BeltSplitter, type ItemCount, type LaneState, type LuaList, type SplitterBelt } from "./shared/types.ts";

/** Slot movement below this share of belt speed counts as not moving. */
export const STOPPED_SHARE = 0.05;
/** Slot movement at or above this share of belt speed counts as at capacity. */
export const AT_CAPACITY_SHARE = 0.9;
/** Fill below which a lane is sparse. */
export const SPARSE_FILL = 0.25;
/** Lanes differing by more than this share of the larger value are imbalanced. */
export const IMBALANCE_SHARE = 0.5;
/** Imbalance is only flagged when the busier lane's flow share of capacity, or the fuller lane's fill, reaches this. */
export const IMBALANCE_MIN_SHARE = 0.25;
export const MAX_RUNS = 200;

// Stacks per tile on a full lane.
const STACKS_PER_TILE = 4;
const TICKS_PER_SECOND = 60;
const SEVERITY: LaneState[] = ["backed_up", "at_capacity", "flowing", "sparse", "empty"];

/** One transport line as `belts.lua` returns it in the layout phase. */
export type RawLane = {
  /** `unit_number:line` */
  key: string;
  entity: number;
  type: string;
  tier: string;
  line: number;
  length: number;
  /** Belt speed in tiles per tick. */
  speed: number;
  x: number;
  y: number;
  position: string;
  /** Unit numbers of the entities this belt feeds. */
  next: LuaList<number>;
  stacks: number;
  contents: LuaList<ItemCount>;
};

export type RawLayout = {
  surface: string;
  center: { x: number; y: number };
  radius: number;
  stack_size: number;
  lanes: LuaList<RawLane>;
  clamped?: boolean;
  note?: string;
};

/** `counts` is the item count of each stack, parallel to `ids` and `positions`. */
export type RawSample = { tick: number; lanes: Record<string, { ids: LuaList<number>; positions: LuaList<number>; counts: LuaList<number> }> };

export type SamplePair = [RawSample, RawSample];

/** Entities chained in travel order, with their lanes (`lanes` holds all of them in travel order). */
export type Run = { entities: number[]; lanes: RawLane[]; left: RawLane[]; right: RawLane[] };

/** `movement` is item-tiles moved per lane (tiles moved times item count). `stackMovement` is stack-tiles moved (tiles moved per stack). */
export type LaneMovement = { movement: Map<string, number>; stackMovement: Map<string, number>; untracked: number; ticks: number };

type RunDraft = Omit<BeltRun, "id">;

const isLeft = (lane: RawLane) => lane.line % 2 === 1;
const round = (value: number, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;

function addTo(map: Map<number, Set<number>>, from: number, to: number) {
  const set = map.get(from) ?? new Set<number>();
  set.add(to);
  map.set(from, set);
}

/** Chains belt entities into runs. A run ends at a splitter, a merge, a side-load, or a speed change. */
export function buildRuns(lanes: RawLane[]): Run[] {
  const byEntity = new Map<number, RawLane[]>();
  for (const lane of lanes) {
    const list = byEntity.get(lane.entity) ?? [];
    list.push(lane);
    byEntity.set(lane.entity, list);
  }
  const next = new Map<number, Set<number>>();
  const previous = new Map<number, Set<number>>();
  for (const lane of lanes) {
    for (const target of asArray(lane.next)) {
      if (!byEntity.has(target) || target === lane.entity) continue;
      addTo(next, lane.entity, target);
      addTo(previous, target, lane.entity);
    }
  }
  const firstLane = (entity: number) => byEntity.get(entity)![0]!;
  const chainable = (entity: number) => firstLane(entity).type !== "splitter";
  const successor = (entity: number): number | undefined => {
    const targets = next.get(entity);
    if (!targets || targets.size !== 1) return undefined;
    const [target] = [...targets];
    if (target === undefined || !chainable(entity) || !chainable(target)) return undefined;
    if (previous.get(target)?.size !== 1 || firstLane(target).speed !== firstLane(entity).speed) return undefined;
    return target;
  };
  const linkedInto = new Set<number>();
  for (const entity of byEntity.keys()) {
    const target = successor(entity);
    if (target !== undefined) linkedInto.add(target);
  }
  const covered = new Set<number>();
  const runs: Run[] = [];
  const walk = (start: number) => {
    const entities: number[] = [];
    for (let current: number | undefined = start; current !== undefined && !covered.has(current); current = successor(current)) {
      entities.push(current);
      covered.add(current);
    }
    const runLanes = entities.flatMap((entity) => byEntity.get(entity)!);
    runs.push({ entities, lanes: runLanes, left: runLanes.filter(isLeft), right: runLanes.filter((lane) => !isLeft(lane)) });
  };
  for (const entity of byEntity.keys()) {
    if (chainable(entity) && !linkedInto.has(entity)) walk(entity);
  }
  // Loops have no start, so walk whatever is left.
  for (const entity of byEntity.keys()) {
    if (chainable(entity) && !covered.has(entity)) walk(entity);
  }
  return runs;
}

/** Item-tiles moved per lane between two samples, credited to the lane the item started on. */
export function laneMovement(before: RawSample, after: RawSample, lanes: Map<string, RawLane>): LaneMovement {
  const found = new Map<number, { key: string; position: number }>();
  for (const [key, entry] of Object.entries(after.lanes)) {
    const positions = asArray(entry.positions);
    asArray(entry.ids).forEach((id, i) => found.set(id, { key, position: positions[i] ?? 0 }));
  }
  const movement = new Map<string, number>();
  const stackMovement = new Map<string, number>();
  let untracked = 0;
  for (const [key, entry] of Object.entries(before.lanes)) {
    const positions = asArray(entry.positions);
    const counts = asArray(entry.counts);
    const from = lanes.get(key);
    const fed = asArray(from?.next);
    let moved = 0;
    let stacksMoved = 0;
    asArray(entry.ids).forEach((id, i) => {
      const start = positions[i] ?? 0;
      const count = counts[i] ?? 1;
      const end = found.get(id);
      let tiles = 0;
      if (!end) {
        untracked++;
      } else if (end.key === key) {
        tiles = Math.max(0, start - end.position);
      } else {
        const target = lanes.get(end.key);
        if (from && target && (target.entity === from.entity || fed.includes(target.entity))) {
          tiles = start + (target.length - end.position);
        } else {
          untracked++;
        }
      }
      moved += tiles * count;
      stacksMoved += tiles;
    });
    movement.set(key, moved);
    stackMovement.set(key, stacksMoved);
  }
  return { movement, stackMovement, untracked, ticks: Math.max(1, after.tick - before.tick) };
}

/** States in order, first match wins. `share` is the fraction of slot throughput in use. Fill isn't used for backed up, since full undergrounds and curves read below 90%. */
export function laneState(stacks: number, fill: number, share: number): LaneState {
  if (stacks === 0) return "empty";
  if (fill < SPARSE_FILL) return "sparse";
  if (share < STOPPED_SHARE) return "backed_up";
  if (share >= AT_CAPACITY_SHARE) return "at_capacity";
  return "flowing";
}

// Without movement data only fill can be judged.
function fillState(stacks: number, fill: number): LaneState {
  if (stacks === 0) return "empty";
  return fill < SPARSE_FILL ? "sparse" : "flowing";
}

const lengthOf = (lanes: RawLane[]) => lanes.reduce((sum, lane) => sum + lane.length, 0);

/** Per-tick movement maps: `items` sums real item counts, `stacks` counts each stack once. */
type PerTick = { items: Map<string, number>; stacks: Map<string, number> };

// Fill is stack based. Flow sums real item counts, so partial stacks aren't overstated. Stack flow drives the lane state.
function fillAndFlow(lanes: RawLane[], perTick: PerTick) {
  const length = lengthOf(lanes);
  const stacks = lanes.reduce((sum, lane) => sum + lane.stacks, 0);
  const moved = lanes.reduce((sum, lane) => sum + (perTick.items.get(lane.key) ?? 0), 0);
  const stacksMoved = lanes.reduce((sum, lane) => sum + (perTick.stacks.get(lane.key) ?? 0), 0);
  return {
    stacks,
    // Inner curve lanes are shorter than their tile span, so the slot count can be under-counted.
    fill: length > 0 ? Math.min(1, stacks / (STACKS_PER_TILE * length)) : 0,
    flow: length > 0 ? (moved / length) * TICKS_PER_SECOND : 0,
    stackFlow: length > 0 ? (stacksMoved / length) * TICKS_PER_SECOND : 0,
  };
}

function measure(lanes: RawLane[], perTick: PerTick, stackSize: number, measured: boolean): BeltLane {
  const { stacks, fill, flow, stackFlow } = fillAndFlow(lanes, perTick);
  const speed = lanes[0]?.speed ?? 0;
  const capacity = speed * TICKS_PER_SECOND * STACKS_PER_TILE * stackSize;
  const slotCapacity = speed * TICKS_PER_SECOND * STACKS_PER_TILE;
  const share = slotCapacity > 0 ? stackFlow / slotCapacity : 0;
  const state = measured ? laneState(stacks, fill, share) : fillState(stacks, fill);
  return { fill: round(fill, 2), items_per_s: round(flow), capacity: round(capacity), state };
}

const differs = (left: number, right: number) => Math.max(left, right) > 0 && Math.abs(left - right) / Math.max(left, right) > IMBALANCE_SHARE;

function isImbalanced(left: BeltLane, right: BeltLane): boolean {
  const busy = Math.max(left.items_per_s, right.items_per_s) >= IMBALANCE_MIN_SHARE * left.capacity || Math.max(left.fill, right.fill) >= IMBALANCE_MIN_SHARE;
  return busy && (differs(left.items_per_s, right.items_per_s) || differs(left.fill, right.fill));
}

function itemsOf(lanes: RawLane[]): ItemCount[] {
  const counts = new Map<string, number>();
  for (const lane of lanes) {
    for (const item of asArray(lane.contents)) counts.set(item.name, (counts.get(item.name) ?? 0) + item.count);
  }
  return [...counts].map(([name, count]) => ({ name, count })).sort((left, right) => right.count - left.count);
}

export function buildBeltReport(layout: RawLayout, pairs: SamplePair[], options: { item?: string; ticksAdvanced: number; measured?: boolean }): BeltReport {
  const measured = options.measured ?? true;
  const lanes = asArray(layout.lanes);
  const byKey = new Map(lanes.map((lane) => [lane.key, lane]));
  const perTick: PerTick = { items: new Map(), stacks: new Map() };
  let untracked = 0;
  for (const [before, after] of pairs) {
    const result = laneMovement(before, after, byKey);
    untracked += result.untracked;
    for (const [key, moved] of result.movement) perTick.items.set(key, (perTick.items.get(key) ?? 0) + moved / result.ticks / pairs.length);
    for (const [key, moved] of result.stackMovement) perTick.stacks.set(key, (perTick.stacks.get(key) ?? 0) + moved / result.ticks / pairs.length);
  }
  const stackSize = layout.stack_size;

  const firstOfEntity = new Map<number, RawLane>();
  for (const lane of lanes) {
    if (!firstOfEntity.has(lane.entity)) firstOfEntity.set(lane.entity, lane);
  }

  const all: { run: RunDraft; items: ItemCount[] }[] = buildRuns(lanes).map((run) => {
    const left = measure(run.left, perTick, stackSize, measured);
    const right = measure(run.right, perTick, stackSize, measured);
    const first = run.lanes[0];
    const last = run.lanes.at(-1);
    const items = itemsOf(run.lanes);
    return {
      items,
      run: {
        tier: first?.tier ?? "",
        // Curves make the outer lane longer, so use the average of the two.
        length: round((lengthOf(run.left) + lengthOf(run.right)) / 2),
        start: first?.position ?? "",
        end: last?.position ?? "",
        points: run.entities.map((entity) => {
          const { x, y } = firstOfEntity.get(entity)!;
          return { x, y };
        }),
        items: items.slice(0, 3),
        left,
        right,
        state: SEVERITY.find((state) => state === left.state || state === right.state) ?? "empty",
        imbalance: isImbalanced(left, right),
      },
    };
  });

  const filtered = options.item ? all.filter((entry) => entry.items.some((item) => item.name === options.item)) : all;
  const problem = (run: RunDraft) => run.state === "backed_up" || run.state === "at_capacity" || run.imbalance;
  const runs: BeltRun[] = filtered
    .map((entry) => entry.run)
    .sort((left, right) => Number(problem(right)) - Number(problem(left)) || Math.max(right.left.items_per_s, right.right.items_per_s) - Math.max(left.left.items_per_s, left.right.items_per_s))
    .map((run, index) => ({ ...run, id: index + 1 }));
  const stateCounts: Partial<Record<LaneState, number>> = {};
  for (const run of runs) stateCounts[run.state] = (stateCounts[run.state] ?? 0) + 1;

  const splitterLanes = new Map<number, RawLane[]>();
  for (const lane of lanes.filter((candidate) => candidate.type === "splitter")) {
    splitterLanes.set(lane.entity, [...(splitterLanes.get(lane.entity) ?? []), lane]);
  }
  const beltOf = (entityLanes: RawLane[], lines: [number, number]): SplitterBelt => {
    const [left, right] = lines.map((line) => fillAndFlow(entityLanes.filter((lane) => lane.line === line), perTick));
    return { items_per_s: round((left?.flow ?? 0) + (right?.flow ?? 0)), fill: round(((left?.fill ?? 0) + (right?.fill ?? 0)) / 2, 2) };
  };
  const splitters: BeltSplitter[] = [...splitterLanes.values()].map((entityLanes) => {
    const first = entityLanes[0]!;
    return {
      position: first.position,
      x: first.x,
      y: first.y,
      tier: first.tier,
      inputs: [beltOf(entityLanes, [1, 2]), beltOf(entityLanes, [3, 4])],
      outputs: [beltOf(entityLanes, [5, 6]), beltOf(entityLanes, [7, 8])],
    };
  });

  const notes = [
    layout.note,
    layout.clamped ? `Radius clamped to ${layout.radius}.` : undefined,
    measured ? undefined : "No game time passed between samples (is the game paused?), so flow was not measured.",
    runs.length > MAX_RUNS ? `Showing ${MAX_RUNS} of ${runs.length} runs.` : undefined,
  ].filter(Boolean);
  return {
    surface: layout.surface,
    center: layout.center,
    radius: layout.radius,
    stack_size: stackSize,
    samples: pairs.length,
    ticks_advanced: options.ticksAdvanced,
    untracked: pairs.length > 0 ? round(untracked / pairs.length, 0) : 0,
    state_counts: stateCounts,
    runs: runs.slice(0, MAX_RUNS),
    splitters,
    ...(notes.length ? { note: notes.join(" ") } : {}),
  };
}
