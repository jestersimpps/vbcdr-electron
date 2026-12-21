import { useEffect, useState } from 'react'
import { readProjects } from '@/lib/project-reads'
import type { AgentSession, ProjectCommitsInput } from '@/lib/activity-log'
import type { Project, StatsCommit } from '@/models/types'
import { useGitStore } from '@/stores/git-store'

export const LOG_DAYS = 30
export const OVERVIEW_DAYS = 7
const DAY_MS = 86_400_000

type HistoryProject = Pick<Project, 'id' | 'name' | 'path'>

interface DashboardHistory {
  commits: ProjectCommitsInput[]
  recentCommits: ProjectCommitsInput[]
  sessions: AgentSession[]
  latestTitle: Record<string, string>
  loading: boolean
}

const EMPTY: DashboardHistory = {
  commits: [], recentCommits: [], sessions: [], latestTitle: {}, loading: true
}

// Read each repository once per dashboard visit. The graph and per-commit
// file counts belong to GitTree and are only needed when a workspace opens.
export function useDashboardHistory(projects: Project[]): DashboardHistory {
  const [history, setHistory] = useState(EMPTY)

  useEffect(() => {
    if (!projects.length) return
    let cancelled = false
    const load = async (): Promise<void> => {
      setHistory(EMPTY)
      const now = Date.now()
      const since = new Date(now - LOG_DAYS * DAY_MS).toISOString()
      const week = now - OVERVIEW_DAYS * DAY_MS
      const archived: HistoryProject[] = await window.api.projects.listArchived().catch(() => [])
      if (cancelled) return
      const activeIds = new Set(projects.map((p) => p.id))
      const all = [...projects, ...archived.filter((p) => !activeIds.has(p.id))]

      const sessions = window.api.sessionSummary.list(all.map((p) => p.path), since)
        .catch(() => [] as AgentSession[])
        .then((rows: AgentSession[]) => {
          if (cancelled) return
          const latest = new Map<string, AgentSession>()
          for (const row of rows) {
            if (row.end >= week && row.end > (latest.get(row.projectPath)?.end ?? 0)) {
              latest.set(row.projectPath, row)
            }
          }
          const latestTitle: Record<string, string> = {}
          for (const p of projects) {
            const session = latest.get(p.path)
            if (session) latestTitle[p.id] = session.title
          }
          setHistory((h) => ({ ...h, sessions: rows, latestTitle }))
        })

      const commits = await readProjects(all, () => cancelled, async (p) => {
        const active = activeIds.has(p.id)
        const [rows, email] = await Promise.all([
          window.api.git.commitsSince(p.path, since) as Promise<StatsCommit[]>,
          window.api.git.userEmail(p.path) as Promise<string>,
          active ? useGitStore.getState().loadDashboardStatus(p.id, p.path).catch(() => {}) : undefined
        ])
        return {
          projectId: p.id,
          projectName: active ? p.name : `${p.name} (archived)`,
          projectPath: p.path,
          commits: email ? rows.filter((c) => c.authorEmail === email) : rows
        }
      })
      if (cancelled) return
      // git log --since uses committer time, even for rebased commits.
      const recentCommits = commits.filter((p) => activeIds.has(p.projectId)).map((p) => ({
        ...p,
        commits: p.commits.filter((c) => (c.committedAt ?? c.timestamp) >= week)
      }))
      setHistory((h) => ({ ...h, commits, recentCommits }))
      await sessions
      if (!cancelled) setHistory((h) => ({ ...h, loading: false }))
    }
    void load()
    return () => { cancelled = true }
  }, [projects])

  return history
}
