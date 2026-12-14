// The active conversation and preview address are conveniences. Losing access
// to Chromium storage must not prevent the workspace from rendering.
const memory = new Map<string, string>();

export function readSession(key: string) {
  const cached = memory.get(key);
  if (cached !== undefined) return cached;
  try { return sessionStorage.getItem(key) ?? ''; }
  catch { return ''; }
}

export function writeSession(key: string, value: string) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
    memory.delete(key);
  } catch {
    memory.set(key, value);
  }
}
