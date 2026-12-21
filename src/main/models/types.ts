export interface Project {
  id: string
  name: string
  path: string
  lastOpened: number
}

export interface FileNode {
  name: string
  path: string
  isDirectory: boolean
  isGitignored?: boolean
  children?: FileNode[]
  truncated?: boolean
}

export type DeviceMode = 'desktop' | 'ipad' | 'mobile'

interface DeviceConfig {
  mode: DeviceMode
  width: number
  height: number
  userAgent: string
}

export interface ConsoleEntry {
  level: 'log' | 'warn' | 'error' | 'info'
  message: string
  timestamp: number
}

export interface NetworkEntry {
  id: string
  method: string
  url: string
  status: number
  statusText: string
  type: string
  size: number
  duration: number
  timestamp: number
  mimeType: string
  remoteAddress: string
  protocol: string
  requestHeaders: Record<string, string>
  responseHeaders: Record<string, string>
  postData?: string
}

export interface HistoryEntry {
  url: string
  title: string
  visitCount: number
  lastVisited: number
}

export interface Bookmark {
  id: string
  url: string
  title: string
  createdAt: number
}

export interface GitCommit {
  hash: string
  shortHash: string
  message: string
  author: string
  date: string
  refs: string[]
  parents: string[]
}

export interface GitBranch {
  name: string
  current: boolean
  remote: boolean
  date: string
  isoDate: string
}

export interface StatsCommit {
  hash: string
  committedAt?: number
  timestamp: number
  authorEmail: string
  authorName: string
  message: string
}

export interface LanguageTally {
  [language: string]: number
}

export interface GitCheckoutResult {
  success: boolean
  branch: string
  stashed: boolean
  error?: string
}

export interface GitCommitResult {
  success: boolean
  hash?: string
  error?: string
}

export interface BranchDriftInfo {
  ahead: number
  behind: number
  diverged: boolean
  remoteBranch: string | null
}

export interface ConflictInfo {
  path: string
  absolutePath: string
}

export interface GitOpResult {
  ok: boolean
  output: string
  error?: string
}

export interface WorktreeInfo {
  id: string
  path: string
  branch: string
  projectPath: string
}

export type PrState = 'none' | 'open' | 'merged' | 'closed' | 'unknown'

export interface PrInfo {
  url: string | null
  state: PrState
}

export interface GhStatus {
  available: boolean
  authenticated: boolean
  message: string | null
}

export interface WorktreeState {
  exists: boolean
  hasChanges: boolean
  conflictPaths: string[]
}

export interface WorktreeBase {
  ref: string
  syncError: string | null
}

export interface CreateWorktreeOptions {
  fromLatestDefault?: boolean
  /** Check out a branch that already exists instead of cutting a new one. */
  existingBranch?: string
}

export interface TrackedWorktree extends WorktreeInfo {
  projectId: string
  base?: WorktreeBase | null
  label: string | null
  createdAt: number
  prUrl: string | null
  prState: PrState
  hasChanges: boolean
  conflictPaths: string[]
  lastCheckedAt: number | null
}

export type GitFileStatus = 'modified' | 'added' | 'untracked' | 'deleted' | 'renamed' | 'conflict'

export interface EncryptedCredential {
  id: string
  domain: string
  username: string
  encryptedPassword: string
  createdAt: number
  updatedAt: number
}

export interface SearchResult {
  path: string
  relativePath: string
  name: string
  type: 'name' | 'content'
  line?: number
  lineContent?: string
}

export type ClaudeSection = 'global' | 'hooks' | 'skills' | 'commands' | 'project'

export type McpScope = 'user' | 'project' | 'local'

export interface McpServerConfig {
  type?: 'stdio' | 'http' | 'sse'
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
}

export interface McpServerEntry {
  name: string
  scope: McpScope
  config: McpServerConfig
  enabled: boolean
}

export type McpHealth = 'connected' | 'needs-auth' | 'failed'

export interface McpStatusEntry {
  name: string
  target: string
  health: McpHealth
  detail: string
}

export interface ClaudeFileEntry {
  name: string
  path: string
  section: ClaudeSection
}

export const DEVICE_CONFIGS: Record<DeviceMode, DeviceConfig> = {
  desktop: {
    mode: 'desktop',
    width: 1440,
    height: 900,
    userAgent: ''
  },
  ipad: {
    mode: 'ipad',
    width: 1024,
    height: 1366,
    userAgent:
      'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
  },
  mobile: {
    mode: 'mobile',
    width: 390,
    height: 844,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
  }
}

export interface DevServer {
  pid: number
  port: number
  command: string
  process: string
  cwd: string | null
  user: string
  startedAt: number | null
  cpu: number | null
  memoryMB: number | null
}
