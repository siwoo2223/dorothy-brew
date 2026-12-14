import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Share, StyleSheet, Text, View } from 'react-native';

import { Input } from './ui';
import { otpBlocked } from '../lib/assistant';
import { companyConfigured } from '../lib/company';
import { companyReceivables } from '../lib/homeSummary';
import { getNeverShare } from '../lib/neverShare';
import { useTheme } from '../lib/theme';
import { getWpInfo, naverPaste, publicWarnings, publishWpPost, unackedPublic, warningKey, wpDestination, type WpInfo, type WpMode, type WpPostAction, type WpResult } from '../lib/wordpress';

type Busy = '' | WpMode | 'naver';
/** 워드프레스에 남은 글: draft = 초안이 올라가 있음, maybe = 올라갔는지 확인 못 함. */
export type WpLeft = 'draft' | 'maybe';

const NAMES_TIMEOUT_MS = 8000;

/** 회사 거래처 이름을 지금 받아 온다. 회사 연결이 없으면 [](볼 목록이 없음), 못 받으면 null(검사 못 함 → 카드에 빨간 경고). */
async function loadCompanyNames(): Promise<string[] | null> {
  if (!companyConfigured()) return [];
  const r = await Promise.race([companyReceivables(), new Promise<null>((res) => setTimeout(() => res(null), NAMES_TIMEOUT_MS))]).catch(() => null);
  return r && r.kind === 'ok' ? r.data.customers.flatMap((c) => [c.name, c.nameEn]).filter((n): n is string => !!n) : null;
}

