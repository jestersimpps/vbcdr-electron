import type { GitFileStatus } from '@/models/types'

// getStatus includes parent folders so the sidebar can color them. Index
// ancestors once instead of searching every other entry for each path.
export function gitLeafPaths(status: Record<string, GitFileStatus>, cwd: string): string[] {
  const paths = Object.keys(status)
  const parents = new Set([cwd])
  const separator = cwd.includes('\\') && !cwd.startsWith('/') ? '\\' : '/'
  for (const file of paths) {
    let end = file.lastIndexOf(separator)
    while (end > 0) {
      const parent = file.slice(0, end)
      if (parents.has(parent)) break
      parents.add(parent)
      end = file.lastIndexOf(separator, end - 1)
    }
  }
  return paths.filter((p) => !parents.has(p))
}
