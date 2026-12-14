import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import test from 'node:test';
import { inspectClaude, openClaude } from '../src/main/runtimes/claude.mjs';

const version = '2.1.332 (Claude Code)';
const options = {executable: 'claude.exe', version, cwd: process.cwd(), access: 'read-only'};
const toolNames = ['delegate_task', 'get_task_result', 'report_result', 'list_project_files']
  .map(name => 'mcp__dispatch__' + name);

function subprocess(reply) {
  return (executable, args, settings) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    let prompt = '';
    child.stdin = new Writable({
      write(chunk, encoding, next) { prompt += chunk.toString(); next(); },
      final(next) {
        next();
        queueMicrotask(() => {
          const option = name => args[args.indexOf(name) + 1];
          const id = option(args.includes('--resume') ? '--resume' : '--session-id');
          const {events = [], code = 0, stderr = ''} = reply({prompt, id, executable, args, settings, option});
          for (const event of events) child.stdout.write(JSON.stringify({session_id: id, ...event}) + '\n');
          child.stdout.end();
          child.stderr.end(stderr);
          child.emit('close', code, null);
        });
      }
    });
    return child;
  };
}

test('Claude login requires structured auth status and a CLI supporting restricted mode', async () => {
  const loggedIn = async () => JSON.stringify({loggedIn: true, email: 'private@example.test'});
  const ready = await inspectClaude('claude', version, loggedIn);
  assert.equal(ready.available, true);
  assert.equal(ready.capabilities.workspaceWrite, false);
  assert.doesNotMatch(JSON.stringify(ready), /private@example/);
  const old = await inspectClaude('claude', '2.1.247', loggedIn);
  assert.equal(old.auth, 'authenticated');
  assert.equal(old.capabilities.readOnly, false);
  const signedOut = await inspectClaude('claude', version, async () => {
    throw Object.assign(new Error(), {code: 1, stdout: '{"loggedIn":false}'});
  });
  assert.equal(signedOut.auth, 'unauthenticated');
  await assert.rejects(inspectClaude('claude', version, async () => {
    throw Object.assign(new Error('private crash details'), {code: 1, stdout: 'corrupt'});
  }), /未返回可识别的登录状态/);
  await assert.rejects(openClaude({...options, access: 'workspace-write'}), /只读/);
  await assert.rejects(openClaude({...options, version: '2.1.247'}), /2.1.248/);
});

test('Claude CLI passes only the scoped dispatch server, observes actual model and reports each call once', async () => {
  const events = [];
  const bridge = {command: 'node.exe', args: ['dispatch.mjs'], env: {DISPATCH_TOKEN: 'test-secret-token'}};
  const calls = [];
  const spawn = subprocess(({args, settings, prompt, option}) => {
    calls.push({args, settings, prompt, option});
    const tool = {type: 'tool_use', id: 'tool-1', name: 'mcp__dispatch__report_result', input: {secret: 'private-input'}};
    return {events: [
      {type: 'system', subtype: 'init', model: 'configured-alias', mcp_servers: [{name: 'dispatch', status: 'connected'}]},
      {type: 'stream_event', event: {type: 'content_block_start', content_block: tool}},
      {type: 'assistant', message: {model: 'claude-actual', content: [tool]}},
      {type: 'user', message: {content: [{type: 'tool_result', tool_use_id: 'tool-1', content: 'private-result'}]}},
      {type: 'stream_event', event: {type: 'content_block_delta', delta: {type: 'text_delta', text: 'answer'}}},
      {type: 'result', subtype: 'success', is_error: false, result: 'answer', usage: {output_tokens: 2}}
    ]};
  });
  const session = await openClaude({...options, bridge, model: 'alias', effort: 'medium',
    onEvent: (type, payload) => events.push({type, ...payload})}, spawn);
  const result = await session.prompt('advice');
  const first = calls[0];
  assert.equal(first.prompt, 'advice');
  assert.equal(first.option('--session-id'), session.id);
  assert.equal(first.settings.shell, false);
  assert.equal(first.settings.env.DISPATCH_TOKEN, bridge.env.DISPATCH_TOKEN);
  assert.equal(first.settings.env.ENABLE_CLAUDEAI_MCP_SERVERS, 'false');
  for (const flag of ['--restricted', '--disable-slash-commands', '--strict-mcp-config']) assert.ok(first.args.includes(flag));
  assert.equal(first.option('--tools'), '');
  assert.equal(first.option('--setting-sources'), '');
  assert.equal(first.option('--permission-mode'), 'dontAsk');
  assert.deepEqual(first.option('--allowedTools').split(','), toolNames);
  assert.deepEqual(Object.keys(JSON.parse(first.option('--mcp-config')).mcpServers), ['dispatch']);
  assert.equal(JSON.parse(first.option('--mcp-config')).mcpServers.dispatch.env.DISPATCH_TOKEN, '${DISPATCH_TOKEN}');
  assert.equal(first.args.join(' ').includes(bridge.env.DISPATCH_TOKEN), false);
  assert.deepEqual(result, {text: 'answer', model: 'claude-actual', modelSource: 'Claude assistant.message.model', usage: {output_tokens: 2}});
  assert.deepEqual(events.filter(x => x.type === 'tool').map(x => x.status), ['started', 'completed']);
  assert.deepEqual(events.filter(x => x.type === 'text').map(x => x.text), ['answer']);
  assert.ok(events.some(x => x.type === 'status' && x.status === 'connected'));
  assert.doesNotMatch(JSON.stringify(events), /private-input|private-result|configured-alias/);
  await session.prompt('next');
  assert.equal(calls[1].option('--resume'), session.id);
});

test('Claude surfaces native failures on nonzero exit, redacts stderr and avoids claiming an init model', async () => {
  const run = async (reply, extra = {}) => {
    const session = await openClaude({...options, ...extra}, subprocess(() => reply));
    return session.prompt('advice');
  };
  await assert.rejects(run({code: 1, events: [
    {type: 'result', subtype: 'error_during_execution', is_error: true, api_error_status: 429, errors: ['quota exhausted']}
  ]}), /Claude 额度.*quota exhausted/);
  const token = 'simulated-dispatch-token';
  await assert.rejects(run({code: 1, stderr: 'Bridge failed with ' + token}, {
    bridge: {command: 'node', args: [], env: {DISPATCH_TOKEN: token}}
  }), {message: 'Bridge failed with [hidden]'});
  await assert.rejects(run({events: [{type: 'result', session_id: 'wrong', result: 'wrong session'}]}), /会话 ID/);
  const result = await run({events: [
    {type: 'system', subtype: 'init', model: 'default'},
    {type: 'assistant', error: 'failure', message: {model: '<synthetic>'}},
    {type: 'result', is_error: false, result: 'done'}
  ]});
  assert.equal(result.model, null);
});
