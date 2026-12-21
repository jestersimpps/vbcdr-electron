import { execFile as execFileCb } from 'child_process'
import { promisify } from 'util'
import path from 'path'
import fs from 'fs'
import type { GitCommit, GitBranch, GitFileStatus, GitCheckoutResult, GitCommitResult, BranchDriftInfo, ConflictInfo, GitOpResult, StatsCommit, LanguageTally, WorktreeBase, WorktreeState } from '@main/models/types'
import { EXT_TO_LANGUAGE } from '@main/services/language-map'
import { gitEnv } from '@main/services/git-env'

const execFile = promisify(execFileCb)
const SEPARATOR = '<<SEP>>'
const FORMAT = ['%H', '%h', '%s', '%an', '%ar', '%D', '%P'].join(SEPARATOR)

async function runGit(cwd: string, args: string[], timeout: number = 5000, maxBuffer: number = 10 * 1024 * 1024): Promise<string> {
  const { stdout } = await execFile('git', args, {
    cwd,
    encoding: 'utf-8',
    timeout,
    maxBuffer,
    env: gitEnv()
  })
  return stdout.trim()
}

async function runGitBuffer(cwd: string, args: string[], timeout: number = 10000, maxBuffer: number = 50 * 1024 * 1024): Promise<Buffer> {
  const { stdout } = await execFile('git', args, {
    cwd,
    encoding: 'buffer',
    timeout,
    maxBuffer,
    env: gitEnv()
  })
  return stdout as Buffer
}

async function runGitRemote(cwd: string, args: string[], timeout: number = 30000, maxBuffer: number = 10 * 1024 * 1024): Promise<string> {
  const { stdout, stderr } = await execFile('git', args, {
    cwd,
    encoding: 'utf-8',
    timeout,
    maxBuffer,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '1'
    }
  })
  return [stdout.trim(), stderr.trim()].filter(Boolean).join('\n')
}

export async function isGitRepo(cwd: string): Promise<boolean> {
  try {
    await runGit(cwd, ['rev-parse', '--is-inside-work-tree'])
    return true
  } catch {
    return false
  }
}

export async function getCommits(cwd: string, maxCount: number = 50): Promise<GitCommit[]> {
  try {
    const safeMax = Math.max(1, Math.min(Math.floor(maxCount), 1000))
    // Not `--all`: that walks every ref under refs/, including private
    // namespaces other tools write into the object store — e.g. per-turn
    // `refs/wonderful-code/checkpoints/<session>/turn/<n>` snapshots, prefetch
    // refs from `git maintenance`, and notes. Those are real commits on no
    // branch, and being the newest objects they crowd out actual history.
    const raw = await runGit(cwd, [
      'log',
      '--branches',
      '--remotes',
      '--tags',
      'HEAD',
      `--format=${FORMAT}`,
      `--max-count=${safeMax}`
    ])
    if (!raw) return []

    return raw.split('\n').map((line) => {
      const [hash, shortHash, message, author, date, refsRaw, parentsRaw] = line.split(SEPARATOR)
      const refs = refsRaw ? refsRaw.split(', ').filter(Boolean) : []
      const parents = parentsRaw ? parentsRaw.split(' ').filter(Boolean) : []
      return { hash, shortHash, message, author, date, refs, parents }
    })
  } catch {
    return []
  }
}

