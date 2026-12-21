import { safeHandle } from '@main/ipc/safe-handle'
import { readSession } from '@main/services/session-reader'

export function registerSessionSummaryHandlers(): void {
  safeHandle(
    'session-summary:list',
    (_event, projectPaths: string[], sinceIso: string | null) => {
      return readSession({ kind: 'history', paths: projectPaths, since: sinceIso })
    }
  )
}
