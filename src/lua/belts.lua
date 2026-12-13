-- Belt lanes in an area. phase=layout: lanes with lengths, connections, and contents. phase=sample: item ids, positions, and stack counts per lane.
-- Raw data only. src/belts.ts groups lanes into runs and measures flow.

local MAX_RADIUS = 48
local BELT_TYPES = { "transport-belt", "underground-belt", "splitter" }

local surface, center, radius = resolve_area(16)
if not center then error("Pass a position or map tag for a surface you're not on.") end
local requested = radius or 16
radius = math.min(requested, MAX_RADIUS)

local entities = surface.find_entities_filtered { position = center, radius = radius, type = BELT_TYPES, force = force }

local function lane_key(entity, index)
  return entity.unit_number .. ":" .. index
end

if args.phase == "sample" then
  local lanes = {}
  for _, entity in ipairs(entities) do
    for index = 1, entity.get_max_transport_line_index() do
      local ids, positions, counts = {}, {}, {}
      for _, item in ipairs(entity.get_transport_line(index).get_detailed_contents()) do
        ids[#ids + 1] = item.unique_id
        positions[#positions + 1] = round(item.position, 4)
        counts[#counts + 1] = item.stack.count
      end
      if #ids > 0 then lanes[lane_key(entity, index)] = { ids = ids, positions = positions, counts = counts } end
    end
  end
  out { tick = game.tick, lanes = lanes }
else
  local lanes = {}
  local found = {}
  for _, entity in ipairs(entities) do found[entity.unit_number] = true end
  for _, entity in ipairs(entities) do
    local speed = entity.prototype.belt_speed
    local next_entities = {}
    for _, neighbour in pairs(entity.belt_neighbours.outputs) do next_entities[#next_entities + 1] = neighbour.unit_number end
    -- belt_neighbours leaves out the other end of an underground pair, so add it from the entrance.
    if entity.type == "underground-belt" and entity.belt_to_ground_type == "input" then
      local exit = entity.underground_belt_neighbour
      if exit then next_entities[#next_entities + 1] = exit.unit_number end
    end
    -- A splitter with a priority or filter set isn't a plain balancer.
    local configured = false
    if entity.type == "splitter" then
      local ok, set = pcall(function()
        return entity.splitter_input_priority ~= "none" or entity.splitter_output_priority ~= "none" or entity.splitter_filter ~= nil
      end)
      configured = ok and set
    end
    -- A splitter with a belt neighbour outside the area can't be judged.
    local outside = false
    if entity.type == "splitter" then
      local ok, edge = pcall(function()
        local neighbours = entity.belt_neighbours
        for _, list in pairs({ neighbours.inputs, neighbours.outputs }) do
          for _, neighbour in pairs(list) do
            if not found[neighbour.unit_number] then return true end
          end
        end
        return false
      end)
      outside = ok and edge
    end
    for index = 1, entity.get_max_transport_line_index() do
      local line = entity.get_transport_line(index)
      local contents = {}
      for _, item in pairs(line.get_contents()) do contents[#contents + 1] = { name = item.name, count = item.count } end
      lanes[#lanes + 1] = {
        key = lane_key(entity, index),
        entity = entity.unit_number,
        type = entity.type,
        tier = entity.name,
        line = index,
        length = round(line.line_length, 4),
        speed = speed,
        x = round(entity.position.x, 2),
        y = round(entity.position.y, 2),
        direction = entity.direction,
        configured = configured or nil,
        outside = outside or nil,
        position = gps(entity.position, surface),
        next = next_entities,
        stacks = #line.get_detailed_contents(),
        contents = contents,
      }
    end
  end
  out {
    surface = surface.name,
    -- 4 decimals (not gps rounding) so the sample phase finds the same belts.
    center = { x = round(center.x, 4), y = round(center.y, 4) },
    radius = radius,
    clamped = requested > MAX_RADIUS or nil,
    stack_size = 1 + (force.belt_stack_size_bonus or 0),
    lanes = lanes,
    note = #lanes == 0 and "No belts in this area." or nil,
  }
end
