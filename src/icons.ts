// Finds in-game icon PNGs in the Factorio install by prototype name (read-only).
// Icons stay in the user's install: they're served to the local dashboard, never copied or bundled.
import fs from 'node:fs'
import path from 'node:path'

// Load order of the official mods: later ones replace earlier icons of the same name.
export const MOD_ORDER = ['core', 'base', 'elevated-rails', 'quality', 'recycler', 'space-age']

// Prototypes whose icon file has a different name.
const ALIASES: Record<string, string> = {
  'stone-wall': 'wall',
  'raw-fish': 'fish',
  'heat-exchanger': 'heat-boiler',
  barrel: 'empty-barrel',
  'capture-robot-rocket': 'capture-bot',
  'landing-pad-unloading-bay': 'cargo-unloading-bay',
  'scrap-recycling': 'scrap',
}

// Technologies whose icon file has a different name. A name without a level covers every level not listed.
const TECHNOLOGY_ALIASES: Record<string, string> = {
  'artillery-shell-damage': 'artillery-damage',
  'artillery-shell-range': 'artillery-range',
  'artillery-shell-speed': 'artillery-speed',
  automation: 'automation-1',
  'efficiency-module': 'efficiency-module-1',
  'electric-energy-accumulators': 'electric-energy-acumulators',
  'follower-robot-count': 'follower-robots',
  'inserter-capacity-bonus': 'inserter-capacity',
  'landing-pad-unloading-bay': 'cargo-unloading-bay',
  logistics: 'logistics-1',
  'modular-armor': 'armor-making',
  modules: 'module',
  'physical-projectile-damage': 'physical-projectile-damage-2',
  'physical-projectile-damage-2': 'physical-projectile-damage-1',
  'physical-projectile-damage-3': 'physical-projectile-damage-1',
  'physical-projectile-damage-4': 'physical-projectile-damage-1',
  'planet-discovery-aquilo': 'aquilo',
  'planet-discovery-fulgora': 'fulgora',
  'planet-discovery-gleba': 'gleba',
  'planet-discovery-vulcanus': 'vulcanus',
  'plastic-bar-productivity': 'plastics-productivity',
  'productivity-module': 'productivity-module-1',
  'quality-module': 'quality-module-1',
  'speed-module': 'speed-module-1',
  'stellar-discovery-solar-system-edge': 'solar-system-edge',
  'stronger-explosives': 'stronger-explosives-3',
  'weapon-shooting-speed': 'weapon-shooting-speed-3',
  'weapon-shooting-speed-2': 'weapon-shooting-speed-1',
  'weapon-shooting-speed-3': 'weapon-shooting-speed-2',
  'weapon-shooting-speed-4': 'weapon-shooting-speed-2',
}

function walk(dir: string, found: Map<string, string>) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, found)
    else if (entry.name.endsWith('.png')) found.set(entry.name.slice(0, -4), full)
  }
}

export class IconIndex {
  private readonly dataDir: string
  private readonly indexes = new Map<string, Map<string, string>>()

  constructor(dataDir: string) {
    this.dataDir = dataDir
  }

  /** Every PNG under `<mod>/graphics/<folder>`, keyed by file name, built on first use. */
  private index(folder: 'icons' | 'technology' | 'achievement'): Map<string, string> {
    let files = this.indexes.get(folder)
    if (!files) {
      files = new Map()
      for (const mod of MOD_ORDER) {
        const dir = path.join(this.dataDir, mod, 'graphics', folder)
        if (fs.existsSync(dir)) walk(dir, files)
      }
      this.indexes.set(folder, files)
    }
    return files
  }

  /** Path of the icon for an item, fluid, entity, recipe, planet or signal name, or null if there isn't one. */
  find(name: string): string | null {
    const files = this.index('icons')
    const alias =
      ALIASES[name] ??
      (name.endsWith('-barrel')
        ? 'empty-barrel'
        : // Enemy files leave these out: small-worm.png, small-wriggler-premature.png.
          name.replace('-worm-turret', '-worm').replace('-pentapod', ''))
    // Virtual signal files use an underscore: signal-A -> signal_A.png, signal-each -> signal_each.png.
    return files.get(alias) ?? files.get(alias.replace(/^signal-/, 'signal_')) ?? null
  }

  /** Path of a technology's icon. Leveled technologies share one icon: "mining-productivity-3" -> "mining-productivity". */
  findTechnology(name: string): string | null {
    const files = this.index('technology')
    const lookup = (key: string) => files.get(TECHNOLOGY_ALIASES[key] ?? key)
    return lookup(name) ?? lookup(name.replace(/-\d+$/, '')) ?? null
  }

  /** Path of an achievement's icon, or null. */
  findAchievement(name: string): string | null {
    return this.index('achievement').get(name) ?? null
  }
}
