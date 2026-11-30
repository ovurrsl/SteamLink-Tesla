#!/usr/bin/env bash
# Calisirken teshis (gamer kullanicisi olarak calistirin)
export DISPLAY=:20 XDG_RUNTIME_DIR=/run/user/$(id -u)
echo "== Servisler"; systemctl --user --no-pager status xvfb openbox pulse-selkies selkies steamlink | grep -E '●|Active'
echo "== GL (llvmpipe beklenir)"; glxinfo -B 2>/dev/null | grep -E 'renderer|version' | head -3
echo "== Ses sink"; pactl list short sinks
echo "== Gamepad (Chrome'da kol bagliyken 'Microsoft X-Box' benzeri cihaz gorunmeli)"; grep -A4 -i 'x-box\|xbox\|selkies' /proc/bus/input/devices | head -20
echo "== CPU"; top -bn1 | head -15
echo "== Steam Link loglari"; ls ~/.var/app/com.valvesoftware.SteamLink/ -R 2>/dev/null | grep -i log | head
