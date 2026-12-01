import test from 'node:test';
import assert from 'node:assert/strict';

process.env.STEAMLINK_NO_AUTO_LISTEN = '1';
const { createServer, pushRoomSignal, sanitizeIceConfig } = await import('../../server/index.mjs');

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return `http://127.0.0.1:${addr.port}`;
}

function openSse(url) {
  const ac = new AbortController();
  return (async () => {
    const res = await fetch(url, { signal: ac.signal, headers: { Accept: 'text/event-stream' } });
    const events = [];
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    const pump = (async () => {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          let event = 'message';
          let data = '';
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (data) events.push({ event, data: JSON.parse(data) });
        }
      }
    })();
    return {
      events,
      close: () => { ac.abort(); return pump.catch(() => {}); },
    };
  })();
}

test('signaling queue keeps the newest ICE and the latest offer', () => {
  const queue = [];
  pushRoomSignal(queue, { from: 'client', type: 'offer', payload: 1 }, 2);
  pushRoomSignal(queue, { from: 'client', type: 'ice', payload: 2 }, 2);
  pushRoomSignal(queue, { from: 'client', type: 'ice', payload: 3 }, 2);
  assert.deepEqual(queue.map((item) => item.payload), [1, 3]);
  const ice = sanitizeIceConfig({
    iceServers: [{ urls: 'turn:203.0.113.8:3478', username: 'u', credential: 'p' }, { urls: 'http://evil' }],
    nat: { publicIp: '203.0.113.8', manual: ['yönlendir'] },
  });
  assert.equal(ice.iceServers.length, 1);
});

test('second device moves the stream and a stale start is rejected', async () => {
  const server = createServer();
  const base = await listen(server);
  const sse = await openSse(`${base}/api/room/events?roomId=room-a&role=client`);
  try {
    await fetch(`${base}/api/host/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userKey: 'owner1', hostId: 'pc1', name: 'PC', steamFound: true }),
    });
    const first = await fetch(`${base}/api/session/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userKey: 'owner1', hostId: 'pc1', roomId: 'room-a', mode: 'stream', deviceKey: 'dev-phone1', clientTs: 1000,
      }),
    });
    assert.equal(first.status, 200);
    const second = await fetch(`${base}/api/session/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userKey: 'owner1', hostId: 'pc1', roomId: 'room-b', mode: 'stream', deviceKey: 'dev-tesla1', clientTs: 2000,
      }),
    });
    assert.equal(second.status, 200);
    await new Promise((r) => setTimeout(r, 40));
    const moved = sse.events.find((event) => event.data?.type === 'stream_moved');
    assert.equal(moved.data.payload.reason, 'other_device');
    const stale = await fetch(`${base}/api/session/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userKey: 'owner1', hostId: 'pc1', roomId: 'room-old', mode: 'stream', deviceKey: 'dev-phone1', clientTs: 1500,
      }),
    });
    assert.equal(stale.status, 409);
  } finally {
    await sse.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
