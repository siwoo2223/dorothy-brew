import { router, useRootNavigationState } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { wasExternalLaunch } from '../lib/appReturn';
import { showStandbyShortcut } from '../lib/notifications';
import { useStore } from '../lib/store';
import { voiceInputAvailable } from '../lib/voice';

/**
 * "열면 바로 듣기": whenever the app comes to the front — icon, Samsung side-button shortcut,
 * "하이 빅스비, 도로시 열어줘", or the Android assistant gesture — jump to chat and start listening.
 */
export function VoiceLauncher() {
  const { state, loaded } = useStore();
  const navReady = !!useRootNavigationState()?.key;
  const mode = state.voiceOnOpen;
  const launchedOnce = useRef(false);
  const backgroundAt = useRef(0);

  // Re-assert the persistent lock-screen standby shortcut on every app start, so it survives
  // reboots and updates (the fixed id replaces, never stacks).
  useEffect(() => {
    if (loaded && state.standbyShortcut) showStandbyShortcut();
  }, [loaded, state.standbyShortcut]);

  useEffect(() => {
    if (!loaded || !navReady || mode === 'off' || !voiceInputAvailable() || !state.apiKey) return;
    const go = () => router.navigate({ pathname: '/chat', params: { voice: mode === 'standby' ? 'standby' : '1' } });
    if (!launchedOnce.current) {
      launchedOnce.current = true;
      go();
    }
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background') backgroundAt.current = Date.now();
      // A permission popup or the recognizer briefly backgrounds the app; only react to a real reopen.
      // 도로시가 연 사진·파일 고르기, 공유 창, 전화·문자 앱에서 돌아온 것도 다시 연 게 아니다(appReturn.ts).
      if (next === 'active' && backgroundAt.current && !wasExternalLaunch(backgroundAt.current) && Date.now() - backgroundAt.current > 3000) go();
      if (next === 'active') backgroundAt.current = 0;
    });
    return () => sub.remove();
  }, [loaded, navReady, mode, state.apiKey]);

  return null;
}
