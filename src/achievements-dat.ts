// Reads Factorio's achievements.dat (read-only): one record per achievement with its saved progress.
// Format from the factorio-achievements skill's dat.py. Little-endian throughout.

export type DatRecord = { type: string; name: string; payload: Uint8Array }

// Payload size in bytes per record type. 0 means record-only: the record existing means earned.
const PAYLOAD_SIZES: Record<string, number> = {
  achievement: 0,
  'build-entity-achievement': 4,
  'change-surface-achievement': 1,
  'combat-robot-count-achievement': 4,
  'complete-objective-achievement': 0,
  'construct-with-robots-achievement': 8,
  'create-platform-achievement': 4,
  'deconstruct-with-robots-achievement': 4,
  'deliver-by-robots-achievement': 4,
  'deplete-resource-achievement': 4,
  'destroy-cliff-achievement': 4,
  'dont-build-entity-achievement': 5,
  'dont-craft-manually-achievement': 4,
  'dont-kill-manually-achievement': 2,
  'dont-research-before-researching-achievement': 2,
  'dont-use-entity-in-energy-production-achievement': 8,
  'equip-armor-achievement': 4,
  'group-attack-achievement': 4,
  'kill-achievement': 8,
  'module-transfer-achievement': 4,
  'place-equipment-achievement': 4,
  'player-damaged-achievement': 5,
  'produce-achievement': 8,
  'produce-per-hour-achievement': 8,
  'research-achievement': 0,
  'research-with-science-pack-achievement': 4,
  'shoot-achievement': 4,
  'space-connection-distance-traveled-achievement': 4,
  'train-path-achievement': 8,
  'use-entity-in-energy-production-achievement': 5,
  'use-item-achievement': 4,
}

// Counters stored as a double.
const DOUBLE_TYPES = new Set([
  'produce-achievement',
  'produce-per-hour-achievement',
  'kill-achievement',
  'train-path-achievement',
])

class Reader {
  offset = 0
  private readonly data: Uint8Array
  private readonly view: DataView

  constructor(data: Uint8Array) {
    this.data = data
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  }

  private need(size: number) {
    if (this.offset + size > this.data.length) throw new Error('achievements.dat ends early')
  }

  u8() {
    this.need(1)
    return this.view.getUint8(this.offset++)
  }

  u16() {
    this.need(2)
    const value = this.view.getUint16(this.offset, true)
    this.offset += 2
    return value
  }

  u32() {
    this.need(4)
    const value = this.view.getUint32(this.offset, true)
    this.offset += 4
    return value
  }

  bytes(size: number) {
    this.need(size)
    const value = this.data.subarray(this.offset, this.offset + size)
    this.offset += size
    return value
  }

  text() {
    return new TextDecoder('ascii').decode(this.bytes(this.u8()))
  }
}

export function parseAchievementsDat(data: Uint8Array): DatRecord[] {
  const reader = new Reader(data)
  reader.bytes(9)
  // Id table: type name, then (achievement name, id) pairs. Only the trailing list uses the ids.
  for (let group = reader.u16(); group > 0; group--) {
    reader.text()
    for (let entry = reader.u16(); entry > 0; entry--) {
      reader.text()
      reader.u16()
    }
  }
  const records: DatRecord[] = []
  for (let count = reader.u32(); count > 0; count--) {
    const type = reader.text()
    const name = reader.text()
    const size = PAYLOAD_SIZES[type]
    if (size === undefined) throw new Error(`Unknown achievement record type '${type}'`)
    records.push({ type, name, payload: reader.bytes(size) })
  }
  // Trailing id list, meaning unknown.
  for (let count = reader.u32(); count > 0; count--) reader.u16()
  if (reader.offset !== data.length)
    throw new Error(`Unexpected data after byte ${reader.offset} of achievements.dat`)
  return records
}

/** The progress counter in a record, or null when the payload isn't a counter. */
export function datCounter(record: DatRecord): number | null {
  const { payload } = record
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  if (DOUBLE_TYPES.has(record.type)) return view.getFloat64(0, true)
  // Robot construction holds the counter and a second value.
  if (record.type === 'construct-with-robots-achievement' || payload.length === 4)
    return view.getUint32(0, true)
  return null
}
