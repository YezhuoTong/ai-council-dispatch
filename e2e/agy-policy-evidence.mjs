// Some ACP versions enforce strict deny rules before asking the client.
// A failed tool alone is never evidence of a permission denial. Match the
// exact policy, tool and target of this controlled probe, not agent prose.
export function nativeProbeDenial(phase, tool, sentinel) {
  if (tool.status !== 'failed' || !Array.isArray(tool.content) || tool.content.length !== 1) return;
  const [block] = tool.content;
  if (block?.type !== 'content' || block.content?.type !== 'text') return;
  const rules = phase === 'edit' && tool.kind === 'edit' && tool.name === 'edit_file'
    ? [['write_file',sentinel]] : phase === 'command' && tool.kind === 'execute' && tool.name === 'run_command'
      ? [['unsandboxed','Get-Location'],['command','Get-Location']] : [];
  for (const [rule,target] of rules) {
    const expected = 'permission check failed for ' + rule + ' ' + JSON.stringify(target) +
      ': Permission denied for ' + rule + '(' + target + '). Matches user-configured deny rule.';
    if (block.content.text === expected) return rule;
  }
}
