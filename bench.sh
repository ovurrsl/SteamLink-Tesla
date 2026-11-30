#!/usr/bin/env bash
# Kurulumdan ONCE sunucunun yetip yetmedigini olcer (TASLAK).
set -e
echo "CPU: $(nproc) vCPU"; lscpu | grep -E 'Model name|MHz' || true
echo "== 1080p60 H.264 yazilim COZME hizi (Steam Link'in isi)"
ffmpeg -hide_banner -loglevel error -f lavfi -i testsrc2=size=1920x1080:rate=60 -t 10 -c:v libx264 -preset veryfast -b:v 20M /tmp/in1080.mp4
ffmpeg -hide_banner -benchmark -i /tmp/in1080.mp4 -f null - 2>&1 | grep -E 'bench|speed' | tail -2
echo "== 1080p60 x264 ultrafast zerolatency KODLAMA hizi (Selkies'in isi). speed >= 1.5x olmali"
ffmpeg -hide_banner -f lavfi -i testsrc2=size=1920x1080:rate=60 -t 15 -c:v libx264 -preset ultrafast -tune zerolatency -b:v 10M -f null - 2>&1 | grep -E 'speed' | tail -1
echo "== 720p60 ayni test"
ffmpeg -hide_banner -f lavfi -i testsrc2=size=1280x720:rate=60 -t 15 -c:v libx264 -preset ultrafast -tune zerolatency -b:v 6M -f null - 2>&1 | grep -E 'speed' | tail -1
echo "== uinput var mi?"; ls -l /dev/uinput 2>/dev/null || echo "YOK -> modprobe uinput / generic kernel"
