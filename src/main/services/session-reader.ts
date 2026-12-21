/// <reference types="electron-vite/node" />
import createSessionWorker from './session-reader.worker?nodeWorker'
import type { Worker } from 'node:worker_threads'
import type { SessionRequest, SessionResult } from './session-reader.worker'
import type { AgentSession } from './session-summary-service'
import type { TranscriptUsage } from './transcript-usage-service'

let worker: Worker | undefined
let nextId = 0
const pending = new Map<number, {
  resolve: (value: SessionResult) => void
  reject: (error: Error) => void
}>()

function startWorker(): Worker {
  const instance = createSessionWorker({})
  instance.on('message', ({ id, result, error }) => {
    const task = pending.get(id)
    if (!task) return
    pending.delete(id)
    if (error) task.reject(new Error(error))
    else task.resolve(result)
  })
  const failed = (error: Error): void => {
    if (worker !== instance) return
    worker = undefined
    for (const task of pending.values()) task.reject(error)
    pending.clear()
  }
  instance.on('error', failed)
  instance.on('exit', (code) => failed(new Error(`Session reader exited (${code})`)))
  instance.unref()
  return instance
}

export function readSession(request: Extract<SessionRequest, { kind: 'history' }>): Promise<AgentSession[]>
export function readSession(request: Extract<SessionRequest, { kind: 'usage' }>): Promise<TranscriptUsage | null>
export function readSession(request: SessionRequest): Promise<SessionResult> {
  return new Promise((resolve, reject) => {
    worker ??= startWorker()
    const id = nextId++
    worker.postMessage({ id, request })
    pending.set(id, { resolve, reject })
  })
}
