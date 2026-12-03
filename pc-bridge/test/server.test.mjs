import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.STEAMLINK_NO_AUTO_LISTEN = '1';

const {
  createServer,
  sanitizeUserKey,
  MAX_HOSTS,
  MAX_ROOMS,
  MAX_ROOM_QUEUE,
} = await import('../../server/index.mjs');
const { createAccountBook } = await import('../../server/accounts.mjs');
import {
  DEFAULT_ICE_SERVERS,
  USER_KEY_REGEX,
  parseArgs,
  resolveUserKey,
} from '../bridge.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_PATH = path.resolve(__dirname, '../../server/index.mjs');

/**
 * Open a streaming SSE connection and parse events incrementally.
 */
async function openSse(url, headers = {}) {
  const ac = new AbortController();
  const res = await fetch(url, {
    signal: ac.signal,
    headers: { Accept: 'text/event-stream', ...headers },
  });
  assert.equal(res.status, 200);
  assert.ok(res.body, 'SSE response should have a readable body');

  const events = [];
  const waiters = [];
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';

  const pump = (async () => {
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          let event = 'message';
          let dataRaw = '';
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            if (line.startsWith('data:')) dataRaw += line.slice(5).trim();
          }
          if (dataRaw) {
            const parsed = { event, data: JSON.parse(dataRaw) };
            events.push(parsed);
            for (let i = waiters.length - 1; i >= 0; i--) {
              const w = waiters[i];
              if (w.predicate(parsed)) {
                waiters.splice(i, 1);
                clearTimeout(w.timer);
                w.resolve(parsed);
              }
            }
          }
        }
      }
    } catch (err) {
      if (err?.name !== 'AbortError') throw err;
    }
  })();

  function nextEvent(predicate, timeoutMs = 3000) {
    const existing = events.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const entry = { predicate, resolve, timer: null };
      entry.timer = setTimeout(() => {
        const idx = waiters.indexOf(entry);
        if (idx >= 0) waiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for SSE event after ${timeoutMs}ms`));
      }, timeoutMs);
      waiters.push(entry);
    });
  }

  async function close() {
    ac.abort();
    await pump.catch(() => {});
  }

  return { events, nextEvent, close };
}

async function startTestServer(options = {}) {
  const server = createServer(options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    server,
    baseUrl,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

test('server multi-user isolation: heartbeat, /api/hosts, SSE and /api/session/start', async () => {
  const srv = await startTestServer();
  let aliceSse = null;
  let bobSse = null;

  try {
    // 1. User A (alice-01) and User B (bob-02) register PCs
    const hbAlice = await fetch(`${srv.baseUrl}/api/host/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userKey: 'alice-01',
        hostId: 'alice-pc-1',
        name: 'Alice Gaming Rig',
        steamFound: true,
        localIp: '192.168.1.10',
      }),
    });
    assert.equal(hbAlice.status, 200);
    assert.deepEqual(await hbAlice.json(), { ok: true });

    const hbBob = await fetch(`${srv.baseUrl}/api/host/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userKey: 'bob-02',
        hostId: 'bob-pc-1',
        name: 'Bob Laptop',
        steamFound: false,
        localIp: '192.168.1.20',
      }),
    });
    assert.equal(hbBob.status, 200);
    assert.deepEqual(await hbBob.json(), { ok: true });

    // Invalid heartbeat rejected with 400
    const hbInvalid = await fetch(`${srv.baseUrl}/api/host/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userKey: 'x', hostId: 'bad-pc' }),
    });
    assert.equal(hbInvalid.status, 400);

    // 2. GET /api/hosts isolation
    const aliceListRes = await fetch(`${srv.baseUrl}/api/hosts?u=alice-01`);
    assert.equal(aliceListRes.status, 200);
    const aliceList = await aliceListRes.json();
    assert.equal(aliceList.ok, true);
    assert.equal(aliceList.hosts.length, 1);
    assert.equal(aliceList.hosts[0].hostId, 'alice-pc-1');
    assert.equal(aliceList.hosts[0].name, 'Alice Gaming Rig');
    assert.equal(aliceList.hosts[0].steamFound, true);

    const bobListRes = await fetch(`${srv.baseUrl}/api/hosts?u=bob-02`);
    assert.equal(bobListRes.status, 200);
    const bobList = await bobListRes.json();
    assert.equal(bobList.ok, true);
    assert.equal(bobList.hosts.length, 1);
    assert.equal(bobList.hosts[0].hostId, 'bob-pc-1');
    assert.equal(bobList.hosts[0].name, 'Bob Laptop');

    // Missing or invalid u must return empty list and never leak any host
    for (const query of ['', '?u=', '?u=ab', '?u=bad!user', '?u=unknown-user-99']) {
      const res = await fetch(`${srv.baseUrl}/api/hosts${query}`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.deepEqual(data, { ok: true, hosts: [] });
    }

    // 3. Connect SSE listeners for Alice and Bob
    aliceSse = await openSse(`${srv.baseUrl}/api/host/events?u=alice-01&hostId=alice-pc-1`);
    await aliceSse.nextEvent((e) => e.event === 'ready');

    bobSse = await openSse(`${srv.baseUrl}/api/host/events?u=bob-02&hostId=bob-pc-1`);
    await bobSse.nextEvent((e) => e.event === 'ready');

    // 4. Cross-user session/start: alice-01 targeting bob-pc-1 notifies 0 listeners
    const crossRes = await fetch(`${srv.baseUrl}/api/session/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userKey: 'alice-01',
        hostId: 'bob-pc-1',
        roomId: 'room-cross-1',
        mode: 'stream',
        quality: 'fast',
      }),
    });
    assert.equal(crossRes.status, 200);
    assert.deepEqual(await crossRes.json(), { ok: true, notified: 0 });

    // 5. Valid session/start: alice-01 targeting alice-pc-1 notifies Alice's SSE listener with quality
    const validRes = await fetch(`${srv.baseUrl}/api/session/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userKey: 'alice-01',
        hostId: 'alice-pc-1',
        roomId: 'room-alice-1',
        mode: 'pin',
        quality: 'beautiful',
      }),
    });
    assert.equal(validRes.status, 200);
    assert.deepEqual(await validRes.json(), { ok: true, notified: 1 });

    const startEvt = await aliceSse.nextEvent((e) => e.event === 'session_start');
    assert.deepEqual(startEvt.data, {
      roomId: 'room-alice-1',
      mode: 'pin',
      quality: 'beautiful',
    });

    // Give a brief tick and confirm Bob received zero session_start events
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(
      bobSse.events.filter((e) => e.event === 'session_start').length,
      0,
      'Bob SSE listener must never receive Alice session_start events',
    );

    // 6. Bob cannot hijack Alice's existing roomId
    const hijackRes = await fetch(`${srv.baseUrl}/api/session/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userKey: 'bob-02',
        hostId: 'bob-pc-1',
        roomId: 'room-alice-1',
      }),
    });
    assert.equal(hijackRes.status, 403);
  } finally {
    await aliceSse?.close();
    await bobSse?.close();
    await srv.close();
  }
});

test('server RAM anti-bloat caps & child process PORT=0 startup', async () => {
  assert.equal(MAX_HOSTS, 500);
  assert.equal(MAX_ROOMS, 500);
  assert.equal(MAX_ROOM_QUEUE, 64);
  assert.equal(sanitizeUserKey('  alice-01  '), 'alice-01');
  assert.equal(sanitizeUserKey('ab'), null);
  assert.equal(sanitizeUserKey('bad key!'), null);

  // Verify cap eviction using small custom caps
  const cappedSrv = await startTestServer({ maxHosts: 2, maxRooms: 2, maxRoomQueue: 2 });
  let roomClientSse = null;
  try {
    for (const id of ['h1', 'h2', 'h3']) {
      const r = await fetch(`${cappedSrv.baseUrl}/api/host/heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userKey: 'cap-user', hostId: id, name: id }),
      });
      assert.equal(r.status, 200);
    }
    const list = await (await fetch(`${cappedSrv.baseUrl}/api/hosts?u=cap-user`)).json();
    assert.equal(list.hosts.length, 2);
    assert.deepEqual(
      list.hosts.map((h) => h.hostId),
      ['h2', 'h3'],
    );

    // Queue cap at maxRoomQueue = 2
    for (let i = 1; i <= 4; i++) {
      const sigRes = await fetch(`${cappedSrv.baseUrl}/api/room/signal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId: 'cap-room', from: 'host', type: 'ice', payload: { seq: i } }),
      });
      assert.equal(sigRes.status, 200);
    }
    roomClientSse = await openSse(`${cappedSrv.baseUrl}/api/room/events?roomId=cap-room&role=client`);
    await roomClientSse.nextEvent((e) => e.event === 'ready');
    await new Promise((r) => setTimeout(r, 50));
    const replayed = roomClientSse.events.filter((e) => e.event === 'signal');
    assert.equal(replayed.length, 2);
    assert.deepEqual(
      replayed.map((e) => e.data.payload.seq),
      [3, 4],
    );
  } finally {
    await roomClientSse?.close();
    await cappedSrv.close();
  }

  // Verify importing server/index.mjs directly (as Hostinger does) calls listen() without requiring argv[1] === file
  const childEnv = { ...process.env, PORT: '0' };
  delete childEnv.STEAMLINK_NO_AUTO_LISTEN;
  const child = spawn(
    process.execPath,
    ['--input-type=module', '-e', `import ${JSON.stringify(`file://${SERVER_PATH.replace(/\\/g, '/')}`)};`],
    {
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  try {
    const port = await new Promise((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        reject(new Error(`Server child did not listen in time. stdout=${stdout} stderr=${stderr}`));
      }, 5000);
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString('utf8');
        const m = stdout.match(/listening on port (\d+)/i);
        if (m) {
          clearTimeout(timer);
          resolve(Number(m[1]));
        }
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Server child exited early (${code}). stderr=${stderr}`));
      });
    });

    assert.ok(port > 0, 'Child server should bind an ephemeral port > 0');
    const res = await fetch(`http://127.0.0.1:${port}/api/hosts?u=alice-01`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, hosts: [] });
  } finally {
    if (!child.killed) {
      child.kill();
      await new Promise((resolve) => child.once('exit', resolve));
    }
  }
});

