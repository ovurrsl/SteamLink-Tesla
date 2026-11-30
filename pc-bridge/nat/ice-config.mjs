import { manualForwardSteps } from './portmap.mjs';

export function buildIceConfig({
  publicIp = null,
  localIps = [],
  ipv6 = [],
  turn = null,
  portMap = null,
} = {}) {
  const stun = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ];
  const browser = [...stun];
  const bridge = [...stun];
  const host = publicIp || localIps[0] || null;
  if (turn?.udpPort && turn?.tcpPort && turn.username && turn.password) {
    const urls = [];
    if (host) {
      urls.push(`turn:${host}:${turn.udpPort}?transport=udp`);
      urls.push(`turn:${host}:${turn.tcpPort}?transport=tcp`);
    }
    for (const ip of ipv6) {
      if (!ip.includes(':')) continue;
      urls.push(`turn:[${ip}]:${turn.udpPort}?transport=udp`);
      urls.push(`turn:[${ip}]:${turn.tcpPort}?transport=tcp`);
    }
    if (urls.length) {
      browser.push({ urls, username: turn.username, credential: turn.password });
      bridge.push({
        urls: [`turn:127.0.0.1:${turn.udpPort}?transport=udp`],
        username: turn.username,
        credential: turn.password,
      });
    }
  }
  const manual = manualForwardSteps({
    udpPort: portMap?.ok ? null : turn?.udpPort,
    tcpPort: portMap?.ok ? null : turn?.tcpPort,
    publicIp,
  });
  if (portMap?.ok) {
    manual.unshift(`UPnP ile ${portMap.mappings?.length || 0} port yönlendirildi (${portMap.method}).`);
  }
  return {
    iceServers: browser,
    bridgeIceServers: bridge,
    nat: {
      publicIp: publicIp || null,
      localIps,
      ipv6,
      portMapOk: Boolean(portMap?.ok),
      portMapMethod: portMap?.method || null,
      turnUdp: turn?.udpPort || null,
      turnTcp: turn?.tcpPort || null,
      manual,
    },
  };
}

export const CANDIDATE_LABELS = {
  host: 'yerel',
  srflx: 'sunucu yansıması',
  prflx: 'eş yansıması',
  relay: 'TURN rölesi',
};

export function describeCandidate(type) {
  return CANDIDATE_LABELS[type] || type || 'bilinmiyor';
}
