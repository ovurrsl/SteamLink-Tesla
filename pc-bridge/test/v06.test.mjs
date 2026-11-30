import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStreamLease } from '../stream-lease.mjs';
import { createDeviceLock } from '../device-lock.mjs';
import { viewportToStreamSize, nextBitrateKbps } from '../../web/stream-prefs.js';
import { detectControllerKind, normalizeGamepad } from '../../web/gamepad-map.js';
import { packDualSenseReport, packDs4Report } from '../input/hid-reports.mjs';
import { parseAppManifest, listInstalledGames } from '../steam/library.mjs';
import { buildMagicPacket, parseMac } from '../wol.mjs';
import { buildIceConfig } from '../nat/ice-config.mjs';
import { encodeNatPmpMapping, parseNatPmpMapping, parseSsdpLocation, findWanControl } from '../nat/portmap.mjs';
import { TurnServer } from '../nat/turn-server.mjs';
import {
  ATTR,
  MSG,
  attrValue,
  buildMessage,
  decodeXorAddress,
  encodeAttr,
  encodeXorAddress,
  longTermKey,
  parseMessage,
  randomTid,
} from '../nat/stun.mjs';

test('stream lease hands over and ignores stale release', () => {
  const lease = createStreamLease();
  const first = lease.claim({ deviceKey: 'phone', roomId: 'r1' });
  let reason = null;
  first.record.onSupersede = (nextReason) => { reason = nextReason; };
  const second = lease.claim({ deviceKey: 'tesla', roomId: 'r2' });
  assert.equal(reason, 'other_device');
  assert.equal(second.superseded.roomId, 'r1');
  assert.equal(lease.isCurrent(first.generation), false);
  assert.equal(lease.isCurrent(second.generation), true);
  assert.equal(lease.release(first.generation), false);
  assert.equal(lease.isCurrent(second.generation), true);
  const again = lease.claim({ deviceKey: 'tesla', roomId: 'r3' });
  assert.equal(again.reason, 'same_device');
  const pairing = lease.claim({ deviceKey: 'other', roomId: 'p', mode: 'pair' });
  assert.equal(pairing.ignored, true);
  assert.equal(lease.isCurrent(again.generation), true);
});

test('device lock remembers an approved browser', () => {
  const lock = createDeviceLock();
  assert.equal(lock.isApproved('dev-abc123'), false);
  const pin = lock.begin('dev-abc123', 1_000);
  assert.match(pin, /^\d{4}$/);
  assert.equal(lock.submit('dev-abc123', '0000', 1_100), false);
  assert.equal(lock.submit('dev-abc123', pin, 1_100), true);
  assert.equal(lock.isApproved('dev-abc123'), true);
  assert.equal(lock.submit('dev-abc123', pin, 1_200), false);
});

test('viewport sizes and bitrate steps', () => {
  assert.deepEqual(viewportToStreamSize(1254, 784), { width: 1254, height: 784 });
  assert.deepEqual(viewportToStreamSize(773, 601), { width: 772, height: 600 });
  assert.deepEqual(viewportToStreamSize(1920, 1200), { width: 1920, height: 1200 });
  assert.equal(nextBitrateKbps({ current: 20000, lossPct: 10, rttMs: 40 }), 14000);
  assert.equal(nextBitrateKbps({ current: 10000, lossPct: 0, rttMs: 30, max: 12000 }), 10800);
});

