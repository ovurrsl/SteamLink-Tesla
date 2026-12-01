// Yerel vendor-steamlink/manifest.json varsa ikon, yazı tipi ve zemini uygular.
export async function applyVendorTheme(root = document) {
  let manifest;
  try {
    const res = await fetch('./vendor-steamlink/manifest.json', { cache: 'no-store' });
    if (!res.ok) return false;
    manifest = await res.json();
  } catch {
    return false;
  }
  const base = './vendor-steamlink/';
  if (manifest.roles?.background) {
    const bg = root.querySelector('.sl-bg');
    if (bg) {
      bg.style.backgroundImage = `url("${base}${manifest.roles.background}")`;
      bg.style.backgroundSize = 'cover';
      bg.style.backgroundPosition = 'center';
    }
  }
  const slots = {
    monitor: root.querySelector('#btnHostRow .sl-status-icon'),
    controller: root.querySelector('#btnPadRow .sl-status-icon'),
    wifi: root.querySelector('#btnNetRow .sl-status-icon'),
  };
  for (const [role, el] of Object.entries(slots)) {
    const file = manifest.roles?.[role];
    if (!el || !file) continue;
    const img = root.createElement('img');
    img.src = base + file;
    img.alt = '';
    img.className = 'sl-status-icon';
    el.replaceWith(img);
  }
  root.documentElement.dataset.vendorTheme = '1';
  return true;
}
