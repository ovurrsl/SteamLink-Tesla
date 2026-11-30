import { DirectUdpBridge, buildStunBindingRequest } from './udp-bridge.js';

const out = document.getElementById('out');
const log = (msg) => { out.textContent += msg + '\n'; };

document.getElementById('btnCaps').addEventListener('click', async () => {
  out.textContent = '';
  log('UDPSocket (Direct Sockets): ' + DirectUdpBridge.isSupported());
  log('SharedArrayBuffer (COOP/COEP): ' + (typeof SharedArrayBuffer === 'function'));
  log('WebCodecs VideoDecoder: ' + (typeof VideoDecoder === 'function'));
  log('AudioWorklet: ' + (typeof AudioWorkletNode === 'function'));
  log('Gamepad API: ' + (typeof navigator.getGamepads === 'function'));
  if (typeof VideoDecoder === 'function') {
    const sup = await VideoDecoder.isConfigSupported({ codec: 'avc1.42E01E' });
    log('H.264 (avc1.42E01E) VideoDecoder: ' + sup.supported);
  }
});

document.getElementById('btnUdp').addEventListener('click', async () => {
  out.textContent = 'Doğrudan UDP soketi açılıyor...\n';
  const bridge = new DirectUdpBridge();
  try {
    const { pkt, txid } = buildStunBindingRequest();
    const t0 = performance.now();
    let gotReply = false;
    const { boundIp, localPort } = await bridge.open('0.0.0.0', ({ data, remoteAddress, remotePort }) => {
      if (data.length >= 20 && data[0] === 0x01 && data[1] === 0x01) {
        const match = txid.every((b, i) => data[8 + i] === b);
        if (match) {
          gotReply = true;
          const rtt = (performance.now() - t0).toFixed(1);
          log(`BAŞARILI! ${remoteAddress}:${remotePort} -> ${data.length} bayt STUN yanıtı (${rtt} ms)`);
        }
      }
    });
    log(`Yerel UDP bağlandı: ${boundIp}:${localPort}`);
    // Google Public DNS IP üzerinden STUN yerine doğrudan 74.125.250.129:19302
    await bridge.send(pkt, '74.125.250.129', 19302);
    setTimeout(async () => {
      if (!gotReply) log('Zaman aşımı: UDP yanıtı gelmedi.');
      await bridge.close();
    }, 2500);
  } catch (err) {
    log('HATA: ' + err.message);
  }
});

document.getElementById('btnCm').addEventListener('click', async () => {
  out.textContent = 'Steam CM listesi alınıyor...\n';
  try {
    const res = await fetch('https://api.steampowered.com/ISteamDirectory/GetCMListForConnect/v1/?cellid=0&cmtype=websockets');
    const json = await res.json();
    const ep = json?.response?.serverlist?.[0]?.endpoint;
    log('Örnek Steam CM: ' + ep);
    const ws = new WebSocket(`wss://${ep}/remoteplay/`);
    ws.onopen = () => {
      log(`BAŞARILI! wss://${ep}/remoteplay/ bağlantısı açıldı.`);
      ws.close();
    };
    ws.onerror = () => log('WebSocket bağlantı hatası.');
  } catch (err) {
    log('HATA: ' + err.message);
  }
});
