#!/usr/bin/env bash
# Steam Link -> Selkies bulut ağ geçidi kurulumu (TASLAK, test edilmedi)
# Hedef: Ubuntu 24.04 x86_64, tam KVM VPS (konteyner değil), GPU yok.
# Kullanım:  sudo DOMAIN=oyun.ornek.com PASS='guclu-sifre' bash setup.sh
set -euo pipefail

DOMAIN="${DOMAIN:?DOMAIN=oyun.alanadin.com verin}"
PASS="${PASS:?PASS=... verin (Selkies giris sifresi)}"
GUSER="${GUSER:-gamer}"
RES="${RES:-1280x720}"          # 1920x1080 icin en az 8 ayrilmis vCPU onerilir

[ "$(id -u)" = 0 ] || { echo "root olarak calistirin"; exit 1; }
[ "$(uname -m)" = x86_64 ] || { echo "Steam Link Flatpak yalnizca x86_64"; exit 1; }

echo "== 1) Paketler"
add-apt-repository -y multiverse
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y \
  xvfb openbox x11-utils mesa-utils pulseaudio pulseaudio-utils dbus-user-session dbus-x11 \
  flatpak steam-devices curl jq ca-certificates evtest ffmpeg ufw \
  debian-keyring debian-archive-keyring apt-transport-https gnupg

echo "== 2) Sanal gamepad icin uinput (Selkies cekirdek gamepad'i yaratir, Steam Link evdev'den okur)"
modprobe uinput || { echo "UYARI: uinput modulu yok (linux-image-kvm cekirdegi?). linux-image-generic kurup yeniden baslatin."; }
echo uinput > /etc/modules-load.d/uinput.conf
cat > /etc/udev/rules.d/60-selkies-uinput.rules <<'R'
KERNEL=="uinput", SUBSYSTEM=="misc", MODE="0660", GROUP="input", OPTIONS+="static_node=uinput"
SUBSYSTEM=="input", KERNEL=="event*", MODE="0660", GROUP="input"
SUBSYSTEM=="input", KERNEL=="js*", MODE="0660", GROUP="input"
R
udevadm control --reload-rules && udevadm trigger || true

echo "== 3) Oyun kullanicisi"
id "$GUSER" >/dev/null 2>&1 || useradd -m -s /bin/bash "$GUSER"
usermod -aG input,audio,video "$GUSER"
loginctl enable-linger "$GUSER"     # /run/user/UID ve kullanici systemd'si oturumsuz calissin

echo "== 4) Selkies (native .deb, son surum)"
SELKIES_VERSION="$(curl -fsSL https://api.github.com/repos/selkies-project/selkies/releases/latest | jq -r .tag_name)"
. /etc/os-release
PKG="selkies-${SELKIES_VERSION}-ubuntu${VERSION_ID}-$(dpkg --print-architecture).deb"
curl -fsSLo "/tmp/${PKG}" "https://github.com/selkies-project/selkies/releases/download/${SELKIES_VERSION}/${PKG}"
apt-get install -y "/tmp/${PKG}"

echo "== 5) Steam Link (resmi Flathub paketi, kullanici kurulumu)"
UID_G="$(id -u "$GUSER")"
sudo -u "$GUSER" flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
sudo -u "$GUSER" flatpak install --user -y flathub com.valvesoftware.SteamLink
# X11 zorla, Wayland kapat (Wayland'da takilma raporu var), yazilim GL
sudo -u "$GUSER" flatpak override --user com.valvesoftware.SteamLink \
  --nosocket=wayland --socket=x11 --socket=pulseaudio --device=all \
  --env=SDL_VIDEODRIVER=x11 --env=QT_QPA_PLATFORM=xcb --env=LIBGL_ALWAYS_SOFTWARE=1 \
  --env=GALLIUM_DRIVER=llvmpipe --env=LP_NUM_THREADS=2