test('bridge parseArgs, resolveUserKey, and multi-STUN configuration', async () => {
  assert.ok(Array.isArray(DEFAULT_ICE_SERVERS));
  assert.equal(DEFAULT_ICE_SERVERS.length, 3);
  assert.deepEqual(
    DEFAULT_ICE_SERVERS.map((s) => s.urls),
    [
      'stun:stun.l.google.com:19302',
      'stun:stun1.l.google.com:19302',
      'stun:stun.cloudflare.com:3478',
    ],
  );

  const prevEnvUser = process.env.STEAMLINK_USER;
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sl-userkey-test-'));
  try {
    delete process.env.STEAMLINK_USER;

    const p1 = parseArgs(['--user', 'alice-01', '--server', 'https://example.com/']);
    assert.equal(p1.userKey, 'alice-01');
    assert.equal(p1.serverUrl, 'https://example.com');

    const p2 = parseArgs(['-u', 'bob_02', '--user-key-file', path.join(tmpDir, 'custom.key')]);
    assert.equal(p2.userKey, 'bob_02');
    assert.equal(p2.userKeyFilePath, path.join(tmpDir, 'custom.key'));

    process.env.STEAMLINK_USER = 'env_user_99';
    const pEnv = parseArgs([]);
    assert.equal(pEnv.userKey, 'env_user_99');
    delete process.env.STEAMLINK_USER;

    // Auto-generation + persistence
    const keyFile = path.join(tmpDir, '.user-key');
    const generated = resolveUserKey([], keyFile);
    assert.match(generated, /^SL-[A-Z0-9]{6}$/);
    assert.match(generated, USER_KEY_REGEX);

    const persisted = (await fs.readFile(keyFile, 'utf8')).trim();
    assert.equal(persisted, generated);

    // Subsequent call reads the persisted key
    const reloaded = resolveUserKey([], keyFile);
    assert.equal(reloaded, generated);

    // Explicit --user overrides file without overwriting it
    const overridden = resolveUserKey(['--user', 'override-01'], keyFile);
    assert.equal(overridden, 'override-01');
    assert.equal((await fs.readFile(keyFile, 'utf8')).trim(), generated);
  } finally {
    if (prevEnvUser === undefined) delete process.env.STEAMLINK_USER;
    else process.env.STEAMLINK_USER = prevEnvUser;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('cloud session/start buffers early offer and ICE while bridge async init is pending', async () => {
  const accounts = createAccountBook();
  const anon = accounts.createAnonSession();
  const hostId = 'cloud-123456';
  accounts.addPairedHost(anon.accountId, {
    hostId,
    name: 'Cloud Gaming PC',
    steamId: '76561198000001234',
    hostClientId: '123456',
    deviceId: '987654',
    secretKeyHex: '11'.repeat(32),
  });

  const eventsObserved = [];
  const fakePc = {
    iceGatheringState: 'complete',
    onIceCandidate: {
      subscribe: (cb) => { fakePc._onIce = cb; },
    },
    async setRemoteDescription(desc) {
      eventsObserved.push(['setRemoteDescription', desc.type, desc.sdp]);
    },
    async addIceCandidate(cand) {
      eventsObserved.push(['addIceCandidate', cand.candidate]);
    },
    async createAnswer() {
      return { type: 'answer', sdp: 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n' };
    },
    async setLocalDescription(ans) {
      this.localDescription = ans;
      queueMicrotask(() => {
        fakePc._onIce?.({ toJSON: () => ({ candidate: 'candidate:1 1 udp 1 127.0.0.1 9999 typ host', sdpMid: '0' }) });
      });
    },
  };

  const srv = await startTestServer({
    accounts,
    createCloudBridge: async () => {
      await new Promise((r) => setTimeout(r, 150));
      return {
        bridge: { pc: fakePc },
        RTCSessionDescription: class {
          constructor(sdp, type) { this.sdp = sdp; this.type = type; }
        },
        RTCIceCandidate: class {
          constructor(c) { Object.assign(this, c); }
        },
      };
    },
  });

  const headers = { Authorization: `Bearer ${anon.token}` };
  let clientSse = null;
  try {
    const roomId = 'cloud-race-room';
    clientSse = await openSse(`${srv.baseUrl}/api/room/events?roomId=${roomId}&role=client`, headers);
    await clientSse.nextEvent((e) => e.event === 'ready');

    const startRes = await fetch(`${srv.baseUrl}/api/session/start`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ hostId, roomId, mode: 'stream' }),
    });
    assert.equal(startRes.status, 200);
    assert.deepEqual(await startRes.json(), { ok: true, notified: 1 });

    // Send early ICE and offer BEFORE 150ms createCloudBridge finishes
    const iceRes = await fetch(`${srv.baseUrl}/api/room/signal`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomId,
        from: 'client',
        type: 'ice',
        payload: { candidate: 'candidate:client 1 udp 1 10.0.0.2 5000 typ host' },
      }),
    });
    assert.equal(iceRes.status, 200);

    const offerRes = await fetch(`${srv.baseUrl}/api/room/signal`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomId,
        from: 'client',
        type: 'offer',
        payload: { type: 'offer', sdp: 'v=0\r\noffer' },
      }),
    });
    assert.equal(offerRes.status, 200);

    const ansEv = await clientSse.nextEvent((e) => e.event === 'signal' && e.data?.type === 'answer');
    assert.equal(ansEv.data.payload.type, 'answer');
    const hostIceEv = await clientSse.nextEvent((e) => e.event === 'signal' && e.data?.type === 'ice');
    assert.match(hostIceEv.data.payload.candidate, /127\.0\.0\.1 9999/);

    assert.deepEqual(eventsObserved, [
      ['setRemoteDescription', 'offer', 'v=0\r\noffer'],
      ['addIceCandidate', 'candidate:client 1 udp 1 10.0.0.2 5000 typ host'],
    ]);
  } finally {
    await clientSse?.close();
    await srv.close();
  }
});

