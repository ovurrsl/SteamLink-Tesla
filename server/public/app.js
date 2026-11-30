// SteamLink-Tesla Tarayıcı İstemcisi (v0.1 — Chrome Linux/Win/Android, iOS, Tesla Chromium 148)
// - Hostinger yalnızca ilk 1 sn'lik WebRTC el sıkışmasını yapar; P2P kurulunca SSE kapatılır.
// - Gamepad API (PS5 DualSense / Xbox) + isteğe bağlı Klavye/Fare DataChannel üzerinden doğrudan PC'ye akar.

const hostShelf = document.getElementById('hostShelf');
const btnPlay = document.getElementById('btnPlay');
const btnPin = document.getElementById('btnPin');
const btnRefresh = document.getElementById('btnRefresh');
const btnSettings = document.getElementById('btnSettings');
const statusLine = document.getElementById('statusLine');
const pillNet = document.getElementById('pillNet');
const pillPad = document.getElementById('pillPad');
const pinModal = document.getElementById('pinModal');
const pinDisplay = document.getElementById('pinDisplay');
const settingsModal = document.getElementById('settingsModal');
const chkKbMouse = document.getElementById('chkKbMouse');
const streamView = document.getElementById('streamView');
const remoteVideo = document.getElementById('remoteVideo');
const streamStats = document.getElementById('streamStats');

let hosts = [];
let selectedHostId = null;
let pc = null;
let dataChannel = null;
let roomEs = null;
let padLoopId = null;

function setStatus(text) {
  statusLine.textContent = text;
}

function randomHex(bytes = 16) {
  const arr = crypto.getRandomValues(new Uint8Array(bytes));
  return [...arr].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function refreshHosts() {
  setStatus('Bilgisayarlar aranıyor...');
  try {
    const r = await fetch('/api/hosts', { cache: 'no-store' });
    const data = await r.json();
    hosts = data.hosts || [];
    renderHosts();
    pillNet.textContent = `Ağ: ${hosts.length} PC bulundu`;
    pillNet.classList.toggle('ok', hosts.length > 0);
    setStatus(hosts.length ? '' : 'Açık PC bulunamadı. Windows bilgisayarda pc-bridge (node bridge.mjs) çalıştırın.');
  } catch (e) {
    setStatus('Sunucuya erişilemedi: ' + e.message);
  }
}

function renderHosts() {
  if (!hosts.length) {
    selectedHostId = null;
    btnPlay.disabled = true;
    hostShelf.innerHTML = `
      <div class="host-card">
        <div class="host-icon">🖥️</div>
        <div class="host-name">Bilgisayar Bulunamadı</div>
        <div class="host-meta">PC'de bridge.mjs başlatın</div>
      </div>`;
    return;
  }
  if (!selectedHostId || !hosts.some((h) => h.hostId === selectedHostId)) {
    selectedHostId = hosts[0].hostId;
  }
  btnPlay.disabled = false;
  hostShelf.innerHTML = hosts.map((h) => `
    <div class="host-card ${h.hostId === selectedHostId ? 'selected' : ''}" data-id="${h.hostId}">
      <div class="host-icon">🖥️</div>
      <div class="host-name">${h.name}</div>
      <div class="host-meta ${h.steamFound ? 'ready' : ''}">
        ${h.steamFound ? '● Steam Hazır' : '○ Steam Bekleniyor'}
      </div>
    </div>`).join('');

  hostShelf.querySelectorAll('.host-card').forEach((el) => {
    el.addEventListener('click', () => {
      selectedHostId = el.dataset.id;
      renderHosts();
    });
  });
}

async function startWebRtcSession(mode = 'stream') {
  if (!selectedHostId) return;
  cleanupConnection();

  const roomId = randomHex(16);
  setStatus('Doğrudan WebRTC P2P bağlantısı kuruluyor...');

  pc = new RTCPeerConnection({
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
  });

  pc.addTransceiver('video', { direction: 'recvonly' });
  pc.addTransceiver('audio', { direction: 'recvonly' });

  dataChannel = pc.createDataChannel('input', { ordered: false, maxRetransmits: 0 });
  dataChannel.onopen = () => {
    streamStats.textContent = 'WebRTC P2P Bağlı (Hostinger devreden çıktı)';
    // P2P kuruldu: Hostinger SSE sinyalleşmesini kapat → 0 Hostinger yükü!
    if (roomEs) { roomEs.close(); roomEs = null; }
    startInputLoop();
  };

  pc.ontrack = (ev) => {
    if (ev.streams && ev.streams[0]) {
      remoteVideo.srcObject = ev.streams[0];
    }
  };

  pc.onicecandidate = async (ev) => {
    if (ev.candidate) {
      await fetch('/api/room/signal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId, from: 'client', type: 'ice', payload: ev.candidate }),
      });
    }
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') {
      streamView.classList.add('active');
      setStatus('');
    } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
      setStatus('WebRTC bağlantısı koptu (' + pc.connectionState + ')');
    }
  };

  const pendingIce = [];
  let remoteReady = false;
  roomEs = new EventSource(`/api/room/events?roomId=${roomId}&role=client`);
  roomEs.addEventListener('signal', async (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'answer') {
      await pc.setRemoteDescription(msg.payload);
      remoteReady = true;
      while (pendingIce.length > 0) {
        try { await pc.addIceCandidate(pendingIce.shift()); } catch {}
      }
    } else if (msg.type === 'ice' && msg.payload) {
      if (!remoteReady) {
        pendingIce.push(msg.payload);
      } else {
        try { await pc.addIceCandidate(msg.payload); } catch {}
      }
    } else if (msg.type === 'pin_code') {
      pinDisplay.textContent = msg.payload.pin;
      pinModal.classList.add('open');
      setStatus('Windows Steam penceresinde açılan kutuya bu 4 haneli PIN kodunu girin.');
    } else if (msg.type === 'pin_result') {
      pinModal.classList.remove('open');
      if (roomEs) { roomEs.close(); roomEs = null; }
      if (msg.payload.ok) {
        setStatus('✓ Steam başarıyla eşleştirildi! Artık Oynamaya Başla diyebilirsiniz.');
      } else {
        setStatus('Eşleştirme hatası: ' + (msg.payload.error || 'bilinmeyen hata'));
      }
    }
  });

  await fetch('/api/session/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hostId: selectedHostId, roomId, mode }),
  });

  if (mode === 'pair') return;

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await fetch('/api/room/signal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomId, from: 'client', type: 'offer', payload: offer }),
  });
}

