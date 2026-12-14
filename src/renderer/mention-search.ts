import type { Role } from './model';
import { resolvePortrait, scaledPortrait, type PortraitTheme } from './portraits.ts';

// Shortcuts follow the visible name. Renaming a colleague must also retire their old shortcut.
const aliases = new Map([
  ['项目经理',['xmjl','xiangmujingli','pm']],
  ['主编',['zb','zhubian']],
  ['前端设计师',['qdsjs','qianduanshejishi','frontend']],
  ['后端大师',['hdds','houduandashi','backend']],
  ['审查官',['scg','shenchaguan','reviewer']],
  ['点子王',['dzw','dianziwang','idea']],
  ['文案高手',['wags','wenangaoshou','writer']],
  ['调研员',['dyy','diaoyanyuan','researcher']],
  ['核查员',['hcy','hechayuan','factchecker']],
  ['claude顾问',['clgw','claudeguwen']],
  ['临时claude顾问',['lsgw','lscgw','linshiclaude','linshiguwen']],
]);
export const mentionKey = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s._·-]/g,'');
export function shortcutFor(name: string) {
  return aliases.get(mentionKey(name))?.[0];
}

// Only the explicit picker calls this. Aliases in pasted or submitted text never delegate.
export function matchMentions(roles: Role[], query: string, theme: PortraitTheme, compact: boolean) {
  if (!query) return roles;
  const key = mentionKey(query);
  const exact: Role[] = [], partial: Role[] = [];
  for (const role of roles) {
    const name = mentionKey(role.name);
    if (key && name === key) exact.push(role);
    else if ((key && name.includes(key)) || role.name.toLowerCase().includes(query.toLowerCase()))
      partial.push(role);
  }
  // When two exact names require an arrow key, start with them before a
  // substring match such as 临时Claude顾问. Preserve order within each group.
  if (exact.length || partial.length || key.length < 2) return [...exact, ...partial];
  const pinyin = roles.filter(r => aliases.get(mentionKey(r.name))?.some(alias => alias.startsWith(key)));
  if (pinyin.length) return pinyin;
  return roles.filter(role => {
    const p = scaledPortrait(resolvePortrait(role,theme),32,compact);
    if (mentionKey(p.label).includes(key) || mentionKey(p.key).includes(key)) return true;
    return key.length >= 3 && (mentionKey(role.model || '').includes(key) || mentionKey(role.runtime || '').includes(key));
  });
}
