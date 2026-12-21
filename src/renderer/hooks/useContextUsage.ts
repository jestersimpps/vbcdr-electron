import { useEffect } from 'react'
import { useTerminalStore, providerIdForTab } from '@/stores/terminal-store'
import { markTranscriptDriven } from '@/lib/transcript-driven-tabs'

const POLL_INTERVAL_MS = 2000

export function useContextUsage(
  tabId: string | null,
  projectId: string | null,
  cwd: string | null
): void {
  useEffect(() => {
    if (!tabId || !cwd) return
    let cancelled = false
    let polling = false
    let lastRecorded: number | undefined

    const poll = async (): Promise<void> => {
      if (polling) return
      polling = true
      const providerId = providerIdForTab(tabId)
      const provider = providerId === 'codex' ? 'codex' : 'claude'
      const usage = await window.api.tokenUsage.context(cwd, tabId, provider).catch(() => null)
      polling = false
      if (cancelled || !usage) return
      markTranscriptDriven(tabId)
      useTerminalStore.getState().setTokenUsage(tabId, usage.contextTokens)
      if (projectId && lastRecorded !== usage.contextTokens) {
        lastRecorded = usage.contextTokens
        void window.api.tokenUsage.record(tabId, projectId, usage.contextTokens, provider)
          .catch(() => { lastRecorded = undefined })
      }
    }

    poll()
    const interval = setInterval(poll, POLL_INTERVAL_MS)
    return (): void => {
      cancelled = true
      clearInterval(interval)
    }
  }, [tabId, projectId, cwd])
}
