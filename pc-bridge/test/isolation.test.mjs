import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBridgeToken, randomClaimCode } from '../../server/accounts.mjs';

process.env.STEAMLINK_NO_AUTO_LISTEN = '1';
const { createServer } = await import('../../server/index.mjs');

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

async function register(base, username) {
  const res = await fetch(`${base}/api/account/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'correct-horse' }),
  });
  assert.equal(res.status, 200);
  return res.json();
}

test('user B cannot list or start a stream on user A bridge', async () => {
  const server = createServer({ authRateLimit: 100 });
  const base = await listen(server);
  const tokenA = randomBridgeToken();
  const tokenB = randomBridgeToken();
  const codeA = randomClaimCode();
  try {
    const beat = await fetch(`${base}/api/host/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bridgeToken: tokenA,
        claimCode: codeA,
        hostId: 'pc-a',
        name: 'Alice Rig',
        steamFound: true,
      }),
    });
    assert.equal(beat.status, 200);

    const leaked = await fetch(`${base}/api/hosts?u=${tokenA}`);
    assert.deepEqual(await leaked.json(), { ok: true, hosts: [] });

    const alice = await register(base, 'alice');
    const bob = await register(base, 'bob');
    const claim = await fetch(`${base}/api/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${alice.token}` },
      body: JSON.stringify({ code: codeA }),
    });
    assert.equal(claim.status, 200);

    const aliceHosts = await fetch(`${base}/api/hosts`, { headers: { Authorization: `Bearer ${alice.token}` } });
    const aliceList = await aliceHosts.json();
    assert.equal(aliceList.hosts.length, 1);
    assert.equal(aliceList.hosts[0].name, 'Alice Rig');

    const bobHosts = await fetch(`${base}/api/hosts`, { headers: { Authorization: `Bearer ${bob.token}` } });
    assert.deepEqual(await bobHosts.json(), { ok: true, hosts: [] });

    const stolen = await fetch(`${base}/api/session/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bob.token}` },
      body: JSON.stringify({ hostId: 'pc-a', roomId: 'room-bob', mode: 'stream' }),
    });
    assert.equal(stolen.status, 403);

    const ice = await fetch(`${base}/api/ice?hostId=pc-a`, { headers: { Authorization: `Bearer ${bob.token}` } });
    const iceJson = await ice.json();
    assert.deepEqual(iceJson.iceServers, []);

    await fetch(`${base}/api/host/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bridgeToken: tokenB, claimCode: randomClaimCode(), hostId: 'pc-b', name: 'Bob' }),
    });
    const bobSeesAlice = await fetch(`${base}/api/hosts?u=alice`);
    assert.deepEqual((await bobSeesAlice.json()).hosts, []);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('one owner cannot watch the same PC on two screens at once', async () => {
  const server = createServer({ authRateLimit: 100 });
  const base = await listen(server);
  const token = randomBridgeToken();
  const code = randomClaimCode();
  try {
    await fetch(`${base}/api/host/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bridgeToken: token, claimCode: code, hostId: 'pc-1', name: 'PC' }),
    });
    const account = await register(base, 'owner');
    await fetch(`${base}/api/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${account.token}` },
      body: JSON.stringify({ code }),
    });
    const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${account.token}` };
    const first = await fetch(`${base}/api/session/start`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ hostId: 'pc-1', roomId: 'screen-1', mode: 'stream', deviceKey: 'dev-phone01', clientTs: 10 }),
    });
    assert.equal(first.status, 200);
    const events = await fetch(`${base}/api/room/events?roomId=screen-1&role=client`, { headers: auth });
    assert.equal(events.status, 200);
    const reader = events.body.getReader();
    const second = await fetch(`${base}/api/session/start`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ hostId: 'pc-1', roomId: 'screen-2', mode: 'stream', deviceKey: 'dev-tesla01', clientTs: 20 }),
    });
    assert.equal(second.status, 200);
    const outsider = await fetch(`${base}/api/room/signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: 'screen-2', from: 'client', type: 'offer', payload: { sdp: 'x' } }),
    });
    assert.equal(outsider.status, 403);
    let buf = '';
    const dec = new TextDecoder();
    const started = Date.now();
    let moved = false;
    while (Date.now() - started < 1000 && !moved) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value);
      moved = buf.includes('stream_moved') && buf.includes('other_device');
    }
    assert.equal(moved, true);
    reader.cancel().catch(() => {});
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('auth endpoints rate limit repeated attempts', async () => {
  const server = createServer({ authRateLimit: 3 });
  const base = await listen(server);
  try {
    let limited = 0;
    for (let i = 0; i < 5; i += 1) {
      const res = await fetch(`${base}/api/account/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'nobody', password: 'wrong-pass' }),
      });
      if (res.status === 429) limited += 1;
    }
    assert.ok(limited >= 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
