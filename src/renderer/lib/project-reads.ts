// Each project can launch several Git subprocesses. Limit simultaneous projects
// and stop dispatching work when the user has left the page.
export async function readProjects<P extends { path: string }, R>(
  projects: P[],
  cancelled: () => boolean,
  read: (project: P) => Promise<R>
): Promise<R[]> {
  const queue = projects.entries()
  const results: Array<R | undefined> = []
  const run = async (): Promise<void> => {
    for (const [index, project] of queue) {
      if (cancelled()) return
      try {
        if (!(await window.api.git.isRepo(project.path)) || cancelled()) continue
        results[index] = await read(project)
      } catch {
        // An unavailable repository must not hide the rest of the projects.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, projects.length) }, run))
  return results.filter((result): result is R => result !== undefined)
}
