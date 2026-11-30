// WICG Direct Sockets UDPSocket (Bound Mode) sarmalayıcısı
// Kaynak: https://github.com/WICG/direct-sockets/blob/main/docs/explainer.md

export class DirectUdpBridge {
  constructor() {
    this.socket = null;
    this.writer = null;
    this.reader = null;
    this.running = false;
  }

  static isSupported() {
    return typeof globalThis.UDPSocket === 'function';
  }

  async open(localAddress = '0.0.0.0', onPacket) {
    if (!DirectUdpBridge.isSupported()) {
      throw new Error('UDPSocket API bulunamadi (uygulama Chrome IWA olarak acilmali)');
    }
    this.socket = new globalThis.UDPSocket({ localAddress });
    const { readable, writable, localAddress: boundIp, localPort } = await this.socket.opened;
    this.writer = writable.getWriter();
    this.reader = readable.getReader();
    this.running = true;

    this._readLoop(onPacket);
    return { boundIp, localPort };
  }

  async _readLoop(onPacket) {
    try {
      while (this.running) {
        const { value, done } = await this.reader.read();
        if (done) break;
        if (value && onPacket) onPacket(value);
      }
    } catch (err) {
      if (this.running) console.error('UDP okuma hatasi:', err);
    }
  }

  async send(data, remoteAddress, remotePort) {
    if (!this.writer) throw new Error('UDP soketi acik degil');
    await this.writer.ready;
    await this.writer.write({
      data: data instanceof Uint8Array ? data : new Uint8Array(data),
      remoteAddress,
      remotePort,
    });
  }

  async close() {
    this.running = false;
    try { await this.reader?.cancel(); } catch {}
    try { await this.writer?.close(); } catch {}
    try { await this.socket?.close(); } catch {}
  }
}

export function buildStunBindingRequest() {
  const txid = crypto.getRandomValues(new Uint8Array(12));
  const pkt = new Uint8Array(20);
  pkt.set([0x00, 0x01, 0x00, 0x00, 0x21, 0x12, 0xa4, 0x42], 0);
  pkt.set(txid, 8);
  return { pkt, txid };
}
