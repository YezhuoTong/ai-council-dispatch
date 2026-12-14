import type { Role } from './model';
import { mentionStarts } from '../main/template-mentions.mjs';
export { mentionStarts };

// Keep DOM offsets for replacing just one token. A selected chip is opaque,
// and a line break must never turn two separate lines into a role name.
export function editorText(root: HTMLElement) {
  const runs: { node: Text; start: number }[] = [];
  let text = '';
  function collect(parent: Node) {
    for (const child of parent.childNodes) {
      if (child instanceof Text) {
        runs.push({ node: child, start: text.length });
        text += child.data.replaceAll('\u00a0', ' ');
      } else if (child instanceof HTMLElement) {
        if (child.matches('[contenteditable=false],.mention')) text += '\ufffc';
        else if (child.tagName === 'BR') text += '\n';
        else {
          const block = child.tagName === 'DIV' || child.tagName === 'P';
          if (block && text && !text.endsWith('\n')) text += '\n';
          collect(child);
          if (block) text += '\n';
        }
      }
    }
  }
  collect(root);
  return { text, runs };
}

export function editorRange(view: ReturnType<typeof editorText>, start: number, end: number) {
  const first = view.runs.find(r => start >= r.start && start < r.start + r.node.length);
  const last = view.runs.find(r => end > r.start && end <= r.start + r.node.length);
  if (!first || !last) return;
  const range = document.createRange();
  range.setStart(first.node, start - first.start);
  range.setEnd(last.node, end - last.start);
  return range;
}


export function collaborationReason(role: Role, lead: Role | undefined, selected: string[], independent: boolean) {
  if (role.id === lead?.id) return '已是主职位';
  if (!lead?.canDelegate) return '当前主职位不能派工';
  if (selected.includes(role.id)) return '已选为协作者';
  if (independent && role.access !== 'read-only') return '独立建议只支持只读职位';
  if (independent && selected.length >= 2) return '独立建议已选满两位';
  return '';
}

export function plainMentions(text: string, roles: Role[], selected: string[]) {
  const hints: { start: number; name: string; matches: Role[] }[] = [];
  if (!text.includes('@')) return hints;
  const seen = new Set(roles.filter(r => selected.includes(r.id)).map(r => r.name));
  const names = [...new Set(roles.map(r => r.name).filter(Boolean))].sort((a,b) => b.length - a.length);
  for (const start of mentionStarts(text)) {
    const name = names.find(n => text.startsWith(n, start + 1));
    if (!name || seen.has(name)) continue;
    const tail = text.slice(start + name.length + 1, start + name.length + 3);
    if (/^(?:[a-zA-Z0-9_]|[.\-/][a-zA-Z0-9_])/.test(tail)) continue;
    hints.push({ start, name, matches: roles.filter(r => r.name === name) });
    seen.add(name);
  }
  return hints;
}
