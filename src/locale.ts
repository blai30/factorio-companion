// Reads in-game display names ("vulcanus" -> "Vulcanus") from the install's locale files (read-only).
import fs from 'node:fs'
import path from 'node:path'

import { MOD_ORDER } from './icons.ts'

// Locale sections holding prototype names. Earlier sections win when a name appears in several (an item and its entity).
const SECTIONS = [
  'item-name',
  'fluid-name',
  'entity-name',
  'recipe-name',
  'space-location-name',
  'virtual-signal-name',
  'quality-name',
  'technology-name',
  'tile-name',
]

/** Parses a locale .cfg file into its `[section]` -> key -> value tables. */
function parseCfg(text: string, into: Map<string, Map<string, string>>) {
  let section: Map<string, string> | undefined
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const header = line.match(/^\[([^\]]+)\]/)
    if (header?.[1]) {
      section = into.get(header[1]) ?? new Map()
      into.set(header[1], section)
      continue
    }
    const separator = line.indexOf('=')
    if (!section || separator < 1 || line.startsWith(';') || line.startsWith('#')) continue
    section.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim())
  }
}

function readLanguage(dataDir: string, language: string) {
  const sections = new Map<string, Map<string, string>>()
  for (const mod of MOD_ORDER) {
    const dir = path.join(dataDir, mod, 'locale', language)
    if (!fs.existsSync(dir)) continue
    for (const file of fs.readdirSync(dir)) {
      if (file.endsWith('.cfg')) parseCfg(fs.readFileSync(path.join(dir, file), 'utf8'), sections)
    }
  }
  return sections
}

/**
 * The game's language folder from the player's config.ini (`locale=de`), or the OS language when it's "auto".
 * Folders are a language ("de") or language-region ("pt-BR"), so both forms are tried.
 */
export function gameLanguage(dataDir: string, userDataDir: string): string {
  let setting = 'auto'
  try {
    const config = fs.readFileSync(path.join(userDataDir, 'config', 'config.ini'), 'utf8')
    setting = config.match(/^locale=(.+)$/m)?.[1]?.trim() ?? 'auto'
  } catch {
    // No config yet: the game uses the OS language too.
  }
  const tag = setting === 'auto' ? Intl.DateTimeFormat().resolvedOptions().locale : setting
  const candidates = [tag, tag.split('-')[0] ?? 'en']
  return candidates.find((c) => fs.existsSync(path.join(dataDir, 'core', 'locale', c))) ?? 'en'
}

/** Prototype name -> display name in `language`, with English for anything it lacks. Names built from parameters (`__1__ segment`) are skipped. */
export function loadNames(dataDir: string, language: string): Record<string, string> {
  const languages =
    language === 'en'
      ? [readLanguage(dataDir, 'en')]
      : [readLanguage(dataDir, language), readLanguage(dataDir, 'en')]
  const names: Record<string, string> = {}
  for (const sections of languages) {
    for (const section of SECTIONS) {
      for (const [key, value] of sections.get(section) ?? []) {
        if (!(key in names) && !value.includes('__')) names[key] = value
      }
    }
  }
  return names
}

export type AchievementText = {
  names: Record<string, string>
  descriptions: Record<string, string>
}

/** Achievement names and descriptions in `language`, with English for anything it lacks. Kept apart from `loadNames` because achievement names collide with technology names. */
export function loadAchievementText(dataDir: string, language: string): AchievementText {
  const languages =
    language === 'en'
      ? [readLanguage(dataDir, 'en')]
      : [readLanguage(dataDir, language), readLanguage(dataDir, 'en')]
  const text: AchievementText = { names: {}, descriptions: {} }
  for (const sections of languages) {
    for (const [section, into] of [
      ['achievement-name', text.names],
      ['achievement-description', text.descriptions],
    ] as const) {
      for (const [key, value] of sections.get(section) ?? []) into[key] ??= value
    }
  }
  return text
}
