import { describe, expect, it } from 'vitest'
import { gitLeafPaths } from './git-leaves'

describe('gitLeafPaths', () => {
  it('keeps file order, prefix siblings and untracked directory leaves', () => {
    expect(gitLeafPaths({
      '/p': 'modified', '/p/src': 'modified', '/p/src/a/b.ts': 'modified',
      '/p/src.ts': 'modified', '/p/new/': 'untracked', '/p/src/a.ts': 'added'
    }, '/p')).toEqual(['/p/src/a/b.ts', '/p/src.ts', '/p/new/', '/p/src/a.ts'])
  })

  it('recognizes Windows directories', () => {
    expect(gitLeafPaths({
      'C:\\p\\dir': 'added', 'C:\\p\\dir\\file': 'added'
    }, 'C:\\p')).toEqual(['C:\\p\\dir\\file'])
  })
})
