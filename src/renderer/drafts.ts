import type { Role } from './model';

// Keep Chromium's editable lines and actual role chips without saving HTML.
// Typed or pasted @names stay text even if another occurrence is a selected chip.
type Part = string | { roleId: string; label: string } | { break: true } | { line: Part[] };
type Draft = { parts: Part[]; refs: string[]; independent: boolean };
const transient = new Map<string, string | null>();
const migratedProfiles = new Set<string>();

export function migrateProfileDrafts(dataDir?: string, legacyDataDirs?: string[]) {
  if (!dataDir || !legacyDataDirs?.length || migratedProfiles.has(dataDir)) return;
  const aliases = new Set(legacyDataDirs.filter(dir => dir !== dataDir));
  const prefixes = ['dispatch:draft:v1:', 'dispatch:materials:v1:'];
  try {
    // Collect keys first; deleting them changes Storage.key(index) ordering.
    const keys = Array.from({length:localStorage.length}, (_,index) => localStorage.key(index));
    for (const key of keys) {
      if (!key) continue;
      const prefix = prefixes.find(value => key.startsWith(value));
      if (!prefix) continue;
      let scope;
      try { scope = JSON.parse(key.slice(prefix.length)); } catch { continue; }
      if (!Array.isArray(scope) || scope.length !== 3 || !aliases.has(scope[0])) continue;
      const current = prefix + JSON.stringify([dataDir, scope[1], scope[2]]);
      const value = localStorage.getItem(key);
      if (value === null) continue;
      if (localStorage.getItem(current) === null) localStorage.setItem(current, value);
      // Copy before removal. After sending or clearing the new draft, the former
      // key must not restore an outdated role authorization or an old attachment.
      localStorage.removeItem(key);
    }
    migratedProfiles.add(dataDir);
  } catch { /* Storage may be unavailable or full. Keep uncopied originals for retry. */ }
}

export function draftKey(dataDir: string | undefined, project: string, conversationId?: string) {
  return 'dispatch:draft:v1:' + JSON.stringify([dataDir || '', project, conversationId || null]);
}

export function draftExists(key: string) { return !!serialized(key); }
export function templateDraftKey(dataDir: string | undefined, project: string, id: string) {
  return draftKey(dataDir, project, 'template:' + id);
}

export function roleChip(role: Role) {
  const span = document.createElement('span');
  span.dataset.roleId = role.id;
  span.contentEditable = 'false';
  span.className = 'mention';
  span.textContent = '@' + role.name;
  return span;
}

function readParts(parent: Node): Part[] {
  const parts: Part[] = [];
  for (const child of parent.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      if (child.textContent) parts.push(child.textContent);
    } else if (child instanceof HTMLElement) {
      if (child.matches('span.mention[data-role-id][contenteditable=false]')) {
        parts.push({ roleId: child.dataset.roleId!, label: child.textContent || '' });
      } else if (child.tagName === 'BR') {
        parts.push({ break: true });
      } else if (child.tagName === 'DIV' || child.tagName === 'P') {
        parts.push({ line: readParts(child) });
      } else {
        parts.push(...readParts(child));
      }
    }
  }
  return parts;
}

function fragment(parts: Part[], roles: Role[]): DocumentFragment {
  const result = document.createDocumentFragment();
  for (const part of parts) {
    if (typeof part === 'string') result.append(part);
    else if ('roleId' in part && typeof part.label === 'string') {
      const role = roles.find((r) => r.id === part.roleId);
      result.append(role ? roleChip(role) : part.label);
    } else if ('break' in part && part.break === true) {
      result.append(document.createElement('br'));
    } else if ('line' in part && Array.isArray(part.line)) {
      const line = document.createElement('div');
      line.append(fragment(part.line, roles));
      result.append(line);
    } else throw Error('未知草稿格式');
  }
  return result;
}

function serialized(key: string) {
  if (transient.has(key)) return transient.get(key) ?? null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    transient.delete(key);
    return true;
  } catch {
    transient.set(key, value);
    return false;
  }
}

export function restoreDraft(key: string, editor: HTMLElement, roles: Role[]) {
  const raw = serialized(key);
  if (!raw) return null;
  try {
    const draft: Draft = JSON.parse(raw);
    if (!Array.isArray(draft.parts) || !Array.isArray(draft.refs) ||
        !draft.refs.every((ref) => typeof ref === 'string') || typeof draft.independent !== 'boolean')
      return null;
    editor.replaceChildren(fragment(draft.parts, roles));
    return { value: raw, refs: draft.refs, independent: draft.independent, persisted: !transient.has(key) };
  } catch {
    return null;
  }
}

export function saveDraft(key: string, editor: HTMLElement, refs: string[], independent: boolean) {
  const parts = readParts(editor);
  // Chromium leaves one placeholder <br> after deleting everything. Multiple
  // breaks, including drafts containing only blank lines, are intentional input.
  const placeholder = parts.length === 1 && typeof parts[0] !== 'string' && 'break' in parts[0];
  const empty = (!parts.length || placeholder) && !refs.length && !independent;
  const value = empty ? null : JSON.stringify({ parts, refs, independent } satisfies Draft);
  return { value, persisted: store(key, value) };
}

export function clearSubmittedDraft(key: string, submitted: string | null) {
  if (serialized(key) === submitted) store(key, null);
}
