local function research_info(tech)
  if not tech then return nil end
  return { name = tech.name, level = tech.level, progress = round(force.research_progress or 0, 3) }
end

local players = {}
for _, p in pairs(game.players) do
  players[#players + 1] = {
    name = p.name,
    connected = p.connected,
    surface = p.surface and p.surface.name,
    position = pos(p.position),
    has_character = p.character ~= nil,
    selected = p.selected and entity_ref(p.selected) or nil,
  }
end

local surfaces = {}
for _, s in pairs(game.surfaces) do
  local entry = { name = s.name }
  if s.platform then
    entry.platform = s.platform.name
    entry.space_location = s.platform.space_location and s.platform.space_location.name or nil
  end
  if s.planet then entry.planet = s.planet.name end
  entry.crafting_machines = s.count_entities_filtered { type = { "assembling-machine", "furnace", "rocket-silo" } }
  entry.mining_drills = s.count_entities_filtered { type = "mining-drill" }
  surfaces[#surfaces + 1] = entry
end
table.sort(surfaces, function(a, b) return a.crafting_machines > b.crafting_machines end)

local queue = {}
for _, tech in pairs(force.research_queue or {}) do queue[#queue + 1] = tech.name end

local recipe_prod = {}
for name, r in pairs(force.recipes) do
  if r.productivity_bonus and r.productivity_bonus > 0 then recipe_prod[name] = round(r.productivity_bonus, 3) end
end

local ticks = game.tick
out {
  factorio_tick = ticks,
  play_time = string.format("%dh %02dm", math.floor(ticks / 216000), math.floor(ticks / 3600) % 60),
  tick_paused = game.tick_paused,
  mods = script.active_mods,
  force = force.name,
  focus_player = player and player.name or nil,
  players = players,
  surfaces = surfaces,
  research = {
    current = research_info(force.current_research),
    queue = queue,
  },
  bonuses = {
    mining_drill_productivity = round(force.mining_drill_productivity_bonus, 3),
    laboratory_speed = round(force.laboratory_speed_modifier, 3),
    laboratory_productivity = round(force.laboratory_productivity_bonus, 3),
    worker_robot_speed = round(force.worker_robots_speed_modifier, 3),
    inserter_stack_size = force.inserter_stack_size_bonus,
    bulk_inserter_capacity = force.bulk_inserter_capacity_bonus,
    belt_stack_size = force.belt_stack_size_bonus,
    recipe_productivity = recipe_prod,
  },
}