test('gamepad profiles map Tesla raw DualSense and Xbox ids', () => {
  assert.equal(detectControllerKind('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)'), 'dualsense');
  assert.equal(detectControllerKind('DualShock 4'), 'ds4');
  assert.equal(detectControllerKind('Xbox Series X Controller'), 'xbox-series');
  assert.equal(detectControllerKind('Xbox One Controller'), 'xbox-one');
  const raw = normalizeGamepad({
    id: 'DualSense',
    mapping: '',
    buttons: Array.from({ length: 14 }, (_, i) => ({ value: i === 1 ? 1 : 0 })),
    axes: [0.2, -0.2, 0.5, -1, 1, 0.1, -1, 1],
  });
  assert.equal(raw.mapping, 'tesla-playstation');
  assert.equal(raw.buttons[0], 1);
  assert.equal(raw.buttons[2], 0);
  assert.ok(raw.triggers[1] > 0.9);
  assert.equal(raw.axes[2], 0.5);
  assert.equal(raw.buttons[13], 1);
  const standard = normalizeGamepad({
    id: 'Xbox 360',
    mapping: 'standard',
    buttons: [{ value: 1 }, { value: 0 }, { value: 0 }, { value: 0 }],
    axes: [0, 0, 0, 0],
  });
  assert.equal(standard.buttons[0], 1);
  assert.equal(standard.mapping, 'standard');
});

test('DualSense and DS4 reports set Cross and touchpad', () => {
  const buttons = Array(18).fill(0);
  buttons[0] = 1;
  buttons[17] = 1;
  const ds = packDualSenseReport({ buttons, axes: [0, 0, 0, 0], gyro: [10, -20, 30] });
  assert.equal(ds[0], 0x01);
  assert.equal(ds[8] & 0x20, 0x20);
  assert.equal(ds[10] & 0x02, 0x02);
  assert.equal(ds.readInt16LE(16), 10);
  const ds4 = packDs4Report({ buttons, axes: [0, 0, 0, 0] });
  assert.equal(ds4[5] & 0x20, 0x20);
  assert.equal(ds4[7] & 0x02, 0x02);
});

test('installed game manifests parse', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'steamlib-'));
  const apps = path.join(dir, 'steamapps');
  fs.mkdirSync(apps);
  fs.writeFileSync(path.join(apps, 'appmanifest_570.acf'), `"AppState"\n{\n"appid" "570"\n"name" "Örnek Oyun"\n}\n`);
  fs.writeFileSync(path.join(dir, 'steamapps', 'libraryfolders.vdf'), `"libraryfolders"\n{\n"0"\n{\n"path" "${dir.replace(/\\/g, '\\\\')}"\n}\n}\n`);
  const one = parseAppManifest(fs.readFileSync(path.join(apps, 'appmanifest_570.acf'), 'utf8'));
  assert.equal(one.appid, '570');
  const games = listInstalledGames(dir);
  assert.equal(games.length, 1);
  assert.equal(games[0].name, 'Örnek Oyun');
});

test('wake packet is 102 bytes with the MAC repeated', () => {
  const mac = parseMac('01-23-45-67-89-ab');
  const packet = buildMagicPacket(mac);
  assert.equal(packet.length, 102);
  assert.equal(packet.subarray(0, 6).every((b) => b === 0xff), true);
  assert.equal(packet.subarray(6, 12).equals(mac), true);
  assert.equal(packet.subarray(96, 102).equals(mac), true);
});

test('ice config adds TURN for the browser and loopback for the bridge', () => {
  const ice = buildIceConfig({
    publicIp: '203.0.113.8',
    localIps: ['192.168.1.20'],
    ipv6: [],
    turn: { udpPort: 3478, tcpPort: 3479, username: 'u', password: 'p' },
    portMap: { ok: false, mappings: [] },
  });
  const turn = ice.iceServers.find((item) => String(item.urls).includes('turn:'));
  assert.ok(turn.urls.some((url) => url.startsWith('turn:203.0.113.8:3478')));
  assert.equal(ice.bridgeIceServers.at(-1).urls[0], 'turn:127.0.0.1:3478?transport=udp');
  assert.equal(ice.nat.portMapOk, false);
  assert.ok(ice.nat.manual.length > 0);
});

