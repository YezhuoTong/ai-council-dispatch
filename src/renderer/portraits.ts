import type { Role } from './model';

// Each entry occupies a single cell, in reading order, in portraits.png.
// The stored key stays stable when the title, provider or display order changes.
export const portraits = [
  { key: 'lion', label: '松绿 · 狮子', role: 'manager' },
  { key: 'owl', label: '橙黄 · 夜枭', role: 'editor' },
  { key: 'cat', label: '天蓝 · 白猫', role: 'frontend' },
  { key: 'raccoon', label: '珊瑚 · 浣熊', role: 'backend' },
  { key: 'turtle', label: '堇紫 · 绿龟', role: 'reviewer' },
  { key: 'chick', label: '草绿 · 小鸡', role: 'ideator' },
  { key: 'rabbit', label: '玫红 · 兔子', role: 'writer' },
  { key: 'fox', label: '湖蓝 · 赤狐', role: 'researcher' },
  { key: 'panda', label: '陶棕 · 熊猫', role: 'factchecker' },
  { key: 'bear', label: '靛青 · 棕熊', role: 'claude-advisor' },
  { key: 'arctic-fox', label: '琥珀 · 白狐', role: 'claude-opus-guest' },
  { key: 'penguin', label: '翡翠 · 企鹅', role: 'assistant' },
] as const;

// Reading order in riders.png. Bind to a stable role, never its position in the list.
export const riders = [
  { key: 'faiz-blaster', label: '松绿 · 星轨', role: 'manager' },
  { key: 'faiz-axel', label: '橙黄 · 秒表', role: 'ideator' },
  { key: 'faiz', label: '天蓝 · 晨光', role: 'frontend' },
  { key: 'kaixa', label: '珊瑚 · 弧线', role: 'editor' },
  { key: 'delta', label: '堇紫 · 风帆', role: 'reviewer' },
  { key: 'psyga', label: '草绿 · 暮云', role: 'claude-advisor' },
  { key: 'orga', label: '玫红 · 地帝', role: 'claude-opus-guest' },
  { key: 'build', label: '湖蓝 · 星桥', role: 'backend' },
  { key: 'double', label: '陶棕 · 北风', role: 'researcher' },
  { key: 'geats', label: '靛青 · 雪峰', role: 'factchecker' },
  { key: 'decade', label: '琥珀 · 书页', role: 'writer' },
  { key: 'kuuga', label: '翡翠 · 山谷', role: 'assistant' },
] as const;
// The first nine are from the original 3×3 atlas. Stored keys preserve existing role selections.
export const crew = [
  { key: 'manager', label: '松绿 · 队长', role: 'manager' },
  { key: 'editor', label: '橙黄 · 主编', role: 'editor' },
  { key: 'frontend', label: '天蓝 · 画师', role: 'frontend' },
  { key: 'backend', label: '珊瑚 · 工程师', role: 'backend' },
  { key: 'reviewer', label: '堇紫 · 审查官', role: 'reviewer' },
  { key: 'ideator', label: '草绿 · 发明家', role: 'ideator' },
  { key: 'writer', label: '玫红 · 作家', role: 'writer' },
  { key: 'researcher', label: '湖蓝 · 调研员', role: 'researcher' },
  { key: 'factchecker', label: '陶棕 · 核查员', role: 'factchecker' },
  { key: 'scholar', label: '靛青 · 学者', role: 'claude-advisor' },
  { key: 'strategist', label: '琥珀 · 棋手', role: 'claude-opus-guest' },
  { key: 'courier', label: '翡翠 · 信使', role: 'assistant' },
] as const;
// Alternate shots share the same 12 riders and pair with a separate detail sheet.
const pairedSets = { hero: riders, high: riders, athletic: riders };
export const portraitSets = { animals: portraits, riders, helmets: riders, crew, ...pairedSets };
export type PortraitTheme = keyof typeof portraitSets;
export const athleticPoses = { turn:'微侧', front:'正面', wide:'展肩' } as const;
export type AthleticPose = keyof typeof athleticPoses;
export const themes = Object.keys(portraitSets) as PortraitTheme[];
export const themeNames = {
  animals: '圆角', riders: '方糖', helmets: '特写', crew: '白瓷', hero: '夜光', high: '泡泡', athletic: '宽肩',
} as const;
export const portraitField = {
  animals: 'portrait', riders: 'riderPortrait', helmets: 'helmetPortrait', crew: 'crewPortrait',
  hero: 'heroPortrait', high: 'highPortrait', athletic: 'athleticPortrait',
} as const;
type Identity = Pick<Role, 'id' | 'name' | 'runtime' | typeof portraitField[PortraitTheme]>;
export type Portrait = {
  key: string; label: string; role: string; theme: PortraitTheme; index: number; id: string; closeUp?: boolean;
};
export const gallery: Portrait[] = themes.flatMap(theme => portraitSets[theme].map((p,index) =>
  ({ ...p, theme, index, id: theme + ':' + p.key })));
