// Turns the logistics probe's raw numbers into a report with a likely cause per unfulfilled request.
import { asArray, type LogisticNetwork, type LogisticsReport, type Shortfall, type ShortfallCause, type UnfulfilledRequest } from "./shared/types.ts";

/** Share of logistic robots waiting to charge above which a network counts as congested. */
export const CHARGING_CONGESTION_SHARE = 0.2;

/** Unfulfilled items listed when a query covers more than one network. */
export const MULTI_NETWORK_LIMIT = 15;

export type ShortfallInput = {
  missing: number;
  available_stock: number;
  available_logistic_robots: number;
  total_logistic_robots: number;
  waiting_to_charge: number;
};

/** What `logistics.lua` returns per network, before classification. */
export type RawLogisticNetwork = Omit<LogisticNetwork, "unfulfilled_count"> & { shortfalls: Shortfall[] | Record<string, never> };

export type RawLogisticsReport = { networks: RawLogisticNetwork[] | Record<string, never>; note?: string };

/** Rules are checked in order and the first match wins. */
export function classifyShortfall(input: ShortfallInput): ShortfallCause {
  if (input.available_stock <= 0) return "not_in_network";
  if (input.available_stock < input.missing) return "insufficient_stock";
  if (input.available_logistic_robots <= 0) return "robots_busy";
  if (input.waiting_to_charge > input.total_logistic_robots * CHARGING_CONGESTION_SHARE) return "charging_congestion";
  return "in_progress";
}

export function buildLogisticsReport(raw: RawLogisticsReport): LogisticsReport {
  const networks: LogisticNetwork[] = [];
  const unfulfilled: UnfulfilledRequest[] = [];
  let fixedNetworks = 0;
  for (const { shortfalls, ...network } of asArray(raw.networks)) {
    // Personal roboport networks only report robot counts.
    const rows = network.mobile ? [] : asArray(shortfalls);
    networks.push({ ...network, unfulfilled_count: rows.length });
    if (!network.mobile) fixedNetworks++;
    for (const row of rows) {
      const cause = classifyShortfall({
        missing: row.missing,
        available_stock: row.available_stock,
        available_logistic_robots: network.logistic_robots.available,
        total_logistic_robots: network.logistic_robots.total,
        waiting_to_charge: network.charging.waiting,
      });
      unfulfilled.push({ ...row, network_id: network.network_id, surface: network.surface, cause });
    }
  }
  unfulfilled.sort((left, right) => right.missing - left.missing);
  return {
    networks,
    unfulfilled: fixedNetworks > 1 ? unfulfilled.slice(0, MULTI_NETWORK_LIMIT) : unfulfilled,
    ...(raw.note ? { note: raw.note } : {}),
  };
}
