import { mentionKey } from './mention-search.ts';

type Named = { id: string; name: string };
type Option = { role: Named; reason: string };

// Compute labels across the whole catalog, including disabled roles. Filtering
// by model, swapping avatars or reordering the list must not change the labels.
export function duplicateNumbers(roles: Named[]) {
  const groups = new Map<string, string[]>();
  for (const { id, name } of roles) {
    const key = mentionKey(name);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(id);
  }
  const result = new Map<string, number>();
  for (const group of groups.values()) {
    if (group.length > 1) group.sort().forEach((id, i) => result.set(id, i + 1));
  }
  return result;
}

// Keep a deliberate pick tied to the role across snapshot updates. If that role
// disappears, Enter must not quietly accept the row that took its place.
export function activeMention(rows: Option[], query: string, picked: string | null,
  duplicates = duplicateNumbers(rows.map(row => row.role))) {
  if (picked !== null) return rows.findIndex(({ role }) => role.id === picked);
  if (!rows.length) return -1;
  const key = mentionKey(query);
  const exact = key ? rows.findIndex(({ role }) => mentionKey(role.name) === key) : -1;
  const candidate = Math.max(exact, 0);
  return duplicates.has(rows[candidate].role.id) ? -1 : candidate;
}

export function stepMention(rows: Option[], current: number, step: 1 | -1) {
  if (!rows.length) return -1;
  const start = current < 0 && step === -1 ? 0 : current;
  const next = (n: number) => (start + n * step + rows.length) % rows.length;
  for (let n = 1; n <= rows.length; n++) {
    if (!rows[next(n)].reason) return next(n);
  }
  // When every role is unavailable, still let keyboard users read each reason.
  return next(1);
}
