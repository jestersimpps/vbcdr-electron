import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const createWorker = vi.hoisted(() => vi.fn())
vi.mock('./session-reader.worker?nodeWorker', () => ({ default: createWorker }))

function fakeWorker() {
  return Object.assign(new EventEmitter(), { postMessage: vi.fn(), unref: vi.fn() })
}

beforeEach(() => {
  vi.resetModules()
  createWorker.mockReset()
})

describe('session reader', () => {
  it('routes concurrent responses by request id even if the second finishes first', async () => {
    const worker = fakeWorker()
    createWorker.mockReturnValue(worker)
    const { readSession } = await import('./session-reader')
    const history = readSession({ kind: 'history', paths: ['/project'], since: null })
    const usage = readSession({ kind: 'usage', cwd: '/project', start: 100 })
    expect(createWorker).toHaveBeenCalledTimes(1)
    const [[first], [second]] = worker.postMessage.mock.calls
    worker.emit('message', { id: second.id, result: null })
    worker.emit('message', { id: first.id, result: [] })
    expect(await Promise.all([history, usage])).toEqual([[], null])
  })

  it('rejects pending work on failure and ignores a late exit from the old worker', async () => {
    const first = fakeWorker()
    const replacement = fakeWorker()
    createWorker.mockReturnValueOnce(first).mockReturnValueOnce(replacement)
    const { readSession } = await import('./session-reader')
    const request = { kind: 'usage', cwd: '/project', start: null } as const
    const pending = readSession(request)
    first.emit('error', new Error('failed'))
    await expect(pending).rejects.toThrow('failed')
    const retry = readSession(request)
    first.emit('exit', 1)
    replacement.emit('message', { id: replacement.postMessage.mock.calls[0][0].id, result: null })
    await expect(retry).resolves.toBeNull()
  })
})
