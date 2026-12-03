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

# Taps the first view whose text or content-desc contains $1 (view tree). Returns 1 if not found.
tap_ui() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  local b; b=$(adb shell cat /sdcard/ui.xml | tr '>' '\n' | grep -E "(text|content-desc)=\"[^\"]*$1" | grep -o 'bounds="[^"]*"' | head -1 | grep -o '[0-9]\+' | tr '\n' ' ')
  if [ -n "$b" ]; then set -- $b; adb shell input tap $(( ($1+$3)/2 )) $(( ($2+$4)/2 )); return 0; fi
  return 1
}
# A system ANR dialog (e.g. 'Pixel Launcher isn't responding') covered every shot once: dismiss it.
clear_anr() { if adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb shell cat /sdcard/ui.xml | grep -q "responding"; then tap_ui 'Wait' && echo "dismissed ANR dialog"; fi; }

# Sends messages (the fake API key makes each reply an error turn) and screenshots right after.
sends() {
  local tag=$1
  for i in 1 2 3; do
    clear_anr
    tap_ui '짧게 누르면 글쓰기' || tap_ui '길게 눌러 말하기' || echo "no input"
    sleep 1.5
    adb shell input text "hello$i"
    sleep 0.5; shot "${tag}_send${i}_typed"
    tap_ui '전송' || echo "no send button"
    shot "${tag}_send${i}_now"; sleep 1; shot "${tag}_send${i}_1s"; sleep 4; shot "${tag}_send${i}_5s"
    dump "${tag}_send${i}"
    adb shell input keyevent BACK; sleep 1; shot "${tag}_send${i}_kbdown"
  done
  # Background and resume (Home, then back to the app), and screen off/on.
  adb shell input keyevent HOME; sleep 3
  adb shell am start -n $PKG/.MainActivity >/dev/null; sleep 0.5; shot "${tag}_resume_now"; sleep 3; shot "${tag}_resume_3s"
  adb shell input keyevent SLEEP; sleep 3; adb shell input keyevent WAKEUP; sleep 1; adb shell wm dismiss-keyguard; sleep 2; shot "${tag}_wake"
  older_fling; sleep 2; shot "${tag}_after_send_older_fling"; newer_fling; sleep 2; shot "${tag}_after_send_newer_fling"
}

scenario() {
  local tag=$1
  adb shell am force-stop $PKG
  adb shell am start -n $PKG/.MainActivity >/dev/null
  sleep 20
  clear_anr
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
  for i in $(seq 1 "$GROW"); do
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
  sends "$tag"
}

adb install -r -g "$APK" || exit 1
MODE=${EMU_MODE:-}
GROW=${EMU_GROW:-5}
case "$MODE" in
  skiavk) adb shell setprop debug.hwui.renderer skiavk; echo "hwui renderer: $(adb shell getprop debug.hwui.renderer)";;
  stress) adb shell cmd uimode night yes; adb shell settings put secure font_weight_adjustment 300;;
esac
adb logcat -c || true
adb shell settings put global hide_error_dialogs 1 || true
sleep 30  # let the launcher settle after boot (its ANR dialog covered a whole run)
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