export async function getBranches(cwd: string): Promise<GitBranch[]> {
  try {
    const [currentBranch, raw] = await Promise.all([
      runGit(cwd, ['branch', '--show-current']).catch(() => ''),
      runGit(cwd, [
        'for-each-ref',
        `--format=%(refname)${SEPARATOR}%(committerdate:relative)${SEPARATOR}%(committerdate:iso-strict)`,
        '--sort=-committerdate',
        'refs/heads',
        'refs/remotes'
      ])
    ])
    if (!raw) return []

    return raw
      .split('\n')
      .filter((line) => line.trim() && !line.includes('refs/remotes/origin/HEAD'))
      .map((line) => {
        const [refname, relativeDate, isoDate] = line.split(SEPARATOR)
        const isRemote = refname.startsWith('refs/remotes/')
        const name = refname.replace(/^refs\/(heads|remotes)\//, '')
        const current = !isRemote && name === currentBranch
        return { name, current, remote: isRemote, date: relativeDate, isoDate }
      })
  } catch {
    return []
  }
}

const STATUS_PRIORITY: Record<GitFileStatus, number> = {
  untracked: 0,
  added: 1,
  renamed: 2,
  modified: 3,
  deleted: 4,
  conflict: 5
}

function parseFileStatus(x: string, y: string): GitFileStatus {
  if (x === '?' && y === '?') return 'untracked'
  if (x === 'U' || y === 'U' || (x === 'D' && y === 'D') || (x === 'A' && y === 'A'))
    return 'conflict'
  if (x === 'D' || y === 'D') return 'deleted'
  if (x === 'R' || y === 'R') return 'renamed'
  if (x === 'A') return 'added'
  return 'modified'
}

export async function getFileAtHead(cwd: string, absolutePath: string): Promise<string | null> {
  try {
    const relativePath = path.relative(cwd, absolutePath)
    if (relativePath.startsWith('..')) return null
    const buf = await runGitBuffer(cwd, ['show', `HEAD:${relativePath}`])
    return buf.toString('utf-8')
  } catch {
    return null
  }
}

export async function revertFile(cwd: string, absolutePath: string): Promise<GitCommitResult> {
  try {
    const relativePath = path.relative(cwd, absolutePath)
    if (!relativePath || relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
      return { success: false, error: 'Path is outside the project' }
    }
    await runGit(cwd, ['checkout', 'HEAD', '--', relativePath], 15000)
    return { success: true }
  } catch (err) {
    return { success: false, error: gitErrorMessage(err) }
  }
}

const GIT_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'avif'])
const GIT_AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a', 'wma', 'opus', 'webm', 'aiff', 'aif'])
const GIT_OFFICE_EXTS = new Set(['pdf', 'docx', 'xlsx', 'xls'])
const GIT_BASE64_EXTS = new Set([...GIT_IMAGE_EXTS, ...GIT_AUDIO_EXTS, ...GIT_OFFICE_EXTS])
const GIT_BINARY_EXTS = new Set([
  ...GIT_IMAGE_EXTS, 'svg',
  'woff', 'woff2', 'ttf', 'eot', 'otf',
  ...GIT_OFFICE_EXTS, 'pptx',
  ...GIT_AUDIO_EXTS,
  'zip', 'tar', 'gz',
  'mp4', 'mov', 'avi'
])

export interface GitFileBytes {
  content: string
  isBinary: boolean
}

function sniffBinary(buf: Buffer): boolean {
  return Buffer.isBuffer(buf) && buf.subarray(0, 8192).includes(0)
}

function readBytesFromGit(buf: Buffer, ext: string): GitFileBytes {
  if (GIT_BASE64_EXTS.has(ext)) return { content: buf.toString('base64'), isBinary: true }
  if (ext === 'svg') return { content: buf.toString('utf-8'), isBinary: true }
  if (GIT_BINARY_EXTS.has(ext)) return { content: '', isBinary: true }
  if (sniffBinary(buf)) return { content: '', isBinary: true }
  return { content: buf.toString('utf-8'), isBinary: false }
}

export async function getFileBytesAtHead(cwd: string, absolutePath: string): Promise<GitFileBytes | null> {
  try {
    const relativePath = path.relative(cwd, absolutePath)
    if (relativePath.startsWith('..')) return null
    const ext = path.extname(absolutePath).slice(1).toLowerCase()
    const buf = await runGitBuffer(cwd, ['show', `HEAD:${relativePath}`])
    return readBytesFromGit(buf, ext)
  } catch {
    return null
  }
}

export async function getFileBytesAtRef(cwd: string, ref: string, absolutePath: string): Promise<GitFileBytes | null> {
  try {
    const relativePath = path.relative(cwd, absolutePath)
    if (relativePath.startsWith('..')) return null
    const ext = path.extname(absolutePath).slice(1).toLowerCase()
    const buf = await runGitBuffer(cwd, ['show', `${ref}:${relativePath}`])
    return readBytesFromGit(buf, ext)
  } catch {
    return null
  }
}

export interface CommitChangedFile {
  path: string
  absolutePath: string
  status: GitFileStatus
}

export async function getCommitChangedFiles(cwd: string, hash: string): Promise<CommitChangedFile[]> {
  try {
    const parents = await runGit(cwd, ['rev-list', '--parents', '-n', '1', hash])
    const hasParent = parents.split(' ').length > 1
    const args = hasParent
      ? ['diff', '--name-status', '-M', `${hash}^`, hash]
      : ['diff-tree', '--no-commit-id', '--name-status', '-M', '-r', '--root', hash]
    const raw = await runGit(cwd, args, 15000, 50 * 1024 * 1024)
    if (!raw) return []

    const files: CommitChangedFile[] = []
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue
      const parts = line.split('\t')
      const code = parts[0][0]
      const filePath = parts[parts.length - 1]
      let status: GitFileStatus = 'modified'
      if (code === 'A') status = 'added'
      else if (code === 'D') status = 'deleted'
      else if (code === 'R') status = 'renamed'
      else if (code === 'M') status = 'modified'
      files.push({
        path: filePath,
        absolutePath: path.join(cwd, filePath),
        status
      })
    }
    return files.sort((a, b) => a.path.localeCompare(b.path))
  } catch {
    return []
  }
}

