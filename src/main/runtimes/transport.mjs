import { spawn, execFile } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import path from 'node:path';

const execute = promisify(execFile);
export async function inspectCommand(file, args) {
  const { stdout, stderr } = await execute(file, args, { windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024 });
  return (stdout || stderr).trim();
}

export async function stopOwnedProcess(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode) return;
  if (process.platform === 'win32') {
    const killer = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'taskkill.exe');
    try { await execute(killer, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 8000 }); }
    catch (error) {
      if (child.exitCode !== null || child.signalCode) return;
      child.stdin?.end();
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
      throw new Error('未确认受管进程树 '+child.pid+' 已停止；已关闭 stdio。'+error.message);
    }
  } else child.kill('SIGTERM');
}

// Each transport owns one OS process and one role binding. Protocol replies may
// race notifications and client requests may arrive while another RPC is pending.
export class Rpc {
  constructor(file, args, {cwd, jsonrpc = true, env, onEvent, onRequest, onDisconnect} = {}) {
    this.sequence = 0;
    this.pending = new Map();
    this.jsonrpc = jsonrpc;
    this.onEvent = onEvent;
    this.onRequest = onRequest;
    this.onDisconnect = onDisconnect;
    this.child = spawn(file, args, {cwd, env: env || process.env, windowsHide: true, shell: false, stdio: 'pipe'});
    this.diagnostic = '';
    this.child.stderr.setEncoding('utf8').on('data', chunk => { this.diagnostic = (this.diagnostic + chunk).slice(-1800); });
    const disconnected = error => this.fail(error);
    this.child.on('error', disconnected);
    for (const stream of [this.child.stdin, this.child.stdout, this.child.stderr]) {
      stream.on('error', disconnected);
    }
    this.child.on('exit', (code, signal) => this.fail(new Error('运行时已退出 (' + (signal || code) + ')')));
    const reader = createInterface({input: this.child.stdout, crlfDelay: Infinity});
    // readline re-emits errors from its input on the Interface itself.
    reader.on('error', disconnected);
    reader.on('line', line => {
      if (!line.trim()) return;
      try { this.receive(JSON.parse(line)); }
      catch { this.fail(new Error('运行时返回无效的 JSON-RPC 行')); }
    });
  }
  fail(error) {
    if (this.closedError) return;
    this.closedError = error;
    for (const {reject, timer} of this.pending.values()) { clearTimeout(timer); reject(error); }
    this.pending.clear();
    this.onDisconnect?.(error);
  }
  write(message) {
    if (this.closedError) throw this.closedError;
    if (this.jsonrpc) message.jsonrpc = '2.0';
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }
  receive(message) {
    if (this.closedError) return;
    if (message.method && message.id !== undefined) {
      Promise.resolve().then(() => {
        if (!this.onRequest) throw new Error('客户端不支持该调用');
        return this.onRequest(message.method, message.params || {});
      }).then(result => this.write({id: message.id, result}),
        error => this.write({id: message.id, error: {code: -32601, message: error.message}})).catch(() => {});
    } else if (message.method) this.onEvent?.(message.method, message.params || {});
    else {
      const request = this.pending.get(message.id);
      if (!request) return;
      clearTimeout(request.timer);
      this.pending.delete(message.id);
      if (message.error) {
        const error = new Error(message.error.message || '运行时调用失败');
        error.code = message.error.code;
        request.reject(error);
      } else request.resolve(message.result);
    }
  }
  request(method, params, timeout = 30000) {
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      if (this.closedError) return reject(this.closedError);
      const timer = timeout ? setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(method + ' 等待响应超时；操作结果待确认'));
      }, timeout) : undefined;
      this.pending.set(id, {resolve, reject, timer});
      try { this.write({id, method, params}); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }
  notify(method, params = {}) { this.write({method, params}); }
  async close() {
    this.fail(new Error('运行时连接已关闭'));
    // Keep parent PID alive until Windows snapshots/kills its child tree.
    await stopOwnedProcess(this.child);
  }
}
