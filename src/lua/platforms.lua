-- Space platforms: state, route, schedule, hub requests, thrusters, turrets, and supply flows on each platform's surface.
-- Raw numbers only. src/platforms.ts flags problems and builds the report.

local FUEL_FLUIDS = { ["thruster-fuel"] = true, ["thruster-oxidizer"] = true }
local TURRET_TYPES = { "ammo-turret", "electric-turret", "fluid-turret" }

local precision = flow_precision(args.window or "10m")

local state_names = {}
for name, value in pairs(defines.space_platform_state) do state_names[value] = name end

-- Lowercase name without rich-text tags like [item=thruster].
local function plain_name(text)
  local stripped = string.gsub(text or "", "%[[^%]]*%]", "")
  return string.lower(stripped):match("^%s*(.-)%s*$")
end

local all = {}
for _, platform in pairs(force.platforms) do
  if platform.valid then all[#all + 1] = platform end
end
table.sort(all, function(left, right) return plain_name(left.name) < plain_name(right.name) end)

local selected = all
local detail = args.platform ~= nil and args.platform ~= ""
if detail then
  local needle = plain_name(args.platform)
  local matches, exact = {}, nil
  for _, platform in ipairs(all) do
    local name = plain_name(platform.name)
    local surface_name = platform.surface and platform.surface.name
    if name == needle or surface_name == args.platform then exact = platform end
    if string.find(name, needle, 1, true) then matches[#matches + 1] = platform end
  end
  local names = {}
  for _, platform in ipairs(all) do names[#names + 1] = platform.name end
  if exact then
    selected = { exact }
  elseif #matches == 1 then
    selected = matches
  elseif #matches == 0 then
    error("No space platform matching '" .. args.platform .. "'. Platforms: " .. (#names > 0 and table.concat(names, ", ") or "none"))
  else
    local found = {}
    for _, platform in ipairs(matches) do found[#found + 1] = platform.name end
    error("'" .. args.platform .. "' matches several platforms: " .. table.concat(found, ", ") .. ". Use the full name.")
  end
end

local function stops_of(platform)
  local stops, interrupts = {}, {}
  local ok, schedule = pcall(platform.get_schedule)
  if not ok or not schedule then return stops, interrupts end
  local current = schedule.current
  for i, record in ipairs(schedule.get_records() or {}) do
    local conditions = {}
    for _, wait in ipairs(record.wait_conditions or {}) do
      local condition = wait.condition or {}
      conditions[#conditions + 1] = {
        type = wait.type,
        compare_type = wait.compare_type,
        ticks = wait.ticks,
        signal = condition.first_signal and signal_text(condition.first_signal) or nil,
        comparator = condition.comparator,
        constant = condition.constant,
        second_signal = condition.second_signal and signal_text(condition.second_signal) or nil,
      }
    end
    stops[#stops + 1] = { station = record.station or "?", current = i == current, temporary = record.temporary or false, conditions = conditions }
  end
  local ok_interrupts, list = pcall(schedule.get_interrupts)
  if ok_interrupts and list then
    for _, interrupt in ipairs(list) do interrupts[#interrupts + 1] = interrupt.name end
  end
  return stops, interrupts
end

local function thrusters_of(surface)
  local statuses, fuel, oxidizer, total = {}, 0, 0, 0
  for _, thruster in pairs(surface.find_entities_filtered { type = "thruster" }) do
    total = total + 1
    local status = status_of(thruster) or "unknown"
    statuses[status] = (statuses[status] or 0) + 1
    local contents = thruster.get_fluid_contents()
    fuel = fuel + (contents["thruster-fuel"] or 0)
    oxidizer = oxidizer + (contents["thruster-oxidizer"] or 0)
  end
  return { total = total, statuses = statuses, fuel = round(fuel, 0), oxidizer = round(oxidizer, 0) }
end

local function turrets_of(surface)
  local by_name, ammo_by_key, empty, positions, total, ammo_turrets = {}, {}, 0, {}, 0, 0
  for _, turret in pairs(surface.find_entities_filtered { type = TURRET_TYPES, force = force }) do
    total = total + 1
    by_name[turret.name] = (by_name[turret.name] or 0) + 1
    if turret.type == "ammo-turret" then
      ammo_turrets = ammo_turrets + 1
      local inventory = turret.get_inventory(defines.inventory.turret_ammo)
      if not inventory or inventory.is_empty() then
        empty = empty + 1
        if #positions < 5 then positions[#positions + 1] = gps(turret.position, surface) end
      else
        for _, item in pairs(inventory.get_contents()) do
          local quality = quality_name(item.quality)
          local key = item.name .. "@" .. quality
          local entry = ammo_by_key[key]
          if not entry then
            entry = { name = item.name, count = 0 }
            if quality ~= "normal" then entry.quality = quality end
            ammo_by_key[key] = entry
          end
          entry.count = entry.count + item.count
        end
      end
    end
  end
  local ammo = {}
  for _, entry in pairs(ammo_by_key) do ammo[#ammo + 1] = entry end
  table.sort(ammo, function(left, right) return left.count > right.count end)
  return { total = total, ammo_turrets = ammo_turrets, by_name = by_name, ammo = ammo, empty = empty, empty_positions = positions }
end

local function flows_of(surface)
  local list = {}
  local function add(kind, stats, wanted)
    local names = {}
    for name in pairs(stats.input_counts) do names[name] = true end
    for name in pairs(stats.output_counts) do names[name] = true end
    for name in pairs(names) do
      if wanted(name) then
        local produced = stats.get_flow_count { name = name, category = "input", precision_index = precision }
        local consumed = stats.get_flow_count { name = name, category = "output", precision_index = precision }
        if produced > 0 or consumed > 0 then
          list[#list + 1] = { name = name, kind = kind, produced_per_min = round(produced, 2), consumed_per_min = round(consumed, 2) }
        end
      end
    end
  end
  add("fluid", force.get_fluid_production_statistics(surface), function(name) return FUEL_FLUIDS[name] end)
  add("item", force.get_item_production_statistics(surface), function(name)
    if string.find(name, "asteroid%-chunk$") then return true end
    local item = prototypes.item[name]
    return item ~= nil and item.type == "ammo"
  end)
  table.sort(list, function(left, right) return left.name < right.name end)
  return list
end

local function hub_of(hub)
  local requests = {}
  for _, point in pairs(hub.get_logistic_point() or {}) do
    if point.mode == defines.logistic_mode.requester then requests = point_shortfalls(point) end
  end
  table.sort(requests, function(left, right) return left.missing > right.missing end)
  local inventory = hub.get_inventory(defines.inventory.hub_main)
  local items = inventory_summary(inventory) or {}
  local top = {}
  for i = 1, math.min(10, #items) do top[i] = items[i] end
  local summary = { slots = inventory and #inventory or 0, free_slots = inventory and inventory.count_empty_stacks() or 0, top_items = top }
  return requests, summary
end

local function platform_of(platform)
  local surface = platform.surface
  local hub = platform.hub
  local stops, interrupts = stops_of(platform)
  local ok, can_leave = pcall(platform.can_leave_current_location)
  local entry = {
    name = platform.name,
    surface = surface and surface.name or "",
    state = state_names[platform.state] or tostring(platform.state),
    speed = platform.speed,
    weight = platform.weight,
    waiting_on_delivery = ok and not can_leave or false,
    completed_trips = platform.completed_trips,
    has_hub = hub ~= nil and hub.valid and surface ~= nil,
    stops = stops,
    interrupts = interrupts,
  }
  if platform.space_location then entry.location = platform.space_location.name end
  local connection = platform.space_connection
  if connection then
    local from, to, progress = connection.from.name, connection.to.name, platform.distance or 0
    -- Distance runs from the connection's `from` end. Flip it when the last location passed was the `to` end.
    -- Without a last location, fall back to the current schedule stop being the `from` end.
    local last = platform.last_visited_space_location
    local flip
    if last then
      flip = last.name == to
    else
      local heading
      for _, stop in ipairs(stops) do
        if stop.current then heading = stop.station end
      end
      flip = heading == from
    end
    if flip then from, to, progress = to, from, 1 - progress end
    entry.route = { from = from, to = to, progress = round(progress, 3) }
  end
  if entry.has_hub then
    entry.hub_position = gps(hub.position, surface)
    entry.thrusters = thrusters_of(surface)
    entry.turrets = turrets_of(surface)
    entry.flows = flows_of(surface)
    entry.hub_requests, entry.hub_inventory = hub_of(hub)
  else
    entry.thrusters = { total = 0, statuses = {}, fuel = 0, oxidizer = 0 }
    entry.turrets = { total = 0, ammo_turrets = 0, by_name = {}, ammo = {}, empty = 0, empty_positions = {} }
    entry.flows = {}
    entry.hub_requests = {}
    entry.hub_inventory = { slots = 0, free_slots = 0, top_items = {} }
  end
  return entry
end

local platforms = {}
for _, platform in ipairs(selected) do platforms[#platforms + 1] = platform_of(platform) end

out {
  platforms = platforms,
  detail = detail,
  note = #all == 0 and "No space platforms yet." or nil,
}