export interface DiffNumstat {
  additions: number
  deletions: number
}

function parseNumstat(raw: string, cwd: string): Record<string, DiffNumstat> {
  const out: Record<string, DiffNumstat> = {}
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    const parts = line.split('\t')
    if (parts.length < 3) continue
    const additions = parts[0] === '-' ? 0 : Number.parseInt(parts[0], 10) || 0
    const deletions = parts[1] === '-' ? 0 : Number.parseInt(parts[1], 10) || 0
    const filePath = parts[parts.length - 1]
    out[path.join(cwd, filePath)] = { additions, deletions }
  }
  return out
}

function countFileLines(absolutePath: string): number {
  try {
    const stat = fs.statSync(absolutePath)
    if (!stat.isFile()) return 0
    if (stat.size > 5 * 1024 * 1024) return 0
    const buf = fs.readFileSync(absolutePath)
    if (buf.includes(0)) return 0
    if (buf.length === 0) return 0
    let lines = 0
    for (let i = 0; i < buf.length; i++) if (buf[i] === 10) lines++
    if (buf[buf.length - 1] !== 10) lines++
    return lines
  } catch {
    return 0
  }
}

export async function getRangeChangedFiles(cwd: string, from: string, to: string): Promise<CommitChangedFile[]> {
  try {
    const raw = await runGit(cwd, ['diff', '--name-status', '-M', `${from}...${to}`], 15000, 50 * 1024 * 1024)
    if (!raw) return []

    const files: CommitChangedFile[] = []
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue
      const parts = line.split('\t')
      const code = parts[0][0]
      const filePath = parts[parts.length - 1]
      let status: GitFileStatus = 'modified'
      if (code === 'A') status = 'added'
      else if (code === 'D') status = 'deleted'
      else if (code === 'R') status = 'renamed'
      else if (code === 'M') status = 'modified'
      files.push({
        path: filePath,
        absolutePath: path.join(cwd, filePath),
        status
      })
    }
    return files.sort((a, b) => a.path.localeCompare(b.path))
  } catch {
    return []
  }
}

export async function getRangeNumstat(cwd: string, from: string, to: string): Promise<Record<string, DiffNumstat>> {
  try {
    const raw = await runGit(cwd, ['diff', '--numstat', '-M', `${from}...${to}`], 15000, 50 * 1024 * 1024)
    return parseNumstat(raw, cwd)
  } catch {
    return {}
  }
}

export async function getRangeHashes(cwd: string, from: string, to: string): Promise<string[]> {
  try {
    const raw = await runGit(cwd, ['rev-list', `${from}..${to}`])
    if (!raw) return []
    return raw.split('\n').filter((l) => l.length > 0)
  } catch {
    return []
  }
}

export async function getRangeFileCount(cwd: string, from: string, to: string): Promise<number> {
  try {
    const raw = await runGit(cwd, ['diff', '--name-only', '-M', `${from}...${to}`], 15000, 50 * 1024 * 1024)
    if (!raw) return 0
    return raw.split('\n').filter((l) => l.trim().length > 0).length
  } catch {
    return 0
  }
}

export async function getCommitsFileCounts(cwd: string, hashes: string[]): Promise<Record<string, number>> {
  if (hashes.length === 0) return {}
  try {
    const raw = await runGit(
      cwd,
      ['log', '--no-walk', '--name-only', '--format=__COMMIT__%H', ...hashes],
      15000,
      50 * 1024 * 1024
    )
    if (!raw) return {}
    const out: Record<string, number> = {}
    let currentHash: string | null = null
    let count = 0
    for (const line of raw.split('\n')) {
      if (line.startsWith('__COMMIT__')) {
        if (currentHash !== null) out[currentHash] = count
        currentHash = line.slice('__COMMIT__'.length)
        count = 0
      } else if (line.trim().length > 0) {
        count++
      }
    }
    if (currentHash !== null) out[currentHash] = count
    return out
  } catch {
    return {}
  }
}

