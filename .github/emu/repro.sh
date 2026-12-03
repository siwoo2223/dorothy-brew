#!/usr/bin/env bash
# Drives the chat screen on the emulator: scrolls, flings, screenshots after every step.
# Usage: repro.sh <apk> <outdir>
set -u
APK=$1; OUT=$2; PKG=com.dorothybrew.app
mkdir -p "$OUT"
N=0
shot() { local f; f=$(printf '%s/%03d_%s.png' "$OUT" "$N" "$1"); adb exec-out screencap -p > "$f"; N=$((N+1)); echo "shot $f"; }
dump() { adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb pull /sdcard/ui.xml "$OUT/$(printf '%03d' "$N")_$1.xml" >/dev/null 2>&1; N=$((N+1)); }
read -r W H < <(adb shell wm size | sed -n 's/.*: \([0-9]*\)x\([0-9]*\).*/\1 \2/p' | tail -1)
echo "screen ${W}x${H}"
X=$((W/2)); TOP=$((H*28/100)); BOT=$((H*72/100))
older_slow() { adb shell input swipe $X $TOP $X $BOT 1200; }   # finger down = older messages (inverted list)
newer_slow() { adb shell input swipe $X $BOT $X $TOP 1200; }
older_fling() { adb shell input swipe $X $TOP $X $BOT 60; }
newer_fling() { adb shell input swipe $X $BOT $X $TOP 60; }
# Taps the '이전 대화 … 더 보기' pill if it is on screen (found via the view tree).
tap_older() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  local b; b=$(adb shell cat /sdcard/ui.xml | tr '>' '\n' | grep '더 보기' | grep -o 'bounds="[^"]*"' | head -1 | grep -o '[0-9]\+' | tr '\n' ' ')
  if [ -n "$b" ]; then set -- $b; adb shell input tap $(( ($1+$3)/2 )) $(( ($2+$4)/2 )); echo "tapped older pill $b"; return 0; fi
  echo "no older pill"; return 1
}

scenario() {
  local tag=$1
  adb shell am force-stop $PKG
  adb shell am start -n $PKG/.MainActivity >/dev/null
  sleep 20
  shot "${tag}_launch"
  dump "${tag}_launch"
  sleep 5; shot "${tag}_launch_plus5s"
  # Slow drags toward older messages, then back.
  for i in 1 2 3; do older_slow; sleep 1; shot "${tag}_older_slow$i"; done
  for i in 1 2 3; do newer_slow; sleep 1; shot "${tag}_newer_slow$i"; done
  # Flings: screenshot immediately (mid-momentum), and after it settled.
  older_fling; shot "${tag}_older_fling_now"; sleep 0.4; shot "${tag}_older_fling_0.4s"; sleep 2; shot "${tag}_older_fling_settled"
  dump "${tag}_after_older_fling"
  newer_fling; shot "${tag}_newer_fling_now"; sleep 2; shot "${tag}_newer_fling_settled"
  # Grow the window to (nearly) all turns, flinging in between.
  for i in 1 2 3 4 5; do
    older_fling; older_fling; sleep 1.5
    tap_older || true; sleep 1.5; shot "${tag}_grow$i"
  done
  # Fling to the very top and back to the bottom several times.
  for i in 1 2 3; do
    older_fling; older_fling; older_fling; sleep 0.3; shot "${tag}_top_fling${i}_now"; sleep 2; shot "${tag}_top_fling${i}_settled"
    dump "${tag}_top_fling${i}"
    newer_fling; newer_fling; newer_fling; sleep 0.3; shot "${tag}_bottom_fling${i}_now"; sleep 2; shot "${tag}_bottom_fling${i}_settled"
    dump "${tag}_bottom_fling${i}"
  done
  # Mid-list slow drags after all those flings.
  for i in 1 2 3 4; do older_slow; sleep 1; shot "${tag}_mid_older$i"; done
  for i in 1 2 3 4; do newer_slow; sleep 1; shot "${tag}_mid_newer$i"; done
  sleep 3; shot "${tag}_end"
}

adb install -r -g "$APK" || exit 1
adb logcat -c || true
adb shell settings put system font_scale 1.0
scenario default
# Record one fling session as video.
adb shell screenrecord --time-limit 25 /sdcard/fling.mp4 &
REC=$!
sleep 1
for i in 1 2 3; do older_fling; sleep 1; older_fling; sleep 1; newer_fling; sleep 1; newer_fling; sleep 1; done
wait $REC; adb pull /sdcard/fling.mp4 "$OUT/fling_default.mp4" || true

# Samsung-like: bigger system font and different density.
adb shell settings put system font_scale 1.3
adb shell wm density 480
scenario font13
adb shell wm density reset
adb shell settings put system font_scale 1.0

adb logcat -d > "$OUT/logcat.txt" 2>&1 || true
exit 0