/** 📋 클립보드에 복사. 클립보드 모듈이 없는 옛 빌드면 false → 공유창으로 대신한다. */
async function copy(text: string): Promise<boolean> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Clipboard = require('expo-clipboard') as typeof import('expo-clipboard');
    await Clipboard.setStringAsync(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * 블로그 글 확인 카드(대화 안): 제목·본문·올라갈 곳을 보여 주고, 사장님이 버튼을 눌러야만 움직인다.
 * [게시] = 워드프레스에 초안으로 만든 뒤 공개, [초안으로만 올리기] = 비공개 초안, [네이버 블로그에 붙여넣기] = 글을 복사하고
 * 네이버 글쓰기 화면만 연다(붙여넣기·발행은 사장님이). 빨간 경고가 있으면 한 번 더 눌러야 한다. 예약 게시는 없다.
 */
export function WpPostCard({
  action,
  onCancel,
  onDone,
  onNaver,
}: {
  action: WpPostAction;
  /** left = 워드프레스에 글이 남아 있을 때(그때는 '올리지 않음'이라고 적으면 안 된다). */
  onCancel: (a: WpPostAction, left?: WpLeft) => void;
  /** 워드프레스에 올리기가 끝났을 때(성공·실패 모두 — 대화에 한 줄 남기기). */
  onDone?: (a: WpPostAction, mode: WpMode, r: WpResult) => void;
  /** 글을 복사하고 네이버 글쓰기 화면을 열었을 때. */
  onNaver?: (a: WpPostAction, copied: boolean) => void;
}) {
  const t = useTheme();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(action.title);
  const [text, setText] = useState(action.text);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<Busy>('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<Extract<WpResult, { ok: true }> | null>(null);
  const [naverNote, setNaverNote] = useState('');
  const [cancelled, setCancelled] = useState(false);
  const [info, setInfo] = useState<WpInfo | null>(null);
  const [neverShare, setNeverShareList] = useState<string[]>([]);
  // 회사 거래처 이름: undefined = 받는 중, null = 못 받음(이름 검사를 못 했다는 빨간 경고), 배열 = 받은 이름.
  const [customers, setCustomers] = useState<string[] | null | undefined>(undefined);
  // 빨간 경고를 확인한 그때의 경고 내용 + 글. 경고에 걸린 이름·단어가 달라지거나 글을 고치면 다시 처음부터.
  const [armedFor, setArmedFor] = useState('');
  const [left, setLeft] = useState<WpLeft | ''>('');

  /** 올라갈 곳(저장된 연결)·안 보낼 것·거래처 이름을 지금 것으로 다시 읽는다. 화면에 돌아올 때와 버튼을 누를 때마다. */
  const refresh = useCallback(async () => {
    // 하나씩 오는 대로 화면에 반영한다(회사 서버가 느려도 '올라갈 곳'은 바로 보이게).
    const now = getWpInfo().catch(() => null);
    const share = getNeverShare().catch(() => [] as string[]);
    const company = loadCompanyNames().catch(() => null);
    now.then(setInfo);
    share.then(setNeverShareList);
    company.then(setCustomers);
    return [await now, await share, await company] as const;
  }, []);
  // 설정에서 연결을 바꾸거나 새로 연결하고 돌아오면 '올라갈 곳'과 버튼이 지금 연결을 따라간다.
  useFocusEffect(
    useCallback(() => {
      refresh().catch(() => {});
    }, [refresh]),
  );

  const armKey = (red: ReturnType<typeof unackedPublic>, ti: string, tx: string) => `${red.map(warningKey).join(',')}\n${ti}\n${tx}`;
  const names = useMemo(() => [...(action.names ?? []), ...(customers ?? [])], [action.names, customers]);
  const warnings = useMemo(() => publicWarnings(title, text, { neverShare, names, namesUnchecked: customers === null }), [title, text, neverShare, names, customers]);
  const red = unackedPublic(warnings, []);
  const armed = red.length > 0 && armedFor === armKey(red, title, text);
  const current = (): WpPostAction => ({ ...action, title: title.trim(), text: text.trim() });
  const published = result?.mode === 'publish';

  /**
   * 누를 때마다: 연결·이름 목록을 새로 읽고 그걸로 다시 검사한다(카드를 띄울 때 받아 둔 것만 믿지 않는다).
   * 올라갈 곳이 카드에 보이던 것과 달라졌거나, 확인받지 않은 빨간 경고가 있으면 이번 누름은 확인만 시키고 null.
   */
  const check = async (toWordPress: boolean) => {
    const [now, share, company] = await refresh();
    if (toWordPress && (!now?.connected || now.site !== info?.site || now.user !== info?.user)) {
      setArmedFor('');
      setError("워드프레스 연결이 바뀌었어요. 위 '올라갈 곳'을 다시 확인하고 눌러 주세요. (올리지 않음)");
      return null;
    }
    const fresh = unackedPublic(publicWarnings(title, text, { neverShare: share, names: [...(action.names ?? []), ...(company ?? [])], namesUnchecked: company === null }), []);
    if (fresh.length && armedFor !== armKey(fresh, title, text)) {
      setArmedFor(armKey(fresh, title, text));
      return null;
    }
    return { acked: fresh.map(warningKey), shown: now ? { site: now.site, user: now.user } : null, names: async () => company, otp: otpBlocked };
  };

  const publish = async (mode: WpMode) => {
    if (busy || !text.trim() || !title.trim()) return;
    setBusy(mode);
    setError('');
    try {
      const opts = await check(true);
      if (!opts) return;
      const a = current();
      const r = await publishWpPost(a, mode, opts);
      if (r.ok) {
        setResult(r);
        setLeft('');
      } else {
        setError(r.message);
        if (r.gone) {
          setResult(null);
          setLeft('');
        } else if (r.postId) setLeft('draft');
        else if (r.maybeDraft) setLeft((l) => l || 'maybe');
      }
      onDone?.(a, mode, r);
    } catch {
      setError('올리지 못했어요. 잠시 뒤 다시 해 주세요.');
    } finally {
      setBusy('');
    }
  };

  const toNaver = async () => {
    if (busy || !text.trim() || !title.trim()) return;
    setBusy('naver');
    setError('');
    try {
      const opts = await check(false);
      if (!opts) return;
      const a = current();
      const r = await naverPaste(a, opts);
      if (!r.ok) {
        setError(r.message);
        return;
      }
      const copied = await copy(r.text);
      if (copied) {
        await Linking.openURL(r.url).catch(() => {});
        setNaverNote('📋 제목과 본문을 복사했어요. 열린 네이버 글쓰기 화면에 길게 눌러 붙여넣고(첫 줄이 제목이에요), 발행은 직접 눌러 주세요.');
      } else {
        // 클립보드를 못 쓰는 빌드: 공유창으로 글을 넘긴다(네이버 블로그 앱이나 메모를 고르면 돼요).
        await Share.share({ message: r.text }).catch(() => {});
        setNaverNote('📤 복사가 안 돼서 공유창을 열었어요. 네이버 블로그(또는 메모)를 골라 붙여 넣고, 발행은 직접 눌러 주세요.');
      }
      onNaver?.(a, copied);
    } finally {
      setBusy('');
    }
  };

  const cancel = () => {
    setCancelled(true);
    onCancel(action, left || undefined);
  };

  if (cancelled) return null;

  const btn = (label: string, onPress: () => void, kind: 'main' | 'soft' | 'ghost', loading = false) => (
    <Pressable
      onPress={onPress}
      disabled={!!busy || !text.trim() || !title.trim()}
      accessibilityRole="button"
      style={[
        styles.btn,
        kind === 'main' && { backgroundColor: t.accent },
        kind === 'soft' && { backgroundColor: t.accentSoft },
        kind === 'ghost' && { backgroundColor: t.bg, borderColor: t.border, borderWidth: StyleSheet.hairlineWidth },
        (!!busy || !text.trim() || !title.trim()) && { opacity: 0.5 },
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={kind === 'main' ? t.accentText : t.accent} />
      ) : (
        <Text style={[styles.btnText, { color: kind === 'main' ? t.accentText : kind === 'soft' ? t.accent : t.subtext }]}>{label}</Text>
      )}
    </Pressable>
  );

  const connected = !!info?.connected;
  const again = armed && red.length > 0;

  return (
    <View style={[styles.card, { backgroundColor: t.card, borderColor: published ? t.border : t.accent }]}>
      <Text style={[styles.title, { color: t.text }]}>{published ? '✅ 워드프레스에 게시했어요' : '📝 이 글을 블로그에 올릴까요?'}</Text>
      <Text style={[styles.label, { color: t.subtext }]}>올라갈 곳</Text>
      <Text selectable style={[styles.value, { color: t.text }]}>
        {wpDestination(info)}
        {'\n'}네이버 블로그 · 글을 복사해 글쓰기 화면만 열어요(발행은 직접)
      </Text>
      <Text style={[styles.label, { color: t.subtext }]}>제목</Text>
      {editing ? <Input value={title} onChangeText={setTitle} style={styles.input} /> : <Text selectable style={[styles.value, { color: t.text, fontWeight: '700' }]}>{title || '(제목 없음)'}</Text>}
      <Text style={[styles.label, { color: t.subtext }]}>본문 ({text.length.toLocaleString('en-US')}자)</Text>
      {editing ? (
        <Input value={text} onChangeText={setText} multiline style={[styles.input, { minHeight: 140, maxHeight: 320, textAlignVertical: 'top' }]} />
      ) : (
        <>
          <Text selectable numberOfLines={open ? undefined : 12} style={[styles.value, { color: t.text }]}>{text}</Text>
          <Pressable onPress={() => setOpen((v) => !v)} hitSlop={6} accessibilityRole="button">
            <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700' }}>{open ? '접기 ▴' : '전체 보기 ▾'}</Text>
          </Pressable>
        </>
      )}
      {warnings.map((w) => (
        <View key={warningKey(w)} style={[styles.warn, { borderColor: w.level === 'red' ? t.danger : t.border, backgroundColor: t.bg }]}>
          <Text style={{ color: w.level === 'red' ? t.danger : t.text, fontSize: 13, lineHeight: 19, fontWeight: w.level === 'red' ? '700' : '400' }}>
            {w.level === 'red' ? '⚠️ ' : '💡 '}
            {w.text}
          </Text>
        </View>
      ))}
      {again && <Text style={{ color: t.danger, fontSize: 12 }}>누구나 보는 글이에요. 위 경고를 확인하셨으면 같은 버튼을 한 번 더 눌러 주세요. 고치려면 [고치기].</Text>}
      {!!result && (
        <View style={{ gap: 2, marginTop: 4 }}>
          <Text selectable style={{ color: t.text, fontSize: 14, lineHeight: 20, fontWeight: '700' }}>{result.message}</Text>
          <Pressable onPress={() => Linking.openURL(result.link).catch(() => {})} hitSlop={6} accessibilityRole="link">
            <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700' }}>{published ? '→ 올라간 글 열기' : '→ 워드프레스 관리자에서 초안 열기'}</Text>
          </Pressable>
        </View>
      )}
      {!!naverNote && <Text style={{ color: t.text, fontSize: 13, lineHeight: 19, marginTop: 4 }}>{naverNote}</Text>}
      {!!error && <Text selectable style={{ color: t.danger, fontSize: 13, lineHeight: 19, marginTop: 4 }}>{error}</Text>}
      {!published && connected && (
        <View style={styles.row}>
          {btn(again ? '그래도 게시' : result ? '이 초안 게시' : '게시', () => publish('publish'), 'main', busy === 'publish')}
          {!result && btn('초안으로만 올리기', () => publish('draft'), 'soft', busy === 'draft')}
        </View>
      )}
      <View style={styles.row}>{btn('네이버 블로그에 붙여넣기', toNaver, connected && !published ? 'soft' : 'main', busy === 'naver')}</View>
      {!published && (
        <View style={styles.row}>
          {btn(editing ? '다 고쳤어요' : '고치기', () => setEditing((e) => !e), 'ghost')}
          {!result && btn(left ? '닫기' : '취소', cancel, 'ghost')}
        </View>
      )}
      <Text style={{ color: t.subtext, fontSize: 11 }}>
        {published
          ? '고칠 것이 있으면 워드프레스 관리자에서 고쳐 주세요.'
          : connected
            ? '버튼을 눌러야만 올라가요. [게시]는 바로 공개돼요(예약 없음). 사진은 올라가지 않으니 필요하면 워드프레스에서 넣어 주세요.'
            : '워드프레스는 설정 → 📝 워드프레스 연결에서 연결하면 [게시] 버튼이 생겨요. 네이버 블로그는 지금도 붙여넣기로 올릴 수 있어요.'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { alignSelf: 'stretch', borderWidth: 1.5, borderRadius: 16, padding: 14, gap: 4, marginTop: 4 },
  title: { fontSize: 15, fontWeight: '800', marginBottom: 4 },
  label: { fontSize: 11, fontWeight: '700', marginTop: 4 },
  value: { fontSize: 14, lineHeight: 20 },
  input: { fontSize: 14, paddingVertical: 8 },
  row: { flexDirection: 'row', gap: 8, marginTop: 8 },
  btn: { flex: 1, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', minHeight: 40 },
  btnText: { fontSize: 14, fontWeight: '700' },
  warn: { borderWidth: 1, borderRadius: 10, padding: 8, gap: 2, marginTop: 6 },
});