export async function getDiffNumstat(cwd: string, hash?: string): Promise<Record<string, DiffNumstat>> {
  try {
    if (hash) {
      const parents = await runGit(cwd, ['rev-list', '--parents', '-n', '1', hash])
      const hasParent = parents.split(' ').length > 1
      const args = hasParent
        ? ['diff', '--numstat', '-M', `${hash}^`, hash]
        : ['diff-tree', '--no-commit-id', '--numstat', '-M', '-r', '--root', hash]
      const raw = await runGit(cwd, args, 15000, 50 * 1024 * 1024)
      return parseNumstat(raw, cwd)
    }

    const trackedRaw = await runGit(cwd, ['diff', '--numstat', 'HEAD'], 15000, 50 * 1024 * 1024)
    const result = parseNumstat(trackedRaw, cwd)

    const statusRaw = await runGit(cwd, ['status', '--porcelain'])
    for (const line of statusRaw.split('\n')) {
      if (line.length < 4) continue
      if (line[0] !== '?' || line[1] !== '?') continue
      const filePath = line.slice(3)
      const absPath = path.join(cwd, filePath)
      result[absPath] = { additions: countFileLines(absPath), deletions: 0 }
    }

    return result
  } catch {
    return {}
  }
}

export async function getStatus(cwd: string): Promise<Record<string, GitFileStatus>> {
  try {
    const { stdout: raw } = await execFile('git', ['status', '--porcelain', '-z'], {
      cwd,
      encoding: 'utf-8',
      timeout: 5000,
      maxBuffer: 10 * 1024 * 1024,
      env: gitEnv()
    })
    if (!raw) return {}

    const statusMap: Record<string, GitFileStatus> = {}

    const entries = raw.split('\0')
    for (let i = 0; i < entries.length; i++) {
      const line = entries[i]
      if (line.length < 4) continue
      const x = line[0]
      const y = line[1]
      const filePath = line.slice(3)
      if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
        i++
      }
      const status = parseFileStatus(x, y)

      const absPath = path.join(cwd, filePath)
      statusMap[absPath] = status

      let dir = path.dirname(absPath)
      while (dir !== cwd && dir.startsWith(cwd)) {
        const existing = statusMap[dir]
        if (!existing || STATUS_PRIORITY[status] > STATUS_PRIORITY[existing]) {
          statusMap[dir] = status
        }
        dir = path.dirname(dir)
      }
    }

    return statusMap
  } catch {
    return {}
  }
}

async function isDirty(cwd: string): Promise<boolean> {
  try {
    const raw = await runGit(cwd, ['status', '--porcelain'])
    return raw.length > 0
  } catch {
    return false
  }
}

export async function checkoutBranch(cwd: string, branchName: string): Promise<GitCheckoutResult> {
  let stashed = false
  try {
    if (await isDirty(cwd)) {
      await runGit(cwd, ['stash', 'push', '-m', 'vbcdr-auto-stash'])
      stashed = true
    }

    const isRemote = branchName.includes('/')
    if (isRemote) {
      const localName = branchName.replace(/^[^/]+\//, '')
      try {
        await runGit(cwd, ['checkout', localName])
      } catch {
        await runGit(cwd, ['checkout', '-b', localName, '--track', `remotes/${branchName}`])
      }
    } else {
      await runGit(cwd, ['checkout', branchName])
    }

    if (stashed) {
      try {
        await runGit(cwd, ['stash', 'pop'])
      } catch {
        // stash pop conflict — leave stash, user can resolve
      }
    }

    return { success: true, branch: branchName, stashed }
  } catch (err) {
    if (stashed) {
      try { await runGit(cwd, ['stash', 'pop']) } catch {}
    }
    return { success: false, branch: branchName, stashed, error: (err as Error).message }
  }
}

export async function getDefaultBranch(cwd: string): Promise<string> {
  try {
    const ref = await runGit(cwd, ['symbolic-ref', 'refs/remotes/origin/HEAD'])
    return ref.replace('refs/remotes/origin/', '')
  } catch {
    try {
      await runGit(cwd, ['rev-parse', '--verify', 'refs/heads/main'])
      return 'main'
    } catch {
      return 'master'
    }
  }
}

export async function getDiffSummary(cwd: string, baseBranch: string): Promise<string> {
  try {
    const currentBranch = await runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])
    const log = await runGit(cwd, ['log', '--oneline', `${baseBranch}..${currentBranch}`])
    const stat = await runGit(cwd, ['diff', '--stat', `${baseBranch}...${currentBranch}`])
    return `Commits:\n${log}\n\nChanges:\n${stat}`
  } catch (err) {
    return `Error getting diff summary: ${(err as Error).message}`
  }
}

export async function fetchRemote(cwd: string): Promise<void> {
  try {
    const lockPath = path.join(cwd, '.git', 'index.lock')
    if (fs.existsSync(lockPath)) return
    await runGit(cwd, ['fetch', '--quiet'], 15000)
  } catch {
    // silent fail for background fetch
  }
}

