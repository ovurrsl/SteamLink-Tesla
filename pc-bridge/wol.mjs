import dgram from 'node:dgram';

export function parseMac(input) {
  const hex = String(input || '').trim().replace(/[^0-9a-fA-F]/g, '');
  if (hex.length !== 12) return null;
  return Buffer.from(hex, 'hex');
}

export function buildMagicPacket(mac) {
  const addr = Buffer.isBuffer(mac) ? mac : parseMac(mac);
  if (!addr || addr.length !== 6) throw new Error('Geçersiz MAC adresi');
  const packet = Buffer.alloc(6 + 16 * 6, 0xff);
  for (let i = 0; i < 16; i += 1) addr.copy(packet, 6 + i * 6);
  return packet;
}

export function sendMagicPacket(mac, { address = '255.255.255.255', port = 9 } = {}) {
  const packet = buildMagicPacket(mac);
  return new Promise((resolve, reject) => {
    const sock = dgram.createSocket('udp4');
    const finish = (err) => {
      try { sock.close(); } catch { /* ignore */ }
      if (err) reject(err);
      else resolve({ bytes: packet.length, address, port });
    };
    sock.once('error', finish);
    try {
      sock.bind(() => {
        try { sock.setBroadcast(true); } catch { /* bazı ağlarda yayın kapalı */ }
        sock.send(packet, port, address, (err) => finish(err));
      });
    } catch (err) {
      finish(err);
    }
  });
}
