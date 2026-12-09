import { useFocusEffect, useNavigation } from 'expo-router';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { PcScreenImage } from '../components/PcScreenImage';
import { PhotoViewer } from '../components/PhotoViewer';
import { Body, Input } from '../components/ui';
import { companyConfigured } from '../lib/company';
import { agoLabel } from '../lib/officePc';
import * as pc from '../lib/pcRemote';
import { useTheme } from '../lib/theme';

const KEYS: { keys: string; label: string }[] = [
  { keys: 'enter', label: 'Enter' },
  { keys: 'tab', label: 'Tab' },
  { keys: 'esc', label: 'Esc' },
  { keys: 'backspace', label: '⌫ 지우기' },
  { keys: 'ctrl+c', label: 'Ctrl+C 복사' },
  { keys: 'ctrl+v', label: 'Ctrl+V 붙여넣기' },
  { keys: 'alt+tab', label: 'Alt+Tab 창 바꾸기' },
  { keys: 'win', label: 'Win 시작' },
];

const STATUS_LABEL: Record<string, string> = {
  queued: '대기', taken: '실행 중', done: '완료', failed: '실패', blocked: '막힘', expired: '시간 지남', stopped: '중지됨',
};

/**
 * PC 원격 조작: 사무실 PC 화면을 보고 사장님이 직접 누르고 입력한다. 여기서 누른 버튼은 그 자체가 [실행]이라 바로 PC로 간다
 * (requested_by 'owner'). 빨간 [중지]는 화면 맨 위에 늘 보인다. 모든 동작은 회사 서버에 기록된다.
 */