export async function getBranchDrift(cwd: string): Promise<BranchDriftInfo> {
  try {
    const branch = await runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])
    const upstream = await runGit(cwd, ['rev-parse', '--abbrev-ref', `${branch}@{upstream}`])
    const raw = await runGit(cwd, ['rev-list', '--left-right', '--count', `${branch}...${upstream}`])
    const [aheadStr, behindStr] = raw.split(/\s+/)
    const ahead = parseInt(aheadStr, 10) || 0
    const behind = parseInt(behindStr, 10) || 0
    return { ahead, behind, diverged: ahead > 0 && behind > 0, remoteBranch: upstream }
  } catch {
    return { ahead: 0, behind: 0, diverged: false, remoteBranch: null }
  }
}

export async function getConflicts(cwd: string): Promise<ConflictInfo[]> {
  try {
    const raw = await runGit(cwd, ['status', '--porcelain'])
    if (!raw) return []

    return raw
      .split('\n')
      .filter((line) => {
        if (line.length < 4) return false
        const x = line[0]
        const y = line[1]
        return x === 'U' || y === 'U' || (x === 'D' && y === 'D') || (x === 'A' && y === 'A')
      })
      .map((line) => {
        const filePath = line.slice(3).split(' -> ').pop()!
        return { path: filePath, absolutePath: path.join(cwd, filePath) }
      })
  } catch {
    return []
  }
}

function gitErrorMessage(err: unknown): string {
  const e = err as { stderr?: string; stdout?: string; message?: string; killed?: boolean }
  const stderr = (e.stderr ?? '').trim()
  const stdout = (e.stdout ?? '').trim()
  // A command killed on its timeout says nothing on either stream, so its
  // message is the bare command line and the failure reads as unexplained.
  if (e.killed && !stderr && !stdout) {
    return `timed out running ${(e.message ?? '').replace(/^Command failed: /, '') || 'a git command'}`
  }
  return stderr || stdout || e.message || 'git command failed'
}

export async function pull(cwd: string): Promise<GitOpResult> {
  try {
    const output = await runGitRemote(cwd, ['pull'], 30000)
    return { ok: true, output }
  } catch (err) {
    return { ok: false, output: '', error: gitErrorMessage(err) }
  }
}

export async function push(cwd: string): Promise<GitOpResult> {
  try {
    const output = await runGitRemote(cwd, ['push'], 30000)
    return { ok: true, output }
  } catch (err) {
    return { ok: false, output: '', error: gitErrorMessage(err) }
  }
}

export async function rebaseRemote(cwd: string): Promise<GitOpResult> {
  try {
    const output = await runGitRemote(cwd, ['pull', '--rebase'], 30000)
    return { ok: true, output }
  } catch (err) {
    return { ok: false, output: '', error: gitErrorMessage(err) }
  }
}

export async function commitAll(cwd: string, message: string): Promise<GitCommitResult> {
  try {
    await runGit(cwd, ['add', '-A'], 15000)
    await runGit(cwd, ['commit', '-m', message], 15000)
    const hash = await runGit(cwd, ['rev-parse', 'HEAD'])
    return { success: true, hash }
  } catch (err) {
    return { success: false, error: (err as Error).message }
  }
}

export async function commitPaths(cwd: string, message: string, absolutePaths: string[]): Promise<GitCommitResult> {
  try {
    if (absolutePaths.length === 0) {
      return { success: false, error: 'No files selected to commit' }
    }
    const relativePaths = absolutePaths.map((p) => path.relative(cwd, p))
    await runGit(cwd, ['reset', '--', '.'], 15000)
    await runGit(cwd, ['add', '--', ...relativePaths], 15000)
    await runGit(cwd, ['commit', '--only', '-m', message, '--', ...relativePaths], 15000)
    const hash = await runGit(cwd, ['rev-parse', 'HEAD'])
    return { success: true, hash }
  } catch (err) {
    return { success: false, error: (err as Error).message }
  }
}

export async function getFirstChangedLine(cwd: string, absolutePath: string): Promise<number | null> {
  try {
    const relativePath = path.relative(cwd, absolutePath)
    if (relativePath.startsWith('..')) return null
    const raw = await runGit(cwd, ['diff', '--unified=0', 'HEAD', '--', relativePath])
    if (!raw) {
      const untracked = await runGit(cwd, ['ls-files', '--others', '--exclude-standard', '--', relativePath])
      return untracked ? 1 : null
    }
    const match = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)/m)
    return match ? parseInt(match[1], 10) || 1 : null
  } catch {
    return null
  }
}

const STATS_FORMAT = ['%H', '%at', '%ct', '%ae', '%an', '%s'].join('<<SEP>>')