function sendInput(obj) {
  if (dataChannel && dataChannel.readyState === 'open') {
    dataChannel.send(JSON.stringify(obj));
  }
}

function startInputLoop() {
  cancelAnimationFrame(padLoopId);
  const tick = () => {
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
    if (pads.length > 0) {
      const g = pads[0];
      sendInput({
        t: 'gp',
        b: g.buttons.map((b) => (b.pressed ? 1 : 0)),
        a: g.axes.map((v) => Math.round(v * 1000) / 1000),
      });
    }
    padLoopId = requestAnimationFrame(tick);
  };
  padLoopId = requestAnimationFrame(tick);
}

// Klavye ve Fare olayları (isteğe bağlı)
window.addEventListener('keydown', (e) => {
  if (!streamView.classList.contains('active') || !chkKbMouse.checked) return;
  e.preventDefault();
  sendInput({ t: 'kd', code: e.code });
});
window.addEventListener('keyup', (e) => {
  if (!streamView.classList.contains('active') || !chkKbMouse.checked) return;
  e.preventDefault();
  sendInput({ t: 'ku', code: e.code });
});
remoteVideo.addEventListener('mousemove', (e) => {
  if (!streamView.classList.contains('active') || !chkKbMouse.checked) return;
  const r = remoteVideo.getBoundingClientRect();
  sendInput({
    t: 'mm',
    x: Math.round(((e.clientX - r.left) / r.width) * 10000) / 10000,
    y: Math.round(((e.clientY - r.top) / r.height) * 10000) / 10000,
  });
});
remoteVideo.addEventListener('mousedown', (e) => {
  if (!streamView.classList.contains('active') || !chkKbMouse.checked) return;
  sendInput({ t: 'md', btn: e.button });
});
remoteVideo.addEventListener('mouseup', (e) => {
  if (!streamView.classList.contains('active') || !chkKbMouse.checked) return;
  sendInput({ t: 'mu', btn: e.button });
});

function cleanupConnection() {
  cancelAnimationFrame(padLoopId);
  if (roomEs) { roomEs.close(); roomEs = null; }
  if (dataChannel) { try { dataChannel.close(); } catch {} dataChannel = null; }
  if (pc) { try { pc.close(); } catch {} pc = null; }
  remoteVideo.srcObject = null;
  streamView.classList.remove('active');
}

// Gamepad bağlantı göstergesi
window.addEventListener('gamepadconnected', (e) => {
  pillPad.textContent = 'Kol: ' + e.gamepad.id.slice(0, 22);
  pillPad.classList.add('ok');
});
window.addEventListener('gamepaddisconnected', () => {
  pillPad.textContent = 'Kol: Bağlı Değil';
  pillPad.classList.remove('ok');
});

btnPlay.addEventListener('click', () => startWebRtcSession('stream'));
btnPin.addEventListener('click', () => {
  pinDisplay.textContent = '....';
  pinModal.classList.add('open');
  startWebRtcSession('pair');
});
btnRefresh.addEventListener('click', refreshHosts);
btnSettings.addEventListener('click', () => settingsModal.classList.add('open'));
document.getElementById('btnClosePin').addEventListener('click', () => pinModal.classList.remove('open'));
document.getElementById('btnCloseSettings').addEventListener('click', () => settingsModal.classList.remove('open'));
document.getElementById('btnDisconnect').addEventListener('click', cleanupConnection);

refreshHosts();
setInterval(refreshHosts, 15_000);
