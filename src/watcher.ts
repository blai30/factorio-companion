// Watches the saves folder and reports the last changed .zip once writes settle.
import { watch } from 'node:fs/promises'

export type WatchOptions = {
  signal: AbortSignal
  onChange: (file: string) => void
  debounceMs?: number
}

export async function watchSaves(
  dir: string,
  { signal, onChange, debounceMs = 2000 }: WatchOptions
): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  try {
    // Not persistent: the HTTP server keeps the process alive, the watcher shouldn't.
    for await (const event of watch(dir, {
      signal,
      persistent: false,
      ignore: (name) => !name.endsWith('.zip'),
    })) {
      const file = event.filename
      if (!file) continue
      clearTimeout(timer)
      timer = setTimeout(() => onChange(file), debounceMs)
    }
  } catch (err) {
    if ((err as Error).name !== 'AbortError') throw err
  }
}
