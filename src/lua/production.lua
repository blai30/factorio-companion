-- Production/consumption rates from the force's flow statistics.
local precisions = {
  ["5s"] = "five_seconds", ["1m"] = "one_minute", ["10m"] = "ten_minutes", ["1h"] = "one_hour",
  ["10h"] = "ten_hours", ["50h"] = "fifty_hours", ["250h"] = "two_hundred_fifty_hours", ["1000h"] = "one_thousand_hours",
}
local window = args.window or "10m"
local precision = defines.flow_precision_index[precisions[window] or window]
if not precision then error("Unknown window '" .. window .. "'. Use one of 5s, 1m, 10m, 1h, 10h, 50h, 250h, 1000h.") end

local surfaces = get_surfaces(args.surface or "*")
local wanted
if args.items and #args.items > 0 then
  wanted = {}
  for _, n in ipairs(args.items) do wanted[n] = true end
end

local rows = {}
local function add(kind, stats, surface_name)
  local names = {}
  for n in pairs(stats.input_counts) do names[n] = true end
  for n in pairs(stats.output_counts) do names[n] = true end
  for n in pairs(names) do
    if not wanted or wanted[n] then
      -- get_flow_count returns the average per-minute rate over the window (verified empirically).
      local produced = stats.get_flow_count { name = n, category = "input", precision_index = precision }
      local consumed = stats.get_flow_count { name = n, category = "output", precision_index = precision }
      if produced > 0 or consumed > 0 or wanted then
        local key = kind .. ":" .. n
        local row = rows[key]
        if not row then
          row = { name = n, kind = kind, produced_per_min = 0, consumed_per_min = 0, by_surface = {} }
          rows[key] = row
        end
        row.produced_per_min = row.produced_per_min + produced
        row.consumed_per_min = row.consumed_per_min + consumed
        if produced > 0 or consumed > 0 then
          row.by_surface[surface_name] = { produced = round(produced, 2), consumed = round(consumed, 2) }
        end
      end
    end
  end
end

for _, s in ipairs(surfaces) do
  local ok_i, items = pcall(force.get_item_production_statistics, s)
  if ok_i and items then add("item", items, s.name) end
  local ok_f, fluids = pcall(force.get_fluid_production_statistics, s)
  if ok_f and fluids then add("fluid", fluids, s.name) end
end

local list = {}
for _, row in pairs(rows) do
  row.net_per_min = round(row.produced_per_min - row.consumed_per_min, 2)
  row.produced_per_min = round(row.produced_per_min, 2)
  row.consumed_per_min = round(row.consumed_per_min, 2)
  local count = 0
  for _ in pairs(row.by_surface) do count = count + 1 end
  if count <= 1 then row.by_surface = nil end
  list[#list + 1] = row
end

local sort = args.sort or "produced"
local sorters = {
  produced = function(a, b) return a.produced_per_min > b.produced_per_min end,
  consumed = function(a, b) return a.consumed_per_min > b.consumed_per_min end,
  deficit = function(a, b) return a.net_per_min < b.net_per_min end,
  surplus = function(a, b) return a.net_per_min > b.net_per_min end,
}
table.sort(list, sorters[sort] or sorters.produced)

local limit = args.limit or 40
local trimmed = {}
for i = 1, math.min(limit, #list) do trimmed[i] = list[i] end

local surface_names = {}
for _, s in ipairs(surfaces) do surface_names[#surface_names + 1] = s.name end

out {
  window = window,
  units = "items (or fluid units) per minute, averaged over the window",
  surfaces = surface_names,
  total_rows = #list,
  rows = trimmed,
}
