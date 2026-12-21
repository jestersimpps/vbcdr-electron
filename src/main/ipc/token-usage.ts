import { safeHandle } from '@main/ipc/safe-handle'
import {
  recordTokenSnapshot,
  resetTabTokenTracking,
  getDailyUsage,
  getEvents,
  type DailyTokenUsage,
  type TokenEvent,
  type TokenProvider
} from '@main/services/token-usage-service'
import { readSession } from '@main/services/session-reader'
import { getPtySpawnTime } from '@main/services/pty-manager'

export function registerTokenUsageHandlers(): void {
  safeHandle(
    'token-usage:record',
    (
      _event,
      tabId: string,
      projectId: string,
      tokens: number,
      provider?: TokenProvider
    ): void => {
      recordTokenSnapshot(tabId, projectId, tokens, provider)
    }
  )

  safeHandle('token-usage:reset-tab', (_event, tabId: string): void => {
    resetTabTokenTracking(tabId)
  })

  safeHandle(
    'token-usage:context',
    (_event, cwd: string, tabId?: string, provider?: TokenProvider) => {
      const sessionStartMs = tabId ? getPtySpawnTime(tabId) : null
      return readSession({ kind: 'usage', cwd, start: sessionStartMs, provider })
    }
  )

  safeHandle(
    'token-usage:daily',
    (_event, sinceIso: string | null): DailyTokenUsage[] => {
      return getDailyUsage(sinceIso)
    }
  )

  safeHandle(
    'token-usage:events',
    (_event, sinceIso: string | null): TokenEvent[] => {
      return getEvents(sinceIso)
    }
  )
}