test('port-map helpers read SSDP and NAT-PMP bytes', () => {
  const encoded = encodeNatPmpMapping({ protocol: 'udp', internalPort: 3478, externalPort: 3478, lifetime: 60 });
  assert.equal(encoded[1], 1);
  assert.equal(encoded.readUInt16BE(4), 3478);
  const response = Buffer.alloc(16);
  response[0] = 0;
  response[1] = 129;
  response.writeUInt16BE(3478, 8);
  response.writeUInt16BE(40000, 10);
  assert.equal(parseNatPmpMapping(response).externalPort, 40000);
  assert.equal(parseSsdpLocation('HTTP/1.1 200 OK\r\nLOCATION: http://192.168.1.1/rootDesc.xml\r\n\r\n'), 'http://192.168.1.1/rootDesc.xml');
  const control = findWanControl('<service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>/ctl/IPConn</controlURL></service>', 'http://192.168.1.1/rootDesc.xml');
  assert.equal(control.controlUrl, 'http://192.168.1.1/ctl/IPConn');
});


test('TURN allocate, permission and send indication round-trip on localhost', async () => {
  const turn = new TurnServer({ username: 'user', password: 'secret', udpPort: 0, tcpPort: 0, relayIp: '127.0.0.1' });
  await turn.start();
  const key = longTermKey('user', 'steamlink.local', 'secret');
  const client = dgram.createSocket('udp4');
  const peer = dgram.createSocket('udp4');
  try {
    await new Promise((resolve) => client.bind(0, '127.0.0.1', resolve));
    await new Promise((resolve) => peer.bind(0, '127.0.0.1', resolve));
    const ask = (packet) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('TURN zaman aşımı')), 1500);
      const onMsg = (msg) => {
        const parsed = parseMessage(msg);
        if (!parsed || parsed.type === MSG.DATA_INDICATION) return;
        clearTimeout(timer);
        client.off('message', onMsg);
        resolve(parsed);
      };
      client.on('message', onMsg);
      client.send(packet, turn.udpPort, '127.0.0.1');
    });
    const first = await ask(buildMessage({
      type: MSG.ALLOCATE_REQUEST,
      tid: randomTid(),
      attrs: [encodeAttr(ATTR.REQUESTED_TRANSPORT, Buffer.from([17, 0, 0, 0]))],
    }));
    assert.equal(first.type, MSG.ALLOCATE_ERROR);
    const nonce = attrValue(first, ATTR.NONCE).toString();
    const allocated = await ask(buildMessage({
      type: MSG.ALLOCATE_REQUEST,
      tid: randomTid(),
      integrityKey: key,
      attrs: [
        encodeAttr(ATTR.REQUESTED_TRANSPORT, Buffer.from([17, 0, 0, 0])),
        encodeAttr(ATTR.USERNAME, Buffer.from('user')),
        encodeAttr(ATTR.REALM, Buffer.from('steamlink.local')),
        encodeAttr(ATTR.NONCE, Buffer.from(nonce)),
      ],
    }));
    assert.equal(allocated.type, MSG.ALLOCATE_SUCCESS);
    const relay = decodeXorAddress(attrValue(allocated, ATTR.XOR_RELAYED_ADDRESS));
    assert.equal(relay.ip, '127.0.0.1');
    const permitted = await ask(buildMessage({
      type: MSG.CREATE_PERM_REQUEST,
      tid: randomTid(),
      integrityKey: key,
      attrs: [
        encodeAttr(ATTR.XOR_PEER_ADDRESS, encodeXorAddress('127.0.0.1', peer.address().port)),
        encodeAttr(ATTR.USERNAME, Buffer.from('user')),
        encodeAttr(ATTR.REALM, Buffer.from('steamlink.local')),
        encodeAttr(ATTR.NONCE, Buffer.from(nonce)),
      ],
    }));
    assert.equal(permitted.type, MSG.CREATE_PERM_SUCCESS);
    const heard = new Promise((resolve) => peer.once('message', (msg) => resolve(msg.toString())));
    client.send(buildMessage({
      type: MSG.SEND_INDICATION,
      tid: randomTid(),
      attrs: [
        encodeAttr(ATTR.XOR_PEER_ADDRESS, encodeXorAddress('127.0.0.1', peer.address().port)),
        encodeAttr(ATTR.DATA, Buffer.from('merhaba')),
      ],
    }), turn.udpPort, '127.0.0.1');
    assert.equal(await heard, 'merhaba');
  } finally {
    client.close();
    peer.close();
    await turn.stop();
  }
});
