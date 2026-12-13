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
    const alias = ALIASES[name] ?? (name.endsWith('-barrel') ? 'empty-barrel' : name)
    // Virtual signal files use an underscore: signal-A -> signal_A.png, signal-each -> signal_each.png.
    return files.get(alias) ?? files.get(alias.replace(/^signal-/, 'signal_')) ?? null
  }

  /** Path of a technology's icon. Leveled technologies share one icon: "mining-productivity-3" -> "mining-productivity". */
  findTechnology(name: string): string | null {
    const files = this.index('technology')
    return files.get(name) ?? files.get(name.replace(/-\d+$/, '')) ?? null
  }

  /** Path of an achievement's icon, or null. */
  findAchievement(name: string): string | null {
    return this.index('achievement').get(name) ?? null
  }
}
