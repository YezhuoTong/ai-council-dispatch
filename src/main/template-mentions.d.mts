export type MentionSpan = { roleId: string; start: number; end: number };
type MentionRole = { id: string; name: string };
type TemplateText = { text: string; mentions: readonly string[]; mentionSpans?: readonly MentionSpan[] };

export function mentionStarts(text: string): number[];
export function validateTemplateMentions(template: TemplateText, roles: readonly MentionRole[]): MentionSpan[];
export function resolveTemplateMentions(template: TemplateText, roles: readonly MentionRole[]): MentionSpan[];
export function rebaseTemplateMentions(before: string, after: string, spans: readonly MentionSpan[]): MentionSpan[];
