import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Rpc } from '../src/main/runtimes/transport.mjs';

for (const channel of ['stdin', 'stdout', 'stderr']) {
  test('运行时的 '+channel+' 管道中断只结束本次连接', async () => {
    const disconnects = [];
    const events = [];
    const rpc = new Rpc(process.execPath, ['-e', 'process.stdin.resume()'], {
      onDisconnect: error => disconnects.push(error),
      onEvent: method => events.push(method),
    });
    const closed = once(rpc.child, 'close');
    try {
      await once(rpc.child, 'spawn');
      const code = channel === 'stdin' ? 'EPIPE' : 'ECONNRESET';
      const error = Object.assign(new Error('isolated '+channel+' disconnect'), {code});
      const pending = rpc.request('first', {});
      rpc.child[channel].destroy(error);
      await assert.rejects(pending, {code});
      await assert.rejects(rpc.request('second', {}), {code});
      rpc.receive({method: 'late/notification', params: {}});
      assert.deepEqual(events, []);
      assert.deepEqual(disconnects, [error]);
      assert.equal(rpc.pending.size, 0);
    } finally {
      rpc.child.kill();
      await closed;
    }
  });
}
