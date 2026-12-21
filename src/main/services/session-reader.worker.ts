import { parentPort } from 'node:worker_threads'
import { readCodexUsage } from './codex-usage-service'
import { readTranscriptUsage, type TranscriptUsage } from './transcript-usage-service'
import { getAgentSessions, type AgentSession } from './session-summary-service'
import type { TokenProvider } from './token-usage-service'

export type SessionRequest =
  | { kind: 'usage'; cwd: string; start: number | null; provider?: TokenProvider }
  | { kind: 'history'; paths: string[]; since: string | null }

export type SessionResult = TranscriptUsage | null | AgentSession[]

// The archive scans, JSON parsing and zstd subprocess must never block PTY I/O.
parentPort?.on('message', async ({ id, request }: { id: number; request: SessionRequest }) => {
  try {
    let result: SessionResult
    if (request.kind === 'history') {
      result = await getAgentSessions(request.paths, request.since)
    } else {
      const read = request.provider === 'codex' ? readCodexUsage : readTranscriptUsage
      result = read(request.cwd, request.start)
    }
    parentPort!.postMessage({ id, result })
  } catch (error) {
    parentPort!.postMessage({ id, error: String(error) })
  }
})
