-- Logistic robot networks: robot and charging counts, storage, and requests robots haven't filled yet.
-- Raw numbers only. src/logistics.ts picks the cause for each shortfall.

-- Rockets fill these, not robots.
local ROCKET_FED = { ["cargo-landing-pad"] = true, ["space-platform-hub"] = true }
local MAX_SHORTFALLS = 200

local surfaces, center, radius
if args.tag or args.position or args.radius then
  -- An area lives on one surface. With "*", search map tags on every surface (resolve_area does this when surface is unset).
  if args.surface == "*" or args.surface == "all" then args.surface = nil end
  local surface
  surface, center, radius = resolve_area(nil)
  surfaces = { surface }
else
  surfaces = get_surfaces(args.surface)
end

local function item_key(name, quality)
  return name .. "@" .. quality
end

-- A network counts as in the area when any of its cells is inside the search circle.
local function in_area(network)
  if not center then return true end
  for _, cell in pairs(network.cells) do
    local position = cell.owner.position
    local dx, dy = position.x - center.x, position.y - center.y
    if dx * dx + dy * dy <= radius * radius then return true end
  end
  return false
end

local function charging_summary(network, surface)
  local charging, waiting, mobile, ports, fixed_position = 0, 0, true, {}, nil
  for _, cell in pairs(network.cells) do
    charging = charging + cell.charging_robot_count
    waiting = waiting + cell.to_charge_robot_count
    if not cell.mobile then
      mobile = false
      fixed_position = fixed_position or gps(cell.owner.position, surface)
      ports[#ports + 1] = { position = gps(cell.owner.position, surface), waiting = cell.to_charge_robot_count }
    end
  end
  table.sort(ports, function(left, right) return left.waiting > right.waiting end)
  local busiest = {}
  for i = 1, math.min(3, #ports) do
    if ports[i].waiting > 0 then busiest[#busiest + 1] = ports[i] end
  end
  return { charging = charging, waiting = waiting, busiest_roboports = busiest }, #ports, mobile, fixed_position
end

local function storage_summary(network)
  local slots, free = 0, 0
  for _, chest in pairs(network.storages) do
    local inventory = chest.get_inventory(defines.inventory.chest)
    if inventory then
      slots = slots + #inventory
      free = free + inventory.count_empty_stacks()
    end
  end
  local items = {}
  for _, item in pairs(network.get_contents("storage")) do
    local entry = { name = item.name, count = item.count }
    if quality_name(item.quality) ~= "normal" then entry.quality = quality_name(item.quality) end
    items[#items + 1] = entry
  end
  table.sort(items, function(left, right) return left.count > right.count end)
  local top = {}
  for i = 1, math.min(10, #items) do top[i] = items[i] end
  return { slots = slots, free_slots = free, top_items = top }
end

local function shortfalls_of(network, surface)
  local by_item = {}
  for _, point in pairs(network.requester_points) do
    local owner = point.owner
    if point.enabled and point.filters and not ROCKET_FED[owner.type] then
      local incoming = {}
      for _, item in pairs(point.targeted_items_deliver) do
        incoming[item_key(item.name, quality_name(item.quality))] = item.count
      end
      for _, filter in pairs(point.filters) do
        if filter.name and (filter.type == nil or filter.type == "item") and filter.count > 0 then
          -- Quality comparators ("rare or better") are treated as the exact quality.
          local quality = filter.quality or "normal"
          local key = item_key(filter.name, quality)
          local ok, present = pcall(owner.get_item_count, { name = filter.name, quality = quality })
          local missing = filter.count - (ok and present or 0) - (incoming[key] or 0)
          if missing > 0 then
            local entry = by_item[key]
            if not entry then
              entry = { name = filter.name, quality = quality, missing = 0, requesters = 0, requester_positions = {} }
              by_item[key] = entry
            end
            entry.missing = entry.missing + missing
            entry.requesters = entry.requesters + 1
            if #entry.requester_positions < 5 then
              entry.requester_positions[#entry.requester_positions + 1] = gps(owner.position, surface)
            end
          end
        end
      end
    end
  end
  local list = {}
  for _, entry in pairs(by_item) do
    local supply = network.get_supply_counts({ name = entry.name, quality = entry.quality })
    entry.available_stock = supply.storage + supply["passive-provider"] + supply["active-provider"] + supply.buffer
    list[#list + 1] = entry
  end
  table.sort(list, function(left, right) return left.missing > right.missing end)
  local top = {}
  for i = 1, math.min(MAX_SHORTFALLS, #list) do top[i] = list[i] end
  return top
end

local networks = {}
local names = {}
for _, surface in ipairs(surfaces) do
  names[#names + 1] = surface.name
  for _, network in pairs(force.logistic_networks[surface.name] or {}) do
    if #network.cells > 0 and in_area(network) then
      local charging, roboports, mobile, fixed_position = charging_summary(network, surface)
      networks[#networks + 1] = {
        network_id = network.network_id,
        surface = surface.name,
        sample_position = fixed_position or gps(network.cells[1].owner.position, surface),
        roboports = roboports,
        mobile = mobile,
        logistic_robots = { total = network.all_logistic_robots, available = network.available_logistic_robots },
        construction_robots = { total = network.all_construction_robots, available = network.available_construction_robots },
        charging = charging,
        storage = storage_summary(network),
        shortfalls = shortfalls_of(network, surface),
      }
    end
  end
end
table.sort(networks, function(left, right) return left.logistic_robots.total > right.logistic_robots.total end)

out {
  networks = networks,
  note = #networks == 0 and ("No logistic networks on " .. table.concat(names, ", ") .. (center and " in this area." or ".")) or nil,
}
