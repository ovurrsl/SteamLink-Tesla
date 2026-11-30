import dgram from 'node:dgram';
import os from 'node:os';

export function encodeNatPmpMapping({ protocol = 'udp', internalPort, externalPort, lifetime = 3600 }) {
  const buf = Buffer.alloc(12);
  buf[0] = 0;
  buf[1] = protocol === 'tcp' ? 2 : 1;
  buf.writeUInt16BE(0, 2);
  buf.writeUInt16BE(internalPort & 0xffff, 4);
  buf.writeUInt16BE((externalPort ?? internalPort) & 0xffff, 6);
  buf.writeUInt32BE(lifetime >>> 0, 8);
  return buf;
}

export function parseNatPmpMapping(buf) {
  if (!buf || buf.length < 16 || buf[0] !== 0) return null;
  const opcode = buf[1];
  if (opcode !== 128 && opcode !== 129 && opcode !== 130) return null;
  return {
    protocol: opcode === 130 ? 'tcp' : 'udp',
    result: buf.readUInt16BE(2),
    lifetime: buf.readUInt32BE(4),
    internalPort: buf.readUInt16BE(8),
    externalPort: buf.readUInt16BE(10),
  };
}

export function parseSsdpLocation(message) {
  const text = Buffer.isBuffer(message) ? message.toString('utf8') : String(message || '');
  const match = text.match(/^LOCATION:\s*(\S+)/im);
  return match ? match[1].trim() : null;
}

export function soapAddPortMapping({
  controlUrl = '/ctl',
  service = 'WANIPConnection',
  externalPort,
  internalPort,
  internalClient,
  protocol = 'UDP',
  description = 'SteamLink-Tesla',
  lease = 3600,
}) {
  const ns = `urn:schemas-upnp-org:service:${service}:1`;
  const body = `<?xml version="1.0"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
<s:Body>
<u:AddPortMapping xmlns:u="${ns}">
<NewRemoteHost></NewRemoteHost>
<NewExternalPort>${externalPort}</NewExternalPort>
<NewProtocol>${protocol}</NewProtocol>
<NewInternalPort>${internalPort}</NewInternalPort>
<NewInternalClient>${internalClient}</NewInternalClient>
<NewEnabled>1</NewEnabled>
<NewPortMappingDescription>${description}</NewPortMappingDescription>
<NewLeaseDuration>${lease}</NewLeaseDuration>
</u:AddPortMapping>
</s:Body>
</s:Envelope>`;
  return {
    controlUrl,
    service,
    body,
    headers: {
      'Content-Type': 'text/xml; charset="utf-8"',
      SOAPAction: `"${ns}#AddPortMapping"`,
    },
  };
}

export function listGlobalIpv6() {
  const found = [];
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    for (const entry of entries || []) {
      if (!entry || entry.internal) continue;
      if (entry.family !== 'IPv6' && entry.family !== 6) continue;
      const addr = String(entry.address || '').split('%')[0].toLowerCase();
      if (!addr || addr.startsWith('fe80') || addr === '::1') continue;
      found.push(addr);
    }
  }
  return found;
}

export function listLocalIpv4() {
  const found = [];
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    for (const entry of entries || []) {
      if (!entry || entry.internal) continue;
      if (entry.family !== 'IPv4' && entry.family !== 4) continue;
      if (entry.address) found.push(entry.address);
    }
  }
  return found;
}

export function findWanControl(xml, location) {
  const text = String(xml || '');
  const service = /WANIPConnection/.test(text) ? 'WANIPConnection' : (/WANPPPConnection/.test(text) ? 'WANPPPConnection' : null);
  if (!service) return null;
  const block = text.split(service).slice(1).join(service);
  const match = block.match(/<controlURL>\s*([^<]+)\s*<\/controlURL>/i) || text.match(/<controlURL>\s*([^<]+)\s*<\/controlURL>/i);
  if (!match) return null;
  const raw = match[1].trim();
  try {
    return { service, controlUrl: new URL(raw, location).toString() };
  } catch {
    return null;
  }
}

export async function tryMapPorts(specs, { timeoutMs = 1200, localAddress, fetchImpl = globalThis.fetch } = {}) {
  const result = { ok: false, method: null, mappings: [], externalIp: null, error: null, location: null };
  const client = localAddress || listLocalIpv4()[0];
  if (!client) {
    result.error = 'Yerel IPv4 bulunamadı';
    return result;
  }
  let location = null;
  try {
    location = await ssdpSearch(Math.min(900, timeoutMs));
  } catch (err) {
    result.error = err.message;
  }
  if (!location) {
    result.error = result.error || 'UPnP aygıtı bulunamadı. Yönlendiricide manuel port yönlendirme gerekir.';
    return result;
  }
  result.location = location;
  result.method = 'upnp';
  let xml = '';
  try {
    const res = await fetchImpl(location, { signal: AbortSignal.timeout(timeoutMs) });
    xml = await res.text();
  } catch (err) {
    result.error = `UPnP açıklaması okunamadı: ${err.message}`;
    return result;
  }
  const control = findWanControl(xml, location);
  if (!control) {
    result.error = 'WANIPConnection hizmeti yok. Manuel port yönlendirme gerekir.';
    return result;
  }
  for (const spec of specs) {
    const protocol = String(spec.protocol || 'udp').toUpperCase() === 'TCP' ? 'TCP' : 'UDP';
    const soap = soapAddPortMapping({
      controlUrl: control.controlUrl,
      service: control.service,
      externalPort: spec.externalPort || spec.internalPort,
      internalPort: spec.internalPort,
      internalClient: client,
      protocol,
    });
    try {
      const res = await fetchImpl(control.controlUrl, {
        method: 'POST',
        headers: soap.headers,
        body: soap.body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      if (!res.ok || /<errorCode>/i.test(text) || /fault/i.test(text)) {
        result.error = `Port ${spec.internalPort}/${protocol} eklenemedi`;
        return result;
      }
      result.mappings.push({ ...spec, protocol: protocol.toLowerCase(), via: 'upnp' });
    } catch (err) {
      result.error = err.message;
      return result;
    }
  }
  result.ok = result.mappings.length > 0;
  return result;
}

function ssdpSearch(timeoutMs) {
  return new Promise((resolve) => {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { sock.close(); } catch { /* ignore */ }
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    sock.on('error', () => finish(null));
    sock.on('message', (msg) => {
      const location = parseSsdpLocation(msg);
      if (location) finish(location);
    });
    const payload = Buffer.from(
      'M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: urn:schemas-upnp-org:device:InternetGatewayDevice:1\r\n\r\n',
    );
    try {
      sock.bind(() => {
        try { sock.setBroadcast(true); } catch { /* ignore */ }
        sock.send(payload, 1900, '239.255.255.250', () => {});
      });
    } catch {
      finish(null);
    }
  });
}

export function manualForwardSteps({ udpPort, tcpPort, publicIp }) {
  const steps = [];
  if (udpPort) steps.push(`UDP ${udpPort} → bu bilgisayarın yerel IPv4 adresi (TURN medya).`);
  if (tcpPort) steps.push(`TCP ${tcpPort} → aynı adres (TURN, mobil şebekede UDP kapalıysa).`);
  if (!publicIp) {
    steps.push('Genel IPv4 otomatik bulunamadı. Yönlendiricide WAN IP’yi kontrol edin; çift CGNAT varsa port yönlendirme yetmeyebilir.');
  }
  steps.push('IPv6 açıksa güvenlik duvarında aynı UDP porta gelen trafiğe izin verin. Windows: özel ağda Node.js için UDP izni.');
  return steps;
}