export async function getCommitsSince(cwd: string, sinceIso: string | null): Promise<StatsCommit[]> {
  try {
    const args = ['log', '--all', `--format=${STATS_FORMAT}`, '--no-merges']
    if (sinceIso) args.push(`--since=${sinceIso}`)
    const raw = await runGit(cwd, args, 15000)
    if (!raw) return []

    return raw.split('\n').map((line) => {
      const [hash, tsRaw, committedAt, authorEmail, authorName, message] = line.split('<<SEP>>')
      return {
        hash,
        timestamp: parseInt(tsRaw, 10) * 1000,
        committedAt: parseInt(committedAt, 10) * 1000,
        authorEmail: authorEmail ?? '',
        authorName: authorName ?? '',
        message: message ?? ''
      }
    })
  } catch {
    return []
  }
}

export async function getUserEmail(cwd: string): Promise<string> {
  try {
    return await runGit(cwd, ['config', 'user.email'])
  } catch {
    return ''
  }
}

async function isTracked(cwd: string, relativePath: string): Promise<boolean> {
  try {
    await execFile('git', ['ls-files', '--error-unmatch', '--', relativePath], {
      cwd,
      encoding: 'utf-8',
      timeout: 5000,
      env: gitEnv()
    })
    return true
  } catch {
    return false
  }
}

export async function addToGitignore(cwd: string, absolutePath: string): Promise<GitCommitResult> {
  try {
    const relativePath = path.relative(cwd, absolutePath)
    if (!relativePath || relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
      return { success: false, error: 'Path is outside the project' }
    }

    const entry = relativePath.split(path.sep).join('/')
    const gitignorePath = path.join(cwd, '.gitignore')

    let existing = ''
    try {
      existing = await fs.promises.readFile(gitignorePath, 'utf-8')
    } catch {
      existing = ''
    }

    const lines = existing.split('\n').map((l) => l.trim())
    if (!lines.includes(entry)) {
      const needsNewline = existing.length > 0 && !existing.endsWith('\n')
      const toAppend = (needsNewline ? '\n' : '') + entry + '\n'
      await fs.promises.appendFile(gitignorePath, toAppend, 'utf-8')
    }

    if (await isTracked(cwd, relativePath)) {
      await runGit(cwd, ['rm', '--cached', '--', relativePath])
    }

    return { success: true }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { success: false, error: message }
  }
}

export async function listGitignore(cwd: string): Promise<string[]> {
  try {
    const gitignorePath = path.join(cwd, '.gitignore')
    const content = await fs.promises.readFile(gitignorePath, 'utf-8')
    return content
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('#'))
  } catch {
    return []
  }
}

export async function removeFromGitignore(cwd: string, entry: string): Promise<GitCommitResult> {
  try {
    const target = entry.trim()
    if (!target) return { success: false, error: 'Empty entry' }

    const gitignorePath = path.join(cwd, '.gitignore')
    let existing = ''
    try {
      existing = await fs.promises.readFile(gitignorePath, 'utf-8')
    } catch {
      return { success: false, error: '.gitignore not found' }
    }

    const endsWithNewline = existing.endsWith('\n')
    const lines = existing.split('\n')
    const filtered = lines.filter((l) => l.trim() !== target)

    if (filtered.length === lines.length) {
      return { success: false, error: 'Entry not found' }
    }

    let next = filtered.join('\n')
    if (endsWithNewline && !next.endsWith('\n')) next += '\n'
    if (!endsWithNewline && next.endsWith('\n')) next = next.slice(0, -1)

    await fs.promises.writeFile(gitignorePath, next, 'utf-8')
    return { success: true }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { success: false, error: message }
  }
}

export async function getLanguageTally(cwd: string): Promise<LanguageTally> {
  try {
    const raw = await runGit(cwd, ['ls-files'], 15000, 50 * 1024 * 1024)
    if (!raw) return {}

    const tally: LanguageTally = {}
    for (const file of raw.split('\n')) {
      const dot = file.lastIndexOf('.')
      if (dot < 0 || dot === file.length - 1) continue
      const slash = file.lastIndexOf('/')
      if (dot < slash) continue
      const ext = file.slice(dot + 1).toLowerCase()
      const lang = EXT_TO_LANGUAGE[ext]
      if (!lang) continue
      tally[lang] = (tally[lang] ?? 0) + 1
    }
    return tally
  } catch {
    return {}
  }
}

const WORKTREES_DIR = '.worktrees'
const WORKTREES_GITIGNORE_ENTRY = `${WORKTREES_DIR}/`

function generateWorktreeBranchName(): string {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  const shortId = Math.random().toString(36).slice(2, 8)
  return `llm/${stamp}-${shortId}`
}

