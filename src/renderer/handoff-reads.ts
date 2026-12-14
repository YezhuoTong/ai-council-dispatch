import type { Attempt, EventRow, Task } from './model';

function nativePath(path: string) {
  return path.replace(/\\/g, '/').replace(/^\/?([A-Za-z]):\//, (_, drive: string) => drive.toUpperCase() + ':/');
}

// Older ACP tools may only give a file path in the native title. Keep this
// presentation separate from the adapter's structured, filesystem-checked readPaths.
export function acpFileRecords(task: Task, events: EventRow[], attempts: Map<string, Attempt>) {
  const refs = task.spec?.input_refs || [];
  const found = new Map<string, EventRow>();
  if (task.runtime !== 'antigravity' || !refs.length) return found;
  const calls = new Map<string, Set<string>>();
  for (const e of events) {
    const p = e.payload;
    if (e.taskId !== task.id || e.type !== 'tool' || p.kind !== 'read' ||
        typeof p.itemId !== 'string' || !p.itemId.trim()) continue;
    const attempt = attempts.get(e.attemptId);
    if (attempt?.taskId !== task.id || !attempt.cwd || !attempt.sessionId || p.sessionId !== attempt.sessionId) continue;
    if (p.status === 'pending' || p.status === 'in_progress') {
      let items = calls.get(e.attemptId);
      if (!items) calls.set(e.attemptId, (items = new Set()));
      items.add(p.itemId);
      continue;
    }
    if (p.status !== 'completed' || !calls.get(e.attemptId)?.has(p.itemId) ||
        typeof p.text !== 'string' || !p.text.trim() || typeof p.title !== 'string' || !p.title.startsWith('File ')) continue;
    const named = nativePath(p.title.slice(5));
    const cwd = nativePath(attempt.cwd).replace(/\/$/, '');
    for (const ref of refs) {
      const relative = nativePath(ref);
      if (/^([A-Za-z]:|\/)/.test(relative) || relative.split('/').some((part) => !part || part === '.' || part === '..')) continue;
      if (!found.has(ref) && (named === relative || named === cwd + '/' + relative)) found.set(ref, e);
    }
  }
  return found;
}
