import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { useDashboardHistory } from './useDashboardHistory'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('dashboard history', () => {
  it('shares reads, keeps archives out of weekly stats and avoids per-commit diffs', async () => {
    const projects = Array.from({ length: 12 }, (_, i) => ({
      id: String(i), path: '/p/' + i, name: 'project ' + i, lastOpened: 0
    }))
    const now = Date.now()
    const old = now - 10 * 86_400_000
    let concurrent = 0
    let peak = 0
    const git = {
      ...window.api.git,
      isRepo: vi.fn(async () => true),
      commitsSince: vi.fn(async () => {
        peak = Math.max(peak, ++concurrent)
        await Promise.resolve()
        concurrent--
        return [
          { authorEmail: 'mine', timestamp: old, committedAt: now },
          { authorEmail: 'mine', timestamp: old, committedAt: old },
          { authorEmail: 'other', timestamp: now, committedAt: now }
        ]
      }),
      userEmail: vi.fn(async () => 'mine')
    }
    const list = vi.fn(async () => [
      { projectPath: '/p/1', end: old, title: 'old' },
      { projectPath: '/p/0', end: now, title: 'current' }
    ])
    vi.stubGlobal('api', {
      ...window.api,
      projects: { listArchived: async () => [...projects, { id: 'a', name: 'Archive', path: '/a' }] },
      git, sessionSummary: { list }
    })
    const { result } = renderHook(() => useDashboardHistory(projects))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(peak).toBeLessThanOrEqual(3)
    expect(git.commitsSince).toHaveBeenCalledTimes(13)
    expect(git.isRepo).toHaveBeenCalledTimes(13)
    expect(git.userEmail).toHaveBeenCalledTimes(13)
    expect(git.branches).toHaveBeenCalledTimes(12)
    expect(git.commits).not.toHaveBeenCalled()
    expect(git.commitsFileCounts).not.toHaveBeenCalled()
    expect(list).toHaveBeenCalledTimes(1)
    expect(result.current.latestTitle).toEqual({ '0': 'current' })
    expect(result.current.sessions).toHaveLength(2)
    expect(result.current.commits).toHaveLength(13)
    expect(result.current.commits.every((p) => p.commits.length === 2)).toBe(true)
    expect(result.current.recentCommits).toHaveLength(12)
    expect(result.current.recentCommits.every((p) => p.commits.length === 1 && p.projectId !== 'a')).toBe(true)
  })
})
