// Tells which playthrough a save belongs to. Every save of a game carries the same level-init.dat (the map as it was created).
import fs from 'node:fs'

const END_OF_DIRECTORY = 0x06054b50
const DIRECTORY_ENTRY = 0x02014b50
// The end record is 22 bytes plus a comment of up to 64 KB.
const MAX_END_SIZE = 22 + 0xffff

function readAt(fd: number, position: number, length: number): Buffer {
  const buffer = Buffer.alloc(length)
  return buffer.subarray(0, fs.readSync(fd, buffer, 0, length, position))
}

function initialMapChecksum(fd: number, size: number): string | null {
  const tail = readAt(fd, Math.max(0, size - MAX_END_SIZE), Math.min(size, MAX_END_SIZE))
  let end = tail.length - 22
  while (end >= 0 && tail.readUInt32LE(end) !== END_OF_DIRECTORY) end--
  if (end < 0) return null
  const directory = readAt(fd, tail.readUInt32LE(end + 16), tail.readUInt32LE(end + 12))
  let offset = 0
  while (offset + 46 <= directory.length && directory.readUInt32LE(offset) === DIRECTORY_ENTRY) {
    const nameEnd = offset + 46 + directory.readUInt16LE(offset + 28)
    if (directory.toString('utf8', offset + 46, nameEnd).endsWith('/level-init.dat'))
      return `${directory.readUInt32LE(offset + 16)}:${directory.readUInt32LE(offset + 24)}`
    offset = nameEnd + directory.readUInt16LE(offset + 30) + directory.readUInt16LE(offset + 32)
  }
  return null
}

/** Id shared by every save of one playthrough, read from the zip's file list. Null when the file isn't a readable save. */
export function playthroughId(file: string): string | null {
  let fd: number | null = null
  try {
    fd = fs.openSync(file, 'r')
    return initialMapChecksum(fd, fs.fstatSync(fd).size)
  } catch {
    // Being written, deleted, or damaged.
    return null
  } finally {
    if (fd !== null) fs.closeSync(fd)
  }
}
