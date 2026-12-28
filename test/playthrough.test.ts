import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { crc32 } from 'node:zlib'

import { listSaves, newestOfPlaythrough } from '../src/backend.ts'
import { playthroughId } from '../src/playthrough.ts'

/** An uncompressed zip with a save's level-init.dat, preceded by another file. */
function saveZip(name: string, map: string): Buffer {
  const local: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const [file, content] of [
    [`${name}/control.lua`, 'lua'],
    [`${name}/level-init.dat`, map],
  ] as const) {
    const fileName = Buffer.from(file)
    const data = Buffer.from(content)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt32LE(crc32(data), 14)
    header.writeUInt32LE(data.length, 18)
    header.writeUInt32LE(data.length, 22)
    header.writeUInt16LE(fileName.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    header.copy(entry, 16, 14, 28)
    entry.writeUInt32LE(offset, 42)
    local.push(header, fileName, data)
    directory.push(entry, fileName)
    offset += header.length + fileName.length + data.length
  }
  const entries = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt32LE(entries.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, entries, end])
}

function savesFolder(files: [name: string, map: string, minute: number][]) {
  const dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), 'fc-saves-'))
  for (const [name, map, minute] of files) {
    const file = path.join(dir.path, `${name}.zip`)
    fs.writeFileSync(file, saveZip(name, map))
    fs.utimesSync(file, minute * 60, minute * 60)
  }
  return dir
}

function pick(dir: string, name: string, includeAutosaves: boolean) {
  const saves = listSaves(dir)
  const chosen = saves.find((save) => save.name === name)!
  return newestOfPlaythrough(saves, chosen, includeAutosaves).name
}

describe('playthroughId', () => {
  it('is shared by saves of the same map only', () => {
    using dir = savesFolder([
      ['Base', 'map A', 1],
      ['_autosave1', 'map A', 2],
      ['Other', 'map B', 3],
    ])
    const id = (name: string) => playthroughId(path.join(dir.path, `${name}.zip`))
    assert.ok(id('Base'))
    assert.equal(id('Base'), id('_autosave1'))
    assert.notEqual(id('Base'), id('Other'))
  })

  it('is null for a missing or damaged file', () => {
    using dir = savesFolder([])
    const file = path.join(dir.path, 'Broken.zip')
    assert.equal(playthroughId(file), null)
    fs.writeFileSync(file, 'zip')
    assert.equal(playthroughId(file), null)
  })
})

describe('newestOfPlaythrough', () => {
  it("follows the playthrough's newest autosave and skips other games and manual saves", () => {
    using dir = savesFolder([
      ['Base', 'map A', 1],
      ['_autosave1', 'map A', 2],
      ['_autosave2', 'map A', 3],
      ['Base backup', 'map A', 4],
      ['_autosave3', 'map B', 5],
    ])
    assert.equal(pick(dir.path, 'Base', true), '_autosave2')
    assert.equal(pick(dir.path, 'Base', false), 'Base')
  })

  it('keeps the chosen save when it is newer than its autosaves', () => {
    using dir = savesFolder([
      ['_autosave1', 'map A', 1],
      ['Base', 'map A', 2],
    ])
    assert.equal(pick(dir.path, 'Base', true), 'Base')
  })

  it("keeps the chosen save when its playthrough can't be read", () => {
    using dir = savesFolder([['_autosave1', 'map A', 9_999_999]])
    fs.writeFileSync(path.join(dir.path, 'Base.zip'), 'zip')
    fs.utimesSync(path.join(dir.path, 'Base.zip'), 60, 60)
    assert.equal(pick(dir.path, 'Base', true), 'Base')
  })
})
