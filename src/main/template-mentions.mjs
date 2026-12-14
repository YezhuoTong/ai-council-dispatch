// Shared by the renderer and Catalog. Offsets are UTF-16 code units, including
// the @ and excluding the first character after the selected colleague's name.
// Only offer help in prose. Ignore Markdown code, escaped @ signs, email
// addresses, paths and handles inside URLs. Han text may directly flank @职位.
export function mentionStarts(text) {
  const starts = [];
  let delimiter = '';
  // Consume the whole URL, including its query and fragment, before inspecting
  // any @ signs. Chinese punctuation can end a link without a following space.
  const tokens = /(?:\/\/|www\.|mailto:)[^\s\ufffc`<>"'）】》」』，。！？；、)]*|`+|~{3,}|@|\n/gi;
  for (const { 0: token, index } of text.matchAll(tokens)) {
    if (token === '@') {
      if (!delimiter && !/[a-zA-Z0-9_+./@%\\-]/.test(text[index - 1] ?? '')) starts.push(index);
    } else if (token === '\n') {
      if (delimiter.length < 3) delimiter = '';
    } else if (token[0] !== '`' && token[0] !== '~') continue;
    else if (!delimiter) delimiter = token;
    else if (token === delimiter) delimiter = '';
  }
  return starts;
}

function readSpans(text, spans) {
  if (typeof text !== 'string' || !Array.isArray(spans)) return null;
  const clean = [];
  let cursor = 0;
  for (const span of spans) {
    const {roleId, start, end} = span ?? {};
    if (typeof roleId !== 'string' || !roleId.trim() || roleId.length > 100 ||
        !Number.isInteger(start) || !Number.isInteger(end) || start < cursor ||
        end <= start + 1 || end > text.length || end - start > 49 || text[start] !== '@') return null;
    const label = text.slice(start + 1, end);
    if (label.trim() !== label) return null;
    clean.push({roleId, start, end});
    cursor = end;
  }
  return clean;
}

function sameIds(mentions, spans) {
  const selected = new Set(mentions);
  return new Set(spans.map(s => s.roleId)).size === selected.size && spans.every(s => selected.has(s.roleId));
}

// Only Catalog accepts a new grant. Reject malformed or stale inputs as a unit.
export function validateTemplateMentions({text, mentions, mentionSpans}, roles) {
  const spans = readSpans(text, mentionSpans);
  const byId = new Map(roles.map(r => [r.id, r.name]));
  if (!spans || !Array.isArray(mentions) || !sameIds(mentions, spans) ||
      spans.some(({roleId, start, end}) => !byId.has(roleId) || text.slice(start + 1, end) !== byId.get(roleId)))
    throw Error('模板中的职位与正文不一致，请重新选择协作者。');
  return spans;
}

function validTail(text, end) {
  return !/^(?:[a-zA-Z0-9_]|[.\-/][a-zA-Z0-9_])/.test(text.slice(end, end + 2));
}

// A legacy template recorded only IDs, never the positions of selected chips.
// Both the name and its occurrence in prose must be unique. Check all names
// before filtering by granted IDs, so a shorter name cannot steal a longer one.
function legacyMentions(text, mentions, roles) {
  const byName = new Map();
  for (const {id, name} of roles) {
    if (name) byName.set(name, byName.has(name) ? null : id);
  }
  const names = [...byName.keys()].sort((a,b) => b.length - a.length);
  const grants = new Set(mentions), found = new Map();
  let cursor = 0;
  for (const start of mentionStarts(text)) {
    if (start < cursor) continue;
    const name = names.find(n => text.startsWith(n, start + 1));
    if (!name) continue;
    const end = start + name.length + 1;
    cursor = end;
    const roleId = byName.get(name);
    if (!roleId || !grants.has(roleId) || !validTail(text, end)) continue;
    found.set(roleId, found.has(roleId) ? null : {roleId, start, end});
  }
  return [...found.values()].filter(Boolean);
}

export function resolveTemplateMentions(template, roles) {
  const {text, mentions, mentionSpans} = template ?? {};
  if (typeof text !== 'string' || !Array.isArray(mentions) || !mentions.length) return [];
  if (mentionSpans === undefined) return legacyMentions(text, mentions, roles);
  const spans = readSpans(text, mentionSpans);
  if (!spans || !sameIds(mentions, spans)) return [];
  // Saved labels may be out of date. Only the original ID may recover a chip.
  const current = new Set(roles.map(r => r.id));
  return spans.filter(s => current.has(s.roleId));
}

export function rebaseTemplateMentions(before, after, spans) {
  const prior = readSpans(before, spans);
  if (!prior?.length || typeof after !== 'string') return [];
  if (before === after) return prior;
  const size = Math.min(before.length, after.length);
  let left = 0, right = 0;
  while (left < size && before[left] === after[left]) left++;
  while (right < size && before.at(-1 - right) === after.at(-1 - right)) right++;
  // Equal text on either side may overlap. E.g. deleting one of two identical
  // names cannot establish which ID survived. Keep only the unambiguous ends.
  const prefix = Math.min(left, size - right);
  const suffix = Math.min(right, size - left);
  const starts = new Set(mentionStarts(after));
  const mapped = [];
  for (const span of prior) {
    const offset = span.end <= prefix ? 0 :
      span.start >= before.length - suffix ? after.length - before.length : null;
    if (offset === null) continue;
    const start = span.start + offset, end = span.end + offset;
    if (starts.has(start) && validTail(after, end)) mapped.push({roleId:span.roleId, start, end});
  }
  return mapped;
}