export async function ensureWorktreesGitignored(projectPath: string): Promise<void> {
  const gitignorePath = path.join(projectPath, '.gitignore')
  let existing = ''
  try {
    existing = await fs.promises.readFile(gitignorePath, 'utf-8')
  } catch {
    existing = ''
  }
  const lines = existing.split('\n').map((l) => l.trim())
  if (lines.includes(WORKTREES_GITIGNORE_ENTRY) || lines.includes(WORKTREES_DIR)) return
  const needsNewline = existing.length > 0 && !existing.endsWith('\n')
  const toAppend = `${needsNewline ? '\n' : ''}# LLM tab worktrees\n${WORKTREES_GITIGNORE_ENTRY}\n`
  await fs.promises.appendFile(gitignorePath, toAppend, 'utf-8')
}

/**
 * `.git/info/exclude` rather than `.gitignore`: it is never tracked, so it can
 * never dirty a branch, and worktrees share the common git dir so one entry
 * covers every worktree of the repo.
 */
export async function ensureInfoExclude(projectPath: string, entry: string): Promise<void> {
  const commonDir = path.resolve(projectPath, await runGit(projectPath, ['rev-parse', '--git-common-dir']))
  const infoDir = path.join(commonDir, 'info')
  const excludePath = path.join(infoDir, 'exclude')
  let existing = ''
  try {
    existing = await fs.promises.readFile(excludePath, 'utf-8')
  } catch {
    existing = ''
  }
  const lines = existing.split('\n').map((l) => l.trim())
  if (lines.includes(entry)) return
  await fs.promises.mkdir(infoDir, { recursive: true })
  const needsNewline = existing.length > 0 && !existing.endsWith('\n')
  const toAppend = `${needsNewline ? '\n' : ''}# vbcdr stage output\n${entry}\n`
  await fs.promises.appendFile(excludePath, toAppend, 'utf-8')
}

export interface CreatedWorktree {
  path: string
  branch: string
}

async function refExists(cwd: string, ref: string): Promise<boolean> {
  try {
    await runGit(cwd, ['rev-parse', '--verify', '--quiet', ref])
    return true
  } catch {
    return false
  }
}

async function isAncestor(cwd: string, ancestor: string, descendant: string): Promise<boolean> {
  try {
    await runGit(cwd, ['merge-base', '--is-ancestor', ancestor, descendant])
    return true
  } catch {
    return false
  }
}

/**
 * Fast-forward only, and through `fetch branch:branch` when the branch is not
 * the one checked out, so the user's checkout is never switched, merged into or
 * left mid-operation. A local branch that is merely ahead of origin counts as synced.
 */
async function fastForwardFromOrigin(projectPath: string, branch: string): Promise<string | null> {
  try {
    const remotes = await runGit(projectPath, ['remote'])
    if (!remotes.split('\n').includes('origin')) return null
    const current = await runGit(projectPath, ['rev-parse', '--abbrev-ref', 'HEAD'])
    if (current === branch) {
      await runGitRemote(projectPath, ['pull', '--ff-only', 'origin', branch], 30000)
      return null
    }
    await runGitRemote(projectPath, ['fetch', 'origin', branch], 30000)
    if (await isAncestor(projectPath, `origin/${branch}`, branch)) return null
    await runGitRemote(projectPath, ['fetch', 'origin', `${branch}:${branch}`], 30000)
    return null
  } catch (err) {
    return gitErrorMessage(err)
  }
}

/** A failed sync is reported, not thrown: offline or diverged, the ticket still gets a worktree from the local branch. */
export async function syncDefaultBranch(projectPath: string): Promise<WorktreeBase> {
  const branch = await getDefaultBranch(projectPath)
  const syncError = await fastForwardFromOrigin(projectPath, branch)
  if (await refExists(projectPath, `refs/heads/${branch}`)) return { ref: branch, syncError }
  if (await refExists(projectPath, `refs/remotes/origin/${branch}`)) return { ref: `origin/${branch}`, syncError }
  return { ref: 'HEAD', syncError }
}

export async function createWorktree(projectPath: string, branchName?: string, baseRef?: string): Promise<CreatedWorktree> {
  const branch = branchName?.trim() || generateWorktreeBranchName()
  const worktreePath = path.join(projectPath, WORKTREES_DIR, branch)
  await ensureWorktreesGitignored(projectPath)
  const args = ['worktree', 'add', '-b', branch, worktreePath]
  await runGit(projectPath, baseRef ? [...args, baseRef] : args, 30000)
  return { path: worktreePath, branch }
}

/** A finished ticket keeps its branch but not its folder; this gives the branch a folder again. */
export async function addWorktreeForBranch(projectPath: string, branch: string): Promise<CreatedWorktree> {
  const worktreePath = path.join(projectPath, WORKTREES_DIR, branch)
  await ensureWorktreesGitignored(projectPath)
  await runGit(projectPath, ['worktree', 'prune'], 15000)
  await runGit(projectPath, ['worktree', 'add', worktreePath, branch], 30000)
  return { path: worktreePath, branch }
}

