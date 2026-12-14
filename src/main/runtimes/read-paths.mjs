import path from 'node:path';
import { reference } from '../application/files.mjs';

function projectFiles(cwd, base, sources) {
  const found = new Set();
  for (const source of sources) {
    if (typeof source !== 'string' || !source || source.includes('\0')) continue;
    try {
      // reference() checks the lexical boundary, resolves links and verifies
      // that the target is an existing regular file within the bound project.
      found.add(reference(cwd, path.resolve(base, source)).path);
    } catch { /* Missing, external and unresolvable paths are not evidence. */ }
  }
  return [...found];
}

export function codexReadPaths(cwd, method, item) {
  if (method !== 'item/completed' || item.type !== 'commandExecution' ||
      item.status !== 'completed' || item.exitCode !== 0 || !Array.isArray(item.commandActions) ||
      typeof item.cwd !== 'string' || !path.isAbsolute(item.cwd)) return [];
  return projectFiles(cwd, item.cwd, item.commandActions.filter(action => action?.type === 'read').map(action => action.path));
}

export function acpReadPaths(cwd, tool) {
  if (!tool.toolCallId || tool.kind !== 'read' || tool.status !== 'completed' || !Array.isArray(tool.locations)) return [];
  return projectFiles(cwd, cwd, tool.locations.map(location => {
    const file = location?.path;
    // agy 1.5.29 can return /C:/... on completion after requesting C:\...
    // Normalize only this drive prefix, then apply the usual project checks.
    return process.platform === 'win32' && typeof file === 'string' && /^\/[a-z]:\//i.test(file)
      ? file.slice(1) : file;
  }));
}