export default function PcScreen() {
  const t = useTheme();
  const navigation = useNavigation();
  const [state, setState] = useState<pc.PcState | null>(null);
  const [shot, setShot] = useState<pc.PcShot | null>(null);
  const [mark, setMark] = useState<{ x: number; y: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [statusBad, setStatusBad] = useState(false);
  const [err, setErr] = useState('');
  const [text, setText] = useState('');
  const [target, setTarget] = useState('');
  const [viewer, setViewer] = useState(false);
  const [stopping, setStopping] = useState(false);
  const alive = useRef(true);

  useLayoutEffect(() => {
    navigation.setOptions({ title: 'PC 원격 조작' });
  }, [navigation]);

  const loadState = useCallback(async () => {
    try {
      const s = await pc.pcState();
      if (alive.current) setState(s);
      return s;
    } catch (e) {
      if (alive.current) setErr(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, []);

  /** 사장님이 누른 동작 하나: 바로 보내고, 끝날 때까지 상태를 보여 준 뒤 새 화면을 띄운다. */
  const run = useCallback(
    async (kind: pc.PcKind, args: Record<string, unknown> = {}): Promise<boolean> => {
      if (busy) return false;
      setBusy(true);
      setErr('');
      setStatusBad(false);
      setStatus(`${pc.describeCmd(kind, args)} — PC에 보내는 중…`);
      try {
        const id = await pc.pcSend(kind, args, { requestedBy: 'owner' });
        const r = await pc.pcWait(id, { onStatus: (x) => alive.current && setStatus(`${pc.describeCmd(kind, args)} — ${pc.statusText(x)}`) });
        if (!alive.current) return r.status === 'done';
        setStatus(`${pc.describeCmd(kind, args)} — ${pc.statusText(r)}`);
        setStatusBad(r.status !== 'done');
        const got = await pc.pcDownloadShot(r).catch((e) => {
          if (alive.current) setErr(`새 화면을 못 받았어요: ${e instanceof Error ? e.message : String(e)}`);
          return null;
        });
        if (got && alive.current) {
          setShot({ id: got.id, uri: got.uri, w: got.w, h: got.h, windowTitle: got.windowTitle });
          setMark(null);
        }
        return r.status === 'done';
      } catch (e) {
        if (alive.current) {
          setStatus('');
          setErr(e instanceof Error ? e.message : String(e));
        }
        return false;
      } finally {
        if (alive.current) setBusy(false);
        loadState();
      }
    },
    [busy, loadState],
  );

  useFocusEffect(
    useCallback(() => {
      alive.current = true;
      if (!companyConfigured()) {
        setErr('회사 서버가 연결돼 있지 않아요. 설정 → 회사 현황 연결에서 주소와 토큰을 넣어 주세요.');
        return () => {
          alive.current = false;
        };
      }
      // 들어오면 상태를 읽고, 켜져 있는데 아직 화면이 없으면 한 장 찍어 온다.
      loadState().then((s) => {
        if (s?.enabled && !s.stopped && !shot) run('screen');
      });
      return () => {
        alive.current = false;
      };
      // 화면에 들어올 때 한 번만.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  );

  const stop = async () => {
    setStopping(true);
    try {
      await pc.pcStop('owner');
      setStatus('⏹ 모두 중지했어요. 다시 쓰려면 위 스위치를 켜 주세요.');
      setStatusBad(true);
      setErr('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setStopping(false);
      loadState();
    }
  };

  const toggle = async (on: boolean) => {
    setErr('');
    try {
      await pc.pcEnable(on);
      const s = await loadState();
      if (on && s?.enabled) run('screen');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const on = !!state?.enabled && !state.stopped;
  const center = shot ? { x: Math.round(shot.w / 2), y: Math.round(shot.h / 2) } : null;
  const at = mark ?? center;

  const off = busy || !on;

  const seen = state?.agent.lastSeenSec;
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      {/* 빨간 [중지]는 스크롤과 상관없이 늘 맨 위에 보인다. */}
      <View style={[styles.stopBar, { borderBottomColor: t.border, backgroundColor: t.bg }]}>
        <Pressable
          onPress={stop}
          disabled={stopping}
          accessibilityRole="button"
          accessibilityLabel="중지. PC 원격 조작을 바로 모두 멈춰요"
          style={[styles.stop, { backgroundColor: t.danger, opacity: stopping ? 0.6 : 1 }]}
        >
          <Text style={styles.stopText}>{stopping ? '중지하는 중…' : '⏹ 중지'}</Text>
        </Pressable>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Switch value={on} onValueChange={toggle} disabled={!state} />
            <Text style={{ color: t.text, fontWeight: '700' }}>{on ? '켜짐' : state?.stopped ? '중지됨' : '꺼짐'}</Text>
          </View>
          <Text style={{ color: t.subtext, fontSize: 11 }} numberOfLines={1}>
            {seen == null ? 'PC 도우미: 확인 안 됨' : `PC 도우미: ${agoLabel(seen) || '방금'} 확인`}
            {state?.agent.info ? ` · ${state.agent.info}` : ''}
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Body muted>
          사무실 PC 화면을 보고 직접 누르거나 입력해요. 여기서 버튼을 누르면 바로 PC에서 실행돼요. 은행·비밀번호·인증번호 화면은 PC가 막아요. 모든 동작은 기록돼요.
        </Body>
        {!!err && <Text style={{ color: t.danger, fontSize: 14 }}>{err}</Text>}
        {!!status && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {busy && <ActivityIndicator size="small" color={t.accent} />}
            <Text style={{ color: statusBad ? t.danger : t.text, fontSize: 14, fontWeight: '700', flex: 1 }}>{status}</Text>
          </View>
        )}

        {shot ? (
          <>
            <PcScreenImage uri={shot.uri} w={shot.w} h={shot.h} marks={mark ? [mark] : []} onTap={on && !busy ? setMark : undefined} />
            <Text style={{ color: t.subtext, fontSize: 12 }} numberOfLines={2}>
              {shot.windowTitle ? `창: ${shot.windowTitle} · ` : ''}
              {mark ? `고른 자리 (${mark.x}, ${mark.y})` : '화면을 눌러 누를 자리를 고르세요'}
            </Text>
          </>
        ) : (
          <View style={[styles.empty, { borderColor: t.border }]}>
            <Text style={{ color: t.subtext }}>{on ? '[새로고침]을 누르면 PC 화면을 가져와요.' : '위 스위치를 켜면 PC 화면을 볼 수 있어요.'}</Text>
          </View>
        )}

        <View style={styles.row}>
          <PcBtn label="🔄 새로고침" main disabled={off} onPress={() => run('screen')} />
          {shot ? (
            <Pressable onPress={() => setViewer(true)} style={[styles.btn, { backgroundColor: t.card, borderColor: t.border, borderWidth: StyleSheet.hairlineWidth }]}>
              <Text style={{ color: t.text, fontSize: 14, fontWeight: '700' }}>🔍 크게 보기</Text>
            </Pressable>
          ) : null}
        </View>

        {mark && (
          <View style={styles.row}>
            <PcBtn label="클릭" main disabled={off} onPress={() => run('click', { x: mark.x, y: mark.y, button: 'left', double: false })} />
            <PcBtn label="더블클릭" disabled={off} onPress={() => run('click', { x: mark.x, y: mark.y, button: 'left', double: true })} />
            <PcBtn label="오른쪽 클릭" disabled={off} onPress={() => run('click', { x: mark.x, y: mark.y, button: 'right', double: false })} />
          </View>
        )}

        <View style={styles.row}>
          <PcBtn label="⬆ 위로 굴리기" disabled={off || !at} onPress={() => at && run('scroll', { x: at.x, y: at.y, dy: 3 })} />
          <PcBtn label="⬇ 아래로 굴리기" disabled={off || !at} onPress={() => at && run('scroll', { x: at.x, y: at.y, dy: -3 })} />
        </View>

        <Text style={[styles.label, { color: t.subtext }]}>글 입력 (지금 깜빡이는 칸에 들어가요)</Text>
        <Input value={text} onChangeText={setText} placeholder="입력할 글" multiline maxLength={pc.TYPE_MAX} />
        <View style={styles.row}>
          <PcBtn
            label="입력"
            main
            disabled={off || !text}
            onPress={() => {
              const v = text;
              run('type', { text: v }).then((sent) => sent && alive.current && setText(''));
            }}
          />
        </View>

        <Text style={[styles.label, { color: t.subtext }]}>키 누르기</Text>
        <View style={styles.wrap}>{KEYS.map((k) => (
            <PcBtn key={k.keys} label={k.label} disabled={off} onPress={() => run('key', { keys: k.keys })} />
          ))}</View>

        <Text style={[styles.label, { color: t.subtext }]}>프로그램·주소 열기</Text>
        <Input value={target} onChangeText={setTarget} placeholder="예: notepad, https://example.com" autoCapitalize="none" autoCorrect={false} />
        <View style={styles.row}><PcBtn label="프로그램 열기" disabled={off || !target.trim()} onPress={() => run('open', { target })} /></View>

        <Text style={[styles.label, { color: t.subtext }]}>최근 동작</Text>
        {state?.recent.length ? (
          <View style={[styles.listCard, { backgroundColor: t.card, borderColor: t.border }]}>
            {state.recent.map((r, n) => (
              <View key={`${r.id}-${n}`} style={[styles.item, n > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }]}>
                <Text style={{ color: r.status === 'blocked' || r.status === 'failed' ? t.danger : t.subtext, fontSize: 11 }}>
                  {r.createdAt.slice(5, 16)} · {r.requestedBy === 'dorothy' ? '도로시 제안' : '사장님'} · {STATUS_LABEL[r.status] ?? r.status}
                </Text>
                <Text style={{ color: t.text, fontSize: 14 }} numberOfLines={2}>
                  {r.args || r.kind}
                  {r.note ? ` — ${r.note}` : ''}
                </Text>
              </View>
            ))}
          </View>
        ) : (
          <Body muted>아직 없어요.</Body>
        )}
      </ScrollView>
      {viewer && shot ? <PhotoViewer key={shot.uri} urls={[shot.uri]} index={0} onClose={() => setViewer(false)} /> : null}
    </View>
  );
}

/** PC 화면의 버튼 하나(누르면 그 자체가 [실행]). */
function PcBtn({ label, onPress, disabled, main }: { label: string; onPress: () => void; disabled?: boolean; main?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={[
        styles.btn,
        main ? { backgroundColor: t.accent } : { backgroundColor: t.card, borderColor: t.border, borderWidth: StyleSheet.hairlineWidth },
        disabled && { opacity: 0.45 },
      ]}
    >
      <Text style={{ color: main ? t.accentText : t.text, fontSize: 14, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stopBar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  stop: { borderRadius: 14, paddingVertical: 14, paddingHorizontal: 22, alignItems: 'center', justifyContent: 'center' },
  stopText: { color: '#FFFFFF', fontSize: 18, fontWeight: '900' },
  container: { padding: 16, gap: 10, paddingBottom: 64 },
  row: { flexDirection: 'row', gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  btn: { flexGrow: 1, borderRadius: 12, paddingVertical: 11, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  label: { fontSize: 12, fontWeight: '700', marginTop: 6 },
  empty: { borderWidth: 1, borderStyle: 'dashed', borderRadius: 10, padding: 24, alignItems: 'center' },
  listCard: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, paddingHorizontal: 12 },
  item: { paddingVertical: 8, gap: 2 },
});