test('bridge exports RTCIceCandidate & RTCSessionDescription and server/index.mjs avoids bare werift import', async () => {
  const bridgeMod = await import('../bridge.mjs');
  assert.equal(typeof bridgeMod.RTCIceCandidate, 'function');
  assert.equal(typeof bridgeMod.RTCSessionDescription, 'function');
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const serverSrc = await fs.readFile(path.resolve(import.meta.dirname, '../../server/index.mjs'), 'utf8');
  assert.equal(/import\(\s*['"]werift['"]\s*\)/.test(serverSrc), false, 'server/index.mjs must import werift types from bridge.mjs, not bare import("werift")');
});

test('cloud /api/ice returns built-in TURN servers for authenticated paired cloud host', async () => {
  const accounts = createAccountBook();
  const anon = accounts.createAnonSession();
  accounts.addPairedHost(anon.accountId, {
    hostId: 'cloud-987654321',
    name: 'Tesla Cloud PC',
    steamId: '76561198000001234',
    hostClientId: '987654321',
    deviceId: '1122334455',
    secretKeyHex: '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff',
  });

  const srv = await startTestServer({
    accounts,
    enableCloudTurn: true,
    turnUdpPort: 0,
    turnTcpPort: 0,
    publicIp: '203.0.113.55',
    discoverPublicIp: false,
  });

  try {
    const res = await fetch(`${srv.baseUrl}/api/ice?hostId=cloud-987654321`, {
      headers: { Authorization: `Bearer ${anon.token}` },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    const turnEntry = body.iceServers.find((s) => Array.isArray(s.urls) && s.urls.some((u) => u.startsWith('turn:203.0.113.55:')));
    assert.ok(turnEntry, 'Expected built-in TURN entry for cloud host');
    assert.ok(turnEntry.urls.some((u) => u.includes('transport=udp')));
    assert.ok(turnEntry.urls.some((u) => u.includes('transport=tcp')));
    assert.ok(turnEntry.username && turnEntry.credential);

    // Unauthenticated request must NOT leak TURN credentials
    const unauthRes = await fetch(`${srv.baseUrl}/api/ice?hostId=cloud-987654321`);
    const unauthBody = await unauthRes.json();
    assert.deepEqual(unauthBody.iceServers, []);
  } finally {
    await srv.close();
  }
});