/** A monorepo checkout takes tens of seconds to walk, and the default budget is five. */
const STATUS_TIMEOUT_MS = 60_000

/**
 * Commits whatever the worktree still holds and returns the resulting HEAD.
 * Hooks are skipped: this is a safety net for work about to lose its folder,
 * and a failing lint hook must not be the reason it is lost.
 */
export async function commitWorktreeWork(worktreePath: string, message: string): Promise<GitOpResult> {
  try {
    const dirty = await runGit(worktreePath, ['status', '--porcelain'], STATUS_TIMEOUT_MS)
    if (dirty) {
      await runGit(worktreePath, ['add', '-A'], 15000)
      await runGit(worktreePath, ['commit', '--no-verify', '-m', message], 30000)
    }
    return { ok: true, output: await runGit(worktreePath, ['rev-parse', 'HEAD']) }
  } catch (err) {
    return { ok: false, output: '', error: gitErrorMessage(err) }
  }
}

/** The agent may have detached HEAD or switched branches inside the worktree; the ticket's branch must still end up holding its work. */
export async function pointBranchAt(projectPath: string, branch: string, commit: string): Promise<GitOpResult> {
  try {
    if (await refExists(projectPath, `refs/heads/${branch}`)) {
      const current = await runGit(projectPath, ['rev-parse', `refs/heads/${branch}`])
      if (current === commit) return { ok: true, output: branch }
    }
    await runGit(projectPath, ['branch', '-f', branch, commit], 15000)
    return { ok: true, output: branch }
  } catch (err) {
    return { ok: false, output: '', error: gitErrorMessage(err) }
  }
}

export async function renameBranch(cwd: string, oldName: string, newName: string): Promise<GitOpResult> {
  try {
    const output = await runGit(cwd, ['branch', '-m', oldName, newName], 15000)
    return { ok: true, output }
  } catch (err) {
    return { ok: false, output: '', error: gitErrorMessage(err) }
  }
}

function isConflictStatusLine(line: string): boolean {
  if (line.length < 4) return false
  const x = line[0]
  const y = line[1]
  return x === 'U' || y === 'U' || (x === 'D' && y === 'D') || (x === 'A' && y === 'A')
}

export async function getWorktreeState(worktreePath: string): Promise<WorktreeState> {
  if (!fs.existsSync(worktreePath)) return { exists: false, hasChanges: false, conflictPaths: [] }
  try {
    const raw = await runGit(worktreePath, ['status', '--porcelain'], STATUS_TIMEOUT_MS)
    const lines = raw ? raw.split('\n') : []
    const conflictPaths = lines.filter(isConflictStatusLine).map((line) => line.slice(3).split(' -> ').pop()!)
    return { exists: true, hasChanges: lines.length > 0, conflictPaths }
  } catch {
    // A status that failed is not evidence the worktree is gone: callers untrack
    // what does not exist, and one that still has a folder has work to keep.
    return { exists: fs.existsSync(worktreePath), hasChanges: true, conflictPaths: [] }
  }
}

/**
 * Deleting a checkout is minutes of work, not seconds: a monorepo worktree with
 * its dependencies installed is hundreds of megabytes of small files. A removal
 * killed partway leaves the worktree half deleted, which git then refuses to
 * finish, so the budget has to cover the slowest real case.
 */
const WORKTREE_REMOVE_TIMEOUT_MS = 10 * 60_000

/**
 * Both callers have already decided the folder goes, so a git removal that
 * bails — on a worktree an earlier attempt left half deleted, or one git will
 * not touch — falls back to deleting the folder and pruning the metadata.
 */
async function removeWorktreeFolder(projectPath: string, worktreePath: string): Promise<void> {
  try {
    await runGit(projectPath, ['worktree', 'remove', '--force', worktreePath], WORKTREE_REMOVE_TIMEOUT_MS)
  } catch (err) {
    if (!fs.existsSync(worktreePath)) return
    try {
      await fs.promises.rm(worktreePath, { recursive: true, force: true })
    } catch {
      // The folder is what stands in the way, so its own error is the honest
      // one only when git had nothing to say.
      throw err
    }
  }
}

export async function removeWorktree(projectPath: string, worktreePath: string, branch: string, deleteBranch: boolean): Promise<GitOpResult> {
  try {
    if (fs.existsSync(worktreePath)) await removeWorktreeFolder(projectPath, worktreePath)
    await runGit(projectPath, ['worktree', 'prune'], 15000)
    if (deleteBranch) await runGit(projectPath, ['branch', '-D', branch], 15000)
    return { ok: true, output: '' }
  } catch (err) {
    return { ok: false, output: '', error: gitErrorMessage(err) }
  }
}