echo "== 6) Kullanici systemd servisleri"
UD="/home/$GUSER/.config/systemd/user"; mkdir -p "$UD"
cat > "$UD/xvfb.service" <<U
[Unit]
Description=Sanal ekran :20
[Service]
ExecStart=/usr/bin/Xvfb :20 -screen 0 ${RES}x24 -s 0 -dpms +extension COMPOSITE +extension DAMAGE +extension GLX +extension RANDR +extension RENDER +extension MIT-SHM +extension XFIXES +extension XTEST +iglx +render -nolisten tcp -ac -noreset -shmem
Restart=always
[Install]
WantedBy=default.target
U
cat > "$UD/openbox.service" <<U
[Unit]
After=xvfb.service
Requires=xvfb.service
[Service]
Environment=DISPLAY=:20
ExecStartPre=/bin/sh -c 'until [ -S /tmp/.X11-unix/X20 ]; do sleep 0.5; done'
ExecStart=/usr/bin/openbox
Restart=always
[Install]
WantedBy=default.target
U
cat > "$UD/pulse-selkies.service" <<U
[Unit]
Description=PulseAudio (Steam Link sesi -> Selkies)
[Service]
ExecStart=/usr/bin/pulseaudio --daemonize=no --exit-idle-time=-1 --disallow-exit
Restart=always
[Install]
WantedBy=default.target
U
cat > "$UD/selkies.service" <<U
[Unit]
After=xvfb.service pulse-selkies.service
Requires=xvfb.service
[Service]
Environment=DISPLAY=:20
Environment=XDG_RUNTIME_DIR=/run/user/${UID_G}
Environment=PULSE_SERVER=unix:/run/user/${UID_G}/pulse/native
Environment=SELKIES_UINPUT_GAMEPAD=true
Environment=SELKIES_GAMEPAD_ENABLED=true
Environment=SELKIES_BASIC_AUTH_PASSWORD=${PASS}
ExecStartPre=/bin/sh -c 'until [ -S /tmp/.X11-unix/X20 ]; do sleep 0.5; done'
ExecStart=/usr/bin/selkies --addr=127.0.0.1 --port=8080 --enable-https=false \\
  --basic-auth-user=${GUSER} --encoder=h264enc --use-cpu=true \\
  --framerate=60 --video-bitrate=10000 --rate-control-mode=cbr \\
  --video-streaming-mode=true --audio-bitrate=128000 --enable-resize=false
Restart=always
[Install]
WantedBy=default.target
U
cat > "$UD/steamlink.service" <<U
[Unit]
After=openbox.service pulse-selkies.service
Requires=xvfb.service
[Service]
Environment=DISPLAY=:20
Environment=XDG_RUNTIME_DIR=/run/user/${UID_G}
ExecStartPre=/bin/sh -c 'until [ -S /tmp/.X11-unix/X20 ]; do sleep 0.5; done'
ExecStart=/usr/bin/flatpak run --user com.valvesoftware.SteamLink
Restart=on-failure
RestartSec=3
[Install]
WantedBy=default.target
U
chown -R "$GUSER:$GUSER" "/home/$GUSER/.config"
sudo -u "$GUSER" XDG_RUNTIME_DIR="/run/user/$UID_G" systemctl --user daemon-reload
sudo -u "$GUSER" XDG_RUNTIME_DIR="/run/user/$UID_G" systemctl --user enable --now xvfb openbox pulse-selkies selkies steamlink

echo "== 7) HTTPS: Caddy (Let's Encrypt) -> 127.0.0.1:8080 (WebSocket dahil)"
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
apt-get update && apt-get install -y caddy
cat > /etc/caddy/Caddyfile <<C
${DOMAIN} {
    encode zstd gzip
    reverse_proxy 127.0.0.1:8080
}
C
systemctl reload caddy || systemctl restart caddy

echo "== 8) Guvenlik duvari (Steam Link giden UDP'si serbest kalir)"
ufw allow 22/tcp; ufw allow 80/tcp; ufw allow 443/tcp; ufw --force enable

echo "Bitti. Tarayici: https://${DOMAIN}  kullanici: ${GUSER}"
echo "Simdi README.md -> 'Eslestirme' adimini yapin."
