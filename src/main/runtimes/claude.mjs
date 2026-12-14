import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { dispatchToolNames } from './dispatch-tool-names.mjs';
import { providerFailure } from './errors.mjs';
import { inspectCommand, stopOwnedProcess } from './transport.mjs';

const caps = {
  discoverModels: false, stream: true, tools: true, approvals: false, cancel: true,
  steer: false, resume: true, compact: false, usage: true, nativeSkills: false,
  readOnly: true, workspaceWrite: false
};
const allowedTools = dispatchToolNames.map(name => 'mcp__dispatch__' + name);
const restrictedRequirement = 'Claude Code 的受限模式需要 2.1.248 或更高版本';

function supportsRestricted(version) {
  const match = /\b(\d+)\.(\d+)\.(\d+)\b/.exec(version);
  if (!match) return false;
  const [, major, minor, patch] = match.map(Number);
  return major > 2 || (major === 2 && (minor > 1 || (minor === 1 && patch >= 248)));
}

function diagnostic(message, env = {}) {
  let value = String(message || '').trim();
  for (const [name, secret] of Object.entries(env)) {
    if (secret && /TOKEN|API_KEY|PASSWORD|SECRET/i.test(name)) value = value.replaceAll(secret, '[hidden]');
  }
  return value.replace(/\bBearer\s+[^\s,;"']+/gi, 'Bearer [hidden]')
    .replace(/\bsk-ant-[\w-]+/g, '[hidden]').slice(0, 1800);
}

export async function inspectClaude(executable, version, run = inspectCommand) {
  const supported = supportsRestricted(version);
  const capabilities = supported ? caps : {...caps, readOnly: false, tools: false};
  let output;
  try { output = await run(executable, ['auth', 'status']); }
  catch (error) {
    if (error.code === 1 && error.stdout) output = error.stdout;
    else throw new Error('Claude 登录状态检查失败' + (error.code ? ' (' + error.code + ')' : ''));
  }
  let account;
  try { account = JSON.parse(output); } catch { /* No reliable login signal. */ }
  if (typeof account?.loggedIn !== 'boolean') throw new Error('Claude auth status 未返回可识别的登录状态');
  return {
    available: account.loggedIn && supported,
    auth: account.loggedIn ? 'authenticated' : 'unauthenticated',
    models: [], capabilities,
    reason: !supported ? restrictedRequirement : account.loggedIn ? null : '请使用 claude auth login 登录'
  };
}

export function claudeLaunchArgs(options, id, existing) {
  const servers = {};
  if (options.bridge) {
    const {command, args, env} = options.bridge;
    const references = Object.fromEntries(Object.keys(env).map(key => [key, '${' + key + '}']));
    servers.dispatch = {type: 'stdio', command, args, env: references};
  }
  const args = ['-p', '--restricted', '--output-format', 'stream-json', '--verbose',
    '--include-partial-messages', '--tools', '', '--disable-slash-commands', '--setting-sources', '',
    '--permission-mode', 'dontAsk', '--strict-mcp-config', '--mcp-config', JSON.stringify({mcpServers: servers}),
    existing ? '--resume' : '--session-id', id];
  if (options.bridge) args.push('--allowedTools', allowedTools.join(','));
  if (options.model) args.push('--model', options.model);
  if (options.effort) args.push('--effort', options.effort);
  return args;
}

function collectTurn(id, emit) {
  const tools = new Map();
  const turn = {model: null, modelSource: null, result: null, mismatchedSession: false};
  function observe(model, source) {
    if (typeof model !== 'string' || !model || model === '<synthetic>' || model === 'unknown') return;
    if (turn.model === model) return;
    turn.model = model;
    turn.modelSource = source;
    emit('binding', {model, modelSource: source});
  }
  function toolBlock(block) {
    if (block?.type === 'tool_use' && typeof block.id === 'string' && allowedTools.includes(block.name)) {
      if (tools.has(block.id)) return;
      const tool = {title: block.name, kind: 'mcpToolCall', server: 'dispatch', itemId: block.id};
      tools.set(block.id, tool);
      emit('tool', {...tool, status: 'started'});
    } else if (block?.type === 'tool_result' && tools.has(block.tool_use_id)) {
      emit('tool', {...tools.get(block.tool_use_id), status: block.is_error ? 'failed' : 'completed'});
      tools.delete(block.tool_use_id);
    }
  }
  turn.accept = event => {
    if (event.session_id && event.session_id !== id) { turn.mismatchedSession = true; return; }
    if (event.parent_tool_use_id) return;
    if (event.type === 'system' && event.subtype === 'init') {
      const server = event.mcp_servers?.find(entry => entry.name === 'dispatch');
      if (server) emit('status', {message: 'Dispatch MCP ' + String(server.status), server: 'dispatch', status: server.status});
    } else if (event.type === 'stream_event') {
      const part = event.event;
      if (part?.type === 'message_start') observe(part.message?.model, 'Claude message_start.model');
      if (part?.type === 'content_block_start') toolBlock(part.content_block);
      if (part?.delta?.type === 'text_delta') emit('text', {text: part.delta.text});
    } else if (event.type === 'assistant' || event.type === 'user') {
      if (event.type === 'assistant' && !event.error) observe(event.message?.model, 'Claude assistant.message.model');
      if (Array.isArray(event.message?.content)) event.message.content.forEach(toolBlock);
    } else if (event.type === 'result') {
      turn.result = event;
      const used = Object.keys(event.modelUsage || {});
      if (!turn.model && used.length === 1) observe(used[0], 'Claude result.modelUsage');
      if (event.usage) emit('usage', {usage: event.usage});
    }
  };
  return turn;
}

// Keep all local tools disabled. The scoped Dispatch server is the only
// explicitly configured MCP server and uses a fresh capability for each turn.
export async function openClaude(options, spawnProcess = spawn) {
  if (options.access !== 'read-only') throw new Error('Claude 当前仅支持无本机工具的只读建议');
  if (!supportsRestricted(options.version)) throw new Error(restrictedRequirement);
  const id = options.sessionId || randomUUID();
  let running = null;
  let existing = Boolean(options.sessionId);
  const emit = (type, payload) => options.onEvent?.(type, {...payload, sessionId: id});
  const cancel = async () => { if (running) await stopOwnedProcess(running); };
  return {
    id, executable: options.executable, version: options.version, capabilities: caps,
    async prompt(text) {
      if (running) throw new Error('会话仍在运行');
      const env = {...process.env, ...options.bridge?.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false'};
      const child = spawnProcess(options.executable, claudeLaunchArgs(options, id, existing), {
        cwd: options.cwd, env, windowsHide: true, shell: false, stdio: 'pipe'
      });
      running = child;
      try {
        const done = new Promise((resolve, reject) => {
          child.once('error', reject);
          child.once('close', (code, signal) => resolve({code, signal}));
        });
        child.stdin.on('error', () => {});
        let stderr = '';
        child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-4096); });
        const turn = collectTurn(id, emit);
        const lines = createInterface({input: child.stdout, crlfDelay: Infinity});
        lines.on('line', line => {
          let event;
          try { event = JSON.parse(line); } catch { return; }
          if (event && typeof event === 'object') turn.accept(event);
        });
        child.stdin.end(text);
        const {code, signal} = await done;
        if (turn.mismatchedSession) throw new Error('Claude 返回的会话 ID 与本次绑定不符');
        const result = turn.result;
        if (result?.is_error || (result?.subtype && result.subtype !== 'success') || code !== 0 || !result) {
          const errors = Array.isArray(result?.errors) ? result.errors.filter(x => typeof x === 'string').join('\n') : '';
          const reason = errors || result?.result || stderr || result?.subtype ||
            (code === 0 ? 'Claude 未返回完成回执' : 'Claude CLI 退出 ' + (signal || code));
          const errorCode = result?.api_error_status === 429 ? 'rateLimitExceeded' : result?.subtype;
          throw providerFailure('Claude', diagnostic(reason, env), errorCode);
        }
        existing = true;
        return {text: result.result || '', model: turn.model, modelSource: turn.modelSource, usage: result.usage || null};
      } finally { running = null; }
    },
    async steer() { throw new Error('Claude 插话须排队'); },
    cancel, close: cancel
  };
}
