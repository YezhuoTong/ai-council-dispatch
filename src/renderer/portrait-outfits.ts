import type { PortraitOutfit, Snapshot } from './model';
import { portraitField, resolvePortrait, safeTheme, scaledPortrait } from './portraits.ts';

// Preview by ID. Renaming or reordering colleagues cannot transfer their portraits.
export function previewOutfit(s: Pick<Snapshot, 'settings'|'roles'>, saved?: PortraitOutfit) {
  const active = safeTheme(s.settings.portraitTheme);
  const theme = saved ? safeTheme(saved.theme) : active;
  const compact = saved ? saved.compactRiders : s.settings.compactRiders !== false;
  const field = portraitField[theme];
  const roster = s.roles.map(role => {
    const included = !saved || Object.hasOwn(saved.picks, role.id);
    const value = saved ? (included ? saved.picks[role.id] : role[field]) : '';
    const original = resolvePortrait(role, active);
    const after = resolvePortrait({...role,[field]:value}, theme);
    return {
      role, original, after, included,
      small: scaledPortrait(after, 32, compact),
      changed: original.id !== after.id || scaledPortrait(original,32,s.settings.compactRiders !== false).id
        !== scaledPortrait(after,32,compact).id,
      write: !!included && (role[field] || '') !== (value || ''),
    };
  });
  return {
    theme, compact, roster,
    changes: roster.filter(r => r.changed).length,
    hasChanges: active !== theme || compact !== (s.settings.compactRiders !== false) || roster.some(r => r.write),
  };
}
