#!/usr/bin/env bash
# SteamLink-Tesla VPS Ağ & Çekirdek Düşük Gecikme Yapılandırması (Ubuntu 22.04 / 24.04)
# - 226 KB+ H.264 IDR kare mikro-patlamalarında UDP paket düşmesini önlemek için rmem_max / wmem_max = 8 MB
# - Hücresel LTE CGNAT baz istasyonu geçişlerinde bufferbloat'ı azaltmak için fq + BBR
# - Yerleşik bulut TURN (13478/udp, 13479/tcp ve standart 3478/udp+tcp) güvenlik duvarı kuralları

set -euo pipefail

SYSCTL_FILE="/etc/sysctl.d/99-steamlink-tesla.conf"

cat > "${SYSCTL_FILE}" <<'EOF'
net.core.rmem_max = 8388608
net.core.wmem_max = 8388608
net.core.rmem_default = 1048576
net.core.wmem_default = 1048576
net.core.default_qdisc = fq
net.ipv4.tcp_congestion_control = bbr
EOF

sysctl --system >/dev/null

if command -v ufw >/dev/null 2>&1; then
  ufw allow 13478/udp >/dev/null || true
  ufw allow 13479/tcp >/dev/null || true
  ufw allow 3478/udp >/dev/null || true
  ufw allow 3478/tcp >/dev/null || true
fi

echo "[setup-vps-network] OK:"
sysctl net.core.rmem_max net.core.wmem_max net.core.default_qdisc net.ipv4.tcp_congestion_control
