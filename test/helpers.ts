import os from 'node:os'
import path from 'node:path'

import { settingsFromEnv } from '../src/config.ts'
import { GameService } from '../src/service.ts'

/** A service that never reaches the game: no factorio.exe and empty temp folders. */
export function testService(): GameService {
  const root = path.join(os.tmpdir(), `fc-test-${process.pid}`)
  return new GameService(
    settingsFromEnv({
      factorioExe: null,
      userDataDir: path.join(root, 'user'),
      appHome: path.join(root, 'app'),
      port: 0,
    })
  )
}
