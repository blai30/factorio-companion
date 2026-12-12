import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPlatformsReport, platformProblems, waitText, type RawPlatform } from "../src/platforms.ts";

function rawPlatform(overrides: Partial<RawPlatform> = {}): RawPlatform {
  return {
    name: "[item=thruster] Ferry",
    surface: "platform-2",
    hub_position: "[gps=0,0,platform-2]",
    state: "on_the_path",
    route: { from: "nauvis", to: "fulgora", progress: 0.71 },
    speed: 2,
    weight: 207600,
    waiting_on_delivery: false,
    completed_trips: 3,
    has_hub: true,
    stops: [
      { station: "nauvis", current: false, temporary: false, conditions: [{ type: "inactivity", compare_type: "or", ticks: 300 }] },
      { station: "fulgora", current: true, temporary: false, conditions: {} },
    ],
    interrupts: {},
    hub_requests: [{ name: "iron-plate", quality: "normal", missing: 200, incoming: 50 }],
    thrusters: { total: 8, statuses: { working: 8 }, fuel: 1000, oxidizer: 1000 },
    flows: [
      { name: "thruster-fuel", kind: "fluid", produced_per_min: 600, consumed_per_min: 500 },
      { name: "thruster-oxidizer", kind: "fluid", produced_per_min: 600, consumed_per_min: 500 },
    ],
    turrets: { total: 4, ammo_turrets: 4, by_name: { "gun-turret": 4 }, ammo: [{ name: "firearm-magazine", count: 200 }], empty: 0, empty_positions: {} },
    hub_inventory: { slots: 59, free_slots: 10, top_items: {} },
    ...overrides,
  };
}

const kinds = (platform: RawPlatform) => platformProblems(platform).map((problem) => problem.kind);

describe("platformProblems", () => {
  it("returns nothing for a healthy platform", () => {
    assert.deepEqual(kinds(rawPlatform()), []);
  });

  it("flags no path and no schedule from the state", () => {
    assert.deepEqual(kinds(rawPlatform({ state: "no_path" })), ["no_path"]);
    assert.deepEqual(kinds(rawPlatform({ state: "no_schedule" })), ["no_schedule"]);
  });

  it("flags a platform waiting on a delivery", () => {
    assert.deepEqual(kinds(rawPlatform({ waiting_on_delivery: true })), ["waiting_on_delivery"]);
  });

  it("flags thrusters out of fuel with a count", () => {
    const problems = platformProblems(rawPlatform({ thrusters: { total: 8, statuses: { working: 6, no_fuel: 2 }, fuel: 0, oxidizer: 10 } }));
    assert.deepEqual(problems.map((problem) => problem.kind), ["thrusters_no_fuel"]);
    assert.match(problems[0]!.message, /2 of 8/);
  });

  it("does not flag fuel used faster than made", () => {
    const flows = [{ name: "thruster-fuel", kind: "fluid" as const, produced_per_min: 2200, consumed_per_min: 2600 }];
    assert.deepEqual(kinds(rawPlatform({ flows })), []);
  });

  it("flags turrets without ammo", () => {
    const turrets = { total: 6, ammo_turrets: 4, by_name: { "gun-turret": 4, "laser-turret": 2 }, ammo: {}, empty: 2, empty_positions: ["[gps=1,1,platform-2]"] };
    const problems = platformProblems(rawPlatform({ turrets }));
    assert.deepEqual(problems.map((problem) => problem.kind), ["turrets_no_ammo"]);
    assert.equal(problems[0]!.message, "2 of 4 turrets have no ammo");
  });

  it("flags a full hub", () => {
    assert.deepEqual(kinds(rawPlatform({ hub_inventory: { slots: 59, free_slots: 0, top_items: {} } })), ["hub_full"]);
  });

  it("orders problems by importance", () => {
    const platform = rawPlatform({
      state: "no_path",
      waiting_on_delivery: true,
      thrusters: { total: 8, statuses: { no_fuel: 8 }, fuel: 0, oxidizer: 0 },
      flows: [{ name: "thruster-fuel", kind: "fluid", produced_per_min: 0, consumed_per_min: 100 }],
      turrets: { total: 4, ammo_turrets: 4, by_name: { "gun-turret": 4 }, ammo: {}, empty: 4, empty_positions: {} },
      hub_inventory: { slots: 59, free_slots: 0, top_items: {} },
    });
    assert.deepEqual(kinds(platform), ["no_path", "waiting_on_delivery", "thrusters_no_fuel", "turrets_no_ammo", "hub_full"]);
  });
});

describe("waitText", () => {
  it("joins conditions with AND and OR", () => {
    const text = waitText([
      { type: "inactivity", compare_type: "or", ticks: 300 },
      { type: "full", compare_type: "or" },
      { type: "item_count", compare_type: "and", signal: "iron-plate", comparator: ">=", constant: 200 },
    ]);
    assert.equal(text, "inactivity 5s OR full cargo AND iron-plate >= 200");
  });

  it("renders time, empty cargo, and circuit conditions", () => {
    const text = waitText([
      { type: "time", ticks: 1800 },
      { type: "empty", compare_type: "and" },
      { type: "circuit", compare_type: "or", signal: "virtual:signal-A", comparator: ">", constant: 0 },
    ]);
    assert.equal(text, "time 30s AND empty cargo OR circuit virtual:signal-A > 0");
  });

  it("compares two signals when a second signal is set", () => {
    const text = waitText([{ type: "circuit", signal: "virtual:signal-A", comparator: "<", second_signal: "virtual:signal-B" }]);
    assert.equal(text, "circuit virtual:signal-A < virtual:signal-B");
  });

  it("falls back to the type name", () => {
    assert.equal(waitText([{ type: "all_requests_satisfied" }]), "all requests satisfied");
  });

  it("handles a stop without conditions", () => {
    assert.equal(waitText([]), "no wait conditions");
  });
});

describe("buildPlatformsReport", () => {
  it("converts speed to km/s and leaves out detail in summary mode", () => {
    const [platform] = buildPlatformsReport({ platforms: [rawPlatform()], detail: false }).platforms;
    assert.equal(platform?.speed_kms, 120);
    assert.equal(platform?.detail, undefined);
    assert.ok(!("speed" in platform!));
    assert.ok(!("stops" in platform!));
  });

  it("adds detail with wait text and normalized lists when asked", () => {
    const [platform] = buildPlatformsReport({ platforms: [rawPlatform()], detail: true }).platforms;
    const detail = platform?.detail;
    assert.deepEqual(detail?.stops, [
      { station: "nauvis", current: false, temporary: false, wait: "inactivity 5s" },
      { station: "fulgora", current: true, temporary: false, wait: "no wait conditions" },
    ]);
    assert.deepEqual(detail?.interrupts, []);
    assert.deepEqual(detail?.turrets.empty_positions, []);
    assert.deepEqual(detail?.hub_inventory.top_items, []);
    assert.equal(detail?.hub_requests[0]?.missing, 200);
  });

  it("notes platforms without a hub and never adds detail for them", () => {
    const [platform] = buildPlatformsReport({ platforms: [rawPlatform({ has_hub: false, state: "waiting_for_starter_pack" })], detail: true }).platforms;
    assert.equal(platform?.detail, undefined);
    assert.match(platform?.note ?? "", /hub/);
  });

  it("normalizes an empty platform list", () => {
    assert.deepEqual(buildPlatformsReport({ platforms: {}, detail: false, note: "No space platforms yet." }), {
      platforms: [],
      note: "No space platforms yet.",
    });
  });
});
