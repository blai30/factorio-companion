-- Achievement prototypes and the save facts that decide whether each one can still be earned. Read-only.

-- Some fields only exist on some achievement types.
local function get(object, key)
  local ok, value = pcall(function() return object[key] end)
  if ok then return value end
end

local function names(list)
  local result = {}
  for _, prototype in pairs(list or {}) do result[#result + 1] = prototype.name end
  return result
end

local achievements = {}
local forbidden = {}
for name, prototype in pairs(prototypes.achievement) do
  local entry = {
    name = name,
    type = prototype.type,
    order = prototype.order,
    amount = get(prototype, "amount"),
    count = get(prototype, "count"),
    minimum_distance = get(prototype, "minimum_distance"),
    within = get(prototype, "within"),
    objective_condition = get(prototype, "objective_condition"),
    limited_to_one_game = get(prototype, "limited_to_one_game"),
    allowed_without_fight = get(prototype, "allowed_without_fight"),
    research_all = get(prototype, "research_all"),
    dont_build = names(get(prototype, "dont_build")),
    dont_research = names(get(prototype, "dont_research")),
    research_with = names(get(prototype, "research_with")),
  }
  for _, entity in ipairs(entry.dont_build) do forbidden[entity] = true end
  achievements[#achievements + 1] = entry
end

-- Forbidden entities the force has built at least once on any surface.
local built = {}
for entity in pairs(forbidden) do
  for _, surface in pairs(game.surfaces) do
    if force.get_entity_build_count_statistics(surface).get_input_count(entity) > 0 then
      built[#built + 1] = entity
      break
    end
  end
end

local pack_set, researched, total = {}, 0, 0
for _, tech in pairs(force.technologies) do
  -- Infinite technologies never count as researched, so they would keep "research everything" out of reach.
  if tech.enabled and tech.prototype.max_level ~= 4294967295 then
    total = total + 1
    if tech.researched then
      researched = researched + 1
      for _, ingredient in pairs(tech.research_unit_ingredients) do pack_set[ingredient.name] = true end
    end
  end
end
local researched_packs = {}
for pack in pairs(pack_set) do researched_packs[#researched_packs + 1] = pack end

-- Items from `dont_research` lists that an enabled recipe produces (eg. production science pack unlocked).
-- Recycling recipes are skipped: recycling a science pack returns the pack itself.
local watched = {}
for _, entry in ipairs(achievements) do
  for _, item in ipairs(entry.dont_research) do watched[item] = true end
end
local unlocked_items = {}
if next(watched) then
  for _, recipe in pairs(force.recipes) do
    if recipe.enabled and not recipe.has_category("recycling") then
      for _, product in pairs(recipe.products) do
        if watched[product.name] then
          watched[product.name] = nil
          unlocked_items[#unlocked_items + 1] = product.name
        end
      end
      if not next(watched) then break end
    end
  end
end

-- Peaceful mode or no enemy bases on Nauvis turns off achievements that need a fight.
local enemies = true
local nauvis = game.surfaces["nauvis"]
if nauvis then
  local controls = nauvis.map_gen_settings.autoplace_controls or {}
  local bases = controls["enemy-base"]
  enemies = not nauvis.peaceful_mode and not (bases and bases.size == 0)
end

out {
  prototypes = achievements,
  ticks_played = game.ticks_played,
  tick = game.tick,
  finished = game.finished,
  finished_but_continuing = game.finished_but_continuing,
  rockets_launched = force.rockets_launched,
  built = built,
  researched_packs = researched_packs,
  unlocked_items = unlocked_items,
  technologies = { researched = researched, total = total },
  enemies = enemies,
}