const byId = new Map(gallery.map(p => [p.id, p]));

export function getPortrait(id: string) { return byId.get(id); }
export function localKey(p: Portrait, theme: PortraitTheme) { return p.theme === theme ? p.key : p.id; }
export function safeTheme(theme?: string): PortraitTheme {
  return theme && Object.hasOwn(portraitSets,theme) ? theme as PortraitTheme : 'animals';
}
export function defaultPortrait(role: Identity | undefined, theme: PortraitTheme): Portrait {
  // The original Claude Code advisor has a locally generated id.
  const key = role?.runtime === 'claude' && /^claude\s*顾问$/i.test(role.name.trim())
    ? 'claude-advisor' : role?.id;
  const preset = portraitSets[theme].find(p => p.role === key) || portraitSets[theme].at(-1)!;
  return byId.get(theme + ':' + preset.key)!;
}
export function resolvePortrait(role: Identity | undefined, theme: PortraitTheme): Portrait {
  const key = role?.[portraitField[theme]];
  const pic = typeof key === 'string' && key ? getPortrait(key.includes(':') ? key : theme + ':' + key) : null;
  return pic || defaultPortrait(role, theme);
}
// The enlarged @ preview keeps that close-up without creating a second favorite.
export function hasCloseUp(theme: PortraitTheme) {
  return Object.hasOwn(pairedSets,theme);
}
function usesDetailSheet(p: Portrait, size?: number) {
  return hasCloseUp(p.theme) && (p.closeUp || (size !== undefined && size <= 44));
}
// Match by character, never by role or tile position. A custom helmet selection
// in another collection must not silently change a half-length rider in this one.
export function scaledPortrait(p: Portrait, size: number, compact: boolean): Portrait {
  if (usesDetailSheet(p,size)) return { ...p, closeUp: true };
  return compact && size <= 32 && p.theme === 'riders' ? getPortrait('helmets:' + p.key) || p : p;
}
// Compare the actual 32 px menu faces across collections, including disabled
// colleagues (they still appear in the menu). The target may keep its own face.
export function menuOwners(roles: Identity[], targetId: string | undefined, theme: PortraitTheme, compact: boolean) {
  const owners = new Map<string, Identity[]>();
  for (const role of roles) {
    if (role.id === targetId) continue;
    const key = scaledPortrait(resolvePortrait(role,theme),32,compact).id;
    const group = owners.get(key) || [];
    group.push(role);
    owners.set(key,group);
  }
  return (portrait: Portrait) => owners.get(scaledPortrait(portrait,32,compact).id) || [];
}
export function tilePosition(p: Portrait, size?: number, pose: AthleticPose = 'wide') {
  const extra = p.theme === 'crew' && p.index >= 9;
  const sheet = p.theme==='athletic' && (pose==='turn' || pose==='front') ? 'athletic-'+pose : p.theme;
  const cols = p.theme === 'crew' ? 3 : 4;
  const i = extra ? p.index - 9 : p.index;
  return {
    sheet: extra ? 'crew-extra' : usesDetailSheet(p,size) ? p.theme + '-close' : sheet,
    position: (i % cols) * 100 / (cols - 1) + '% ' + Math.floor(i / cols) * 50 + '%',
  };
}
export function portraitIndex(role?: Identity, theme: PortraitTheme = 'animals') {
  return resolvePortrait(role, theme).index;
}
