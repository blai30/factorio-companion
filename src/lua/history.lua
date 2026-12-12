-- Time series from the statistics graphs the game keeps (the same data as the in-game production and
-- electric network windows). Each window holds 300 samples; sample 300 is the oldest, 1 the newest.
--   kind = "items": produced/consumed per minute for items and fluids, summed across surfaces.
--   kind = "power": watts per generator and per consumer type on one surface's main electric network.
local precisions = {
  ["5s"] = "five_seconds", ["1m"] = "one_minute", ["10m"] = "ten_minutes", ["1h"] = "one_hour",
  ["10h"] = "ten_hours", ["50h"] = "fifty_hours", ["250h"] = "two_hundred_fifty_hours", ["1000h"] = "one_thousand_hours",
}
local window_seconds = { ["5s"] = 5, ["1m"] = 60, ["10m"] = 600, ["1h"] = 3600, ["10h"] = 36000, ["50h"] = 180000, ["250h"] = 900000, ["1000h"] = 3600000 }
local window = args.window or "1h"
local precision = defines.flow_precision_index[precisions[window] or ""]
if not precision then error("Unknown window '" .. tostring(window) .. "'. Use one of 5s, 1m, 10m, 1h, 10h, 50h, 250h, 1000h.") end

local SAMPLES = 300
-- Average neighboring samples down to `points` values to keep responses small.
local points = math.max(10, math.min(SAMPLES, args.points or SAMPLES))
local group = math.floor(SAMPLES / points)
points = math.floor(SAMPLES / group)

-- Reads one series oldest-first from several statistics objects (summed), scaled by `factor`.
local function series(stats_list, name, category, factor)
  local values = {}
  for i = 1, points do
    local sum = 0
    for j = 1, group do
      local sample = SAMPLES - ((i - 1) * group + j) + 1
      for _, stats in ipairs(stats_list) do
        sum = sum + stats.get_flow_count { name = name, category = category, precision_index = precision, sample_index = sample }
      end
    end
    values[i] = round(sum / group * factor, 2)
  end
  return values
end

local function average(stats_list, name, category, factor)
  local sum = 0
  for _, stats in ipairs(stats_list) do
    sum = sum + stats.get_flow_count { name = name, category = category, precision_index = precision }
  end
  return sum * factor
end

local top = math.min(args.top or 6, 12)
local result = { window = window, sample_seconds = window_seconds[window] / points, points = points }

if (args.kind or "items") == "items" then
  local wanted = {}
  local by_kind = { item = {}, fluid = {} }
  for _, s in ipairs(get_surfaces(args.surface or "*")) do
    local ok_i, items = pcall(force.get_item_production_statistics, s)
    if ok_i and items then by_kind.item[#by_kind.item + 1] = items end
    local ok_f, fluids = pcall(force.get_fluid_production_statistics, s)
    if ok_f and fluids then by_kind.fluid[#by_kind.fluid + 1] = fluids end
  end

  if args.names and #args.names > 0 then
    for _, name in ipairs(args.names) do
      local kind = prototypes.fluid[name] and "fluid" or "item"
      wanted[#wanted + 1] = { name = name, kind = kind }
    end
  else
    -- Default: the most produced items over the window. Fluids flow in far bigger numbers (steam, water) and
    -- would crowd out every item, so they only appear when named.
    local candidates = {}
    local names = {}
    for _, stats in ipairs(by_kind.item) do
      for name in pairs(stats.input_counts) do names[name] = true end
    end
    for name in pairs(names) do
      candidates[#candidates + 1] = { name = name, kind = "item", rate = average(by_kind.item, name, "input", 1) }
    end
    table.sort(candidates, function(a, b) return a.rate > b.rate end)
    for i = 1, math.min(top, #candidates) do wanted[i] = candidates[i] end
  end

  result.series = {}
  for _, entry in ipairs(wanted) do
    local stats_list = by_kind[entry.kind]
    result.series[#result.series + 1] = {
      name = entry.name,
      kind = entry.kind,
      produced = series(stats_list, entry.name, "input", 1),
      consumed = series(stats_list, entry.name, "output", 1),
    }
  end
else
  -- The surface's biggest electric network; electric stats are joules per tick -> * 60 = watts.
  local surface = get_surface(args.surface or (player and player.surface.name) or "nauvis")
  local best, best_watts = nil, -1
  local seen = {}
  for _, pole in pairs(surface.find_entities_filtered { type = "electric-pole", force = force }) do
    local id = pole.electric_network_id
    if id and not seen[id] then
      seen[id] = true
      local stats = pole.electric_network_statistics
      local watts = 0
      for name in pairs(stats.output_counts) do watts = watts + average({ stats }, name, "output", 60) end
      if watts > best_watts then best, best_watts = pole, watts end
    end
  end
  if not best then error("No electric network on " .. surface.name .. ".") end

  local stats = best.electric_network_statistics
  -- For electric networks "output" is production (generators) and "input" is consumption.
  local function by_type(category, counts)
    local rows = {}
    for name in pairs(counts) do
      rows[#rows + 1] = { name = name, watts = average({ stats }, name, category, 60) }
    end
    table.sort(rows, function(a, b) return a.watts > b.watts end)
    local list, rest = {}, {}
    for i, row in ipairs(rows) do
      if i <= top then
        list[#list + 1] = { name = row.name, average_watts = round(row.watts, 0), watts = series({ stats }, row.name, category, 60) }
      else
        rest[#rest + 1] = row.name
      end
    end
    -- Everything past `top` folds into one "other" series.
    if #rest > 0 then
      local other = {}
      for i = 1, points do other[i] = 0 end
      local other_average = 0
      for _, name in ipairs(rest) do
        local values = series({ stats }, name, category, 60)
        for i = 1, points do other[i] = other[i] + values[i] end
        other_average = other_average + average({ stats }, name, category, 60)
      end
      list[#list + 1] = { name = "other", average_watts = round(other_average, 0), watts = other, includes = rest }
    end
    return list
  end

  result.surface = surface.name
  result.network_id = best.electric_network_id
  result.producers = by_type("output", stats.output_counts)
  result.consumers = by_type("input", stats.input_counts)
end

out(result)
