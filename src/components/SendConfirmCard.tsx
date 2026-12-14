import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Share, StyleSheet, Text, View } from 'react-native';

import { OriginalQuote } from './OriginalQuote';
import { Input } from './ui';
import { otpBlocked, type PendingAction } from '../lib/assistant';
import { callScript, countryOfE164 } from '../lib/aiCall';
import { redactForPublic } from '../lib/devRequestLogic';
import { shareToKakao } from '../lib/inbox';
import { OTP_REFUSAL } from '../lib/otp';
import { planKakaoSend, SEND_UNSURE, shareViaFor } from '../lib/sendRoute';
import { clearUnsure } from '../lib/sendRouteDeps';
import { OFFICE_APP } from '../lib/officeInbox';
import { companyConfigured } from '../lib/company';
import { companyReceivables } from '../lib/homeSummary';
import { mailRouteLine } from '../lib/mailCard';
import { getNeverShare } from '../lib/neverShare';
import { checkOutgoing, extractMoney, moneyLine, unackedRed, type CustomerName } from '../lib/sendCheck';
import { noteTarget } from '../lib/brainText';
import { useTheme } from '../lib/theme';

/** 확인 카드를 취소했을 때 남기는 짧은 이름(예: '메일 · a@b.com', '카톡 · 거래처A', '개발 요청 · 제목'). */
export function pendingLabel(a: PendingAction): string {
  if (a.kind === 'gmail') return `메일 · ${a.to}`;
  if (a.kind === 'devRequest') return `개발 요청 · ${a.title}`;
  if (a.kind === 'quoteRates') return '견적 단가 변경 — 저장 안 함';
  if (a.kind === 'brainLesson') return `Leo-Brain 교훈 · ${a.lesson.title} — 저장 안 함`;
  if (a.kind === 'brainNote') return `Leo-Brain 위키 · ${noteTarget(a.note).split('\n')[0]} — 저장 안 함`;
  if (a.kind === 'call') return `전화 · ${a.label}`;
  if (a.kind === 'aiCall') return `대신 전화 · ${a.to} — 걸지 않음`;
  if (a.kind === 'kakaoPc') return `사무실 PC 카톡 · ${a.room}`;
  if (a.kind === 'pcAction') return `PC 조작 · ${a.text} — 실행 안 함`;
  if (a.kind === 'wpPost') return `블로그 글 · ${a.title} — 올리지 않음`;
  if (a.kind === 'phoneAction') return `휴대폰 조작 · ${a.text} — 실행 안 함`;
  if (a.kind === 'todoDispatch') return `할 일 나눠 주기 · ${a.plan.rows.length}개 — 팀 안 움직임`;
  if (a.kind === 'companyWrite') return `회사 자료 ${a.mode === 'undo' ? '되돌리기' : '변경'} · ${a.text} — ${a.mode === 'undo' ? '되돌리지 않음' : '적용 안 함'}`;
  return `카톡 · ${a.room}`;
}

/**
 * 보내기 확인 카드: 도로시가 메일·카톡 답장·개발 요청을 준비하면 받는 곳과 내용을 보여 주고, 사장님이
 * [보내기](개발 요청은 [요청 보내기])를 눌러야만 실제로 보낸다. [고치기]로 내용을 바로 고칠 수 있고, [취소]면 아무것도 안 보낸다.
 */
export function SendConfirmCard({
  action,
  onSend,
  onCancel,
  shareVia: shareViaProp,
  onShared,
  onUnsureSent,
  quote,
  note,
}: {
  action: PendingAction;
  /** Sends the (possibly edited) action. Throws with a Korean message when it could not be sent. */
  onSend: (a: PendingAction) => Promise<void>;
  onCancel: (a: PendingAction) => void;
  /** 바로 답장이 안 될 때 '공유로 보내기'가 여는 곳: kakao = 카톡 공유 화면(방은 사장님이 고름), system = 휴대폰 공유창. 안 주면 카드 종류로 정한다(카톡 글 = 카톡 공유 화면). */
  shareVia?: 'kakao' | 'system';
  /** 공유 화면을 연 뒤(보내기는 거기서 사장님이 누름). */
  onShared?: (a: PendingAction) => void;
  /** 나갔는지 몰라 멈춘 카드에서 사장님이 [나갔어요]를 눌렀을 때(보낸 것으로 적고 카드를 닫는다). 안 주면 그 줄은 안 보인다. */
  onUnsureSent?: (a: PendingAction) => void;
  /** #229: 초안에 저장해 둔 상대 원문(없으면 이 폰 기록·메일에서 찾아 본다). */
  quote?: string;
  /** 카드 위에 붙일 한 줄(예: 단계적 위임 — 맡긴 일이라 몇 시 이후 도로시가 보냄). */
  note?: string | null;
}) {
  const t = useTheme();
  const shareVia = shareViaProp ?? (action.kind === 'kakao' ? shareViaFor(action.app) : action.kind === 'kakaoPc' ? 'kakao' : 'system');
  // 보낼 길의 순서는 누를 때 쓰는 것과 같은 함수로 정한다(카드에 적힌 길 = 실제로 가는 길).
  const plan = action.kind === 'kakao' || action.kind === 'kakaoPc' ? planKakaoSend({ kind: action.kind, app: action.kind === 'kakao' ? action.app : undefined }) : [];
  /** 멈추기 전에 마지막으로 [보내기]를 누른 글([나갔어요]는 이 글을 보낸 것으로 적는다). */
  const tried = useRef<PendingAction | null>(null);
  const isMail = action.kind === 'gmail';
  const isDev = action.kind === 'devRequest';
  // 견적 단가 변경: 밖으로 보내지 않고 이 폰 설정에만 저장(고치기 없음 — 다르면 다시 말하거나 설정에서).
  // Leo-Brain 교훈: 밖으로 보내지 않고 사장님 위키에 저장(고치기는 됨). 아래 '저장'·'저장할 곳' 문구는 단가와 같이 쓴다.
  const isBrain = action.kind === 'brainLesson' || action.kind === 'brainNote';
  const isRates = action.kind === 'quoteRates';
  const isSave = isRates || isBrain;
  // 전화 전 브리핑: 보내는 게 아니라 [전화 걸기]로 전화 앱만 연다(고치기 없음).
  const isBrief = action.kind === 'call';
  // (wave4 PB) 대신 전화(보류): 공유로 넘기지 않는다. 내용(통화 목적)은 고칠 수 있다.
  const isAiCall = action.kind === 'aiCall';
  const isCall = isBrief || isAiCall;
  // 사람에게 나가는 글(메일·카톡·사무실 PC 카톡)만 금액·내부 정보 검사를 한다.
  const isOutgoing = action.kind === 'gmail' || action.kind === 'kakao' || action.kind === 'kakaoPc';
  const hasSubject = isMail || isDev;
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(action.kind === 'gmail' ? action.subject : action.kind === 'devRequest' ? action.title : '');
  const [text, setText] = useState(action.kind === 'gmail' ? action.body : action.text);
  const [sending, setSending] = useState(false);
  // 메일 카드는 저장돼 있어, 지난번에 못 보낸 이유가 있으면 다시 열어도 보여 준다(#230).
  const [error, setError] = useState(action.kind === 'gmail' ? (action.mail?.fail ?? '') : '');
  const [showAppendix, setShowAppendix] = useState(false);
  const [neverShare, setNeverShareList] = useState<string[]>([]);
  const [customers, setCustomers] = useState<CustomerName[]>([]);
  // 빨간 경고가 있으면 첫 [보내기]는 경고를 확인시키고, 두 번째([그래도 보내기])에 보낸다.
  // armedFor = 사장님이 경고를 본 그때의 빨간 경고 코드들. 고친 뒤 경고가 바뀌면 다시 처음부터(새 경고는 한 번 더 확인).
  const [armedFor, setArmedFor] = useState('');
  useEffect(() => {
    if (!isOutgoing) return;
    let alive = true;
    getNeverShare().then((l) => alive && setNeverShareList(l)).catch(() => {});
    // 다른 거래처 이름: 회사 서버 미수 목록의 거래처(10분 안에 받은 게 있으면 그걸 씀). 못 받으면 이 검사만 빠진다.
    if (companyConfigured()) {
      companyReceivables()
        .then((r) => alive && r.kind === 'ok' && setCustomers(r.data.customers.map((c) => ({ name: c.name, nameEn: c.nameEn }))))
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [isOutgoing]);
  const recipient = action.kind === 'gmail' ? action.to : action.kind === 'kakao' || action.kind === 'kakaoPc' ? action.room : '';
  const checkText = isOutgoing ? (action.kind === 'gmail' ? `${subject}\n${text}` : text) : '';
  const warnings = useMemo(() => (isOutgoing ? checkOutgoing(checkText, { recipient, neverShare, customers }) : []), [isOutgoing, checkText, recipient, neverShare, customers]);
  const money = useMemo(() => (isOutgoing ? moneyLine(extractMoney(checkText)) : ''), [isOutgoing, checkText]);
  const red = unackedRed(warnings, []);
  const redKey = red.map((w) => w.code).join(',');
  const armed = !!redKey && armedFor === redKey;

  // 개발 요청은 공개 저장소에 올라가니, [고치기]로 고친 글도 다 고치면 바로 다시 가려서 보여 준다(보내기 직전에도 한 번 더).
  const names = action.kind === 'devRequest' ? (action.redactNames ?? []) : [];
  const toggleEdit = () => {
    if (editing && isDev) {
      setSubject((v) => redactForPublic(v, names));
      setText((v) => redactForPublic(v, names));
    }
    setEditing((e) => !e);
  };
  // 인증번호로 막힌 건 공유로도 보내지 않는다(우회 길을 숨김).
  const otpRefused = error === OTP_REFUSAL;
  // 나갔는지 몰라 멈춘 것(sendRoute)도 공유 줄을 숨긴다 — 확인 전에 공유로 또 보내면 두 번 나갈 수 있다.
  const unsureStop = error.startsWith(SEND_UNSURE);

  const current = (): PendingAction =>
    action.kind === 'gmail'
      ? { ...action, subject: subject.trim(), body: text }
      : action.kind === 'devRequest'
        ? { ...action, title: redactForPublic(subject.trim() || action.title, names), text: redactForPublic(text.trim(), names) }
        : { ...action, text: text.trim() };

  const send = async () => {
    if (!text.trim() || sending) return;
    if (red.length && !armed) {
      setArmedFor(redKey);
      return;
    }
    setSending(true);
    setError('');
    try {
      const a = current();
      if (!unsureStop) tried.current = a;
      await onSend(a.kind === 'gmail' || a.kind === 'kakao' || a.kind === 'kakaoPc' ? { ...a, acked: red.map((w) => w.code) } : a);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  /** 멈춘 카드 끝내기(사장님 확인): went = 나갔음 → 보낸 것으로 닫기 / 안 나갔음 → 멈춤을 풀어 다음 [보내기]가 처음부터 길을 찾게. */
  const settleUnsure = async (went: boolean) => {
    if (sending) return;
    try {
      await clearUnsure(action.id);
    } catch {
      setError(`${SEND_UNSURE} 멈춤 표시를 지우지 못했어요. 잠시 뒤 다시 눌러 주세요.`);
      return;
    }
    if (went) onUnsureSent?.(tried.current ?? current());
    else setError('안 나간 것으로 적었어요. [보내기]를 다시 누르면 처음부터 보낼 길을 찾아요.');
  };

  const title = isMail
    ? '✉️ 이 메일을 보낼까요?'
    : isDev
      ? '🛠️ 이 개발 요청을 보낼까요?'
      : isRates
        ? '💲 견적 단가를 이렇게 바꿀까요?'
        : isBrain
          ? action.kind === 'brainNote' ? (action.note.op === 'skill' ? '🧩 Leo-Brain 스킬로 저장할까요?' : '🧠 Leo-Brain 위키에 넣을까요?') : '🧠 Leo-Brain에 교훈으로 남길까요?'
        : action.kind === 'call'
          ? `📞 전화 전에 — ${action.who || action.label}`
          : isAiCall
            ? '📞 (시범) AI가 대신 전화를 걸까요?'
            : action.kind === 'kakaoPc'
              ? '🖥️ 사무실 PC 카톡으로 보낼까요?'
              : '💬 이 답장을 보낼까요?';
  const to =
    action.kind === 'gmail' ? action.to
      : action.kind === 'devRequest' ? 'AI 개발자 (GitHub · dorothy-brew)'
        : action.kind === 'quoteRates' ? '이 폰 · 설정 → 즉석 견적 단가'
          : action.kind === 'brainLesson' ? `Leo-Brain · wiki/교훈/ 새 노트 + _규칙모음(${action.lesson.section})`
          : action.kind === 'brainNote' ? `Leo-Brain · ${noteTarget(action.note)}`
          : action.kind === 'call' ? action.label
            : action.kind === 'aiCall' ? `${action.to}\n${callScript({ goal: action.text, may_say: action.may_say, must_not: action.must_not, country: action.country ?? countryOfE164(action.to) })}`
              : action.kind === 'kakaoPc' ? `${action.room}\n🖥️ 사무실 PC 카카오톡(그 PC에 로그인된 계정)으로 보냄 · ${action.agentNote}`
                : action.kind === 'kakao' ? (action.app === OFFICE_APP ? `${action.room}\n🖥️ 사무실 PC 카카오톡(그 PC에 로그인된 계정)으로 먼저 보내요` : action.room) : '';
  // 실패하면 공유창으로라도 보낼 수 있게(메일은 앱 안에서 다시 시도).
  const shareText = isDev ? `${subject.trim()}\n\n${text.trim()}` : text;

  return (
    <View style={[styles.card, { backgroundColor: t.card, borderColor: t.accent }]}>
      <Text style={[styles.title, { color: t.text }]}>{title}</Text>
      {note ? <Text style={{ color: t.accent, fontSize: 13, lineHeight: 19, fontWeight: '700', marginTop: 4 }}>{note}</Text> : null}
      <Text style={[styles.label, { color: t.subtext }]}>{isDev ? '받는 곳' : isSave ? '저장할 곳' : isCall ? '전화할 곳' : '받는 사람'}</Text>
      <Text selectable style={[styles.value, { color: t.text }]}>{to}</Text>
      {action.kind === 'gmail' && (
        <>
          {/* #230: 새 메일인지 기존 메일에 답장인지, 어느 구글 계정으로 나가는지. */}
          <Text selectable style={{ color: t.text, fontSize: 13, lineHeight: 19, fontWeight: '700', marginTop: 2 }}>{mailRouteLine(action)}</Text>
          {action.mail?.warn ? <Text style={{ color: t.danger, fontSize: 13, lineHeight: 19, fontWeight: '700' }}>⚠️ {action.mail.warn}</Text> : null}
        </>
      )}
      {hasSubject && (
        <>
          <Text style={[styles.label, { color: t.subtext }]}>제목</Text>
          {editing ? (
            <Input value={subject} onChangeText={setSubject} style={styles.input} />
          ) : (
            <Text selectable style={[styles.value, { color: t.text }]}>{subject || '(제목 없음)'}</Text>
          )}
        </>
      )}
      {isOutgoing && (
        <View style={{ marginTop: 8 }}>
          <OriginalQuote
            quote={quote}
            target={
              action.kind === 'gmail'
                ? { kind: 'gmail', to: action.to, threadId: action.threadId }
                : action.kind === 'kakao' || action.kind === 'kakaoPc'
                  ? { kind: action.kind, room: action.room }
                  : undefined
            }
          />
        </View>
      )}
      <Text style={[styles.label, { color: t.subtext }]}>{isRates ? '바뀌는 값 (이전 → 새)' : isAiCall ? '통화 목적' : isBrief ? '통화 전에 볼 것 (이 폰 기록에서)' : '내용'}</Text>
      {editing ? (
        <Input value={text} onChangeText={setText} multiline style={[styles.input, { minHeight: 90, textAlignVertical: 'top' }]} />
      ) : (
        <Text selectable style={[styles.value, { color: t.text }]}>{text}</Text>
      )}
      {!!money && (
        <Text style={{ color: t.subtext, fontSize: 12, marginTop: 4 }}>
          금액 확인: <Text style={{ color: t.text, fontWeight: '700' }}>{money}</Text> — 견적·인보이스와 같은지 봐 주세요.
        </Text>
      )}
      {warnings.map((w) => (
        <View key={w.code} style={[styles.warn, { borderColor: w.level === 'red' ? t.danger : t.border, backgroundColor: t.bg }]}>
          <Text style={{ color: w.level === 'red' ? t.danger : t.text, fontSize: 13, lineHeight: 19, fontWeight: w.level === 'red' ? '700' : '400' }}>
            {w.level === 'red' ? '⚠️ ' : '💡 '}
            {w.text}
          </Text>
          {w.spans.length > 0 && w.code !== 'NEVER_SHARE' && w.code !== 'OTHER_CUSTOMER' && (
            <Text selectable style={{ color: t.subtext, fontSize: 12 }}>{w.spans.join('\n')}</Text>
          )}
        </View>
      ))}
      {armed && red.length > 0 && (
        <Text style={{ color: t.danger, fontSize: 12 }}>위 경고를 확인하셨으면 [그래도 보내기]를 한 번 더 눌러 주세요. 고치려면 [고치기].</Text>
      )}
      {action.kind === 'devRequest' && (
        <Pressable onPress={() => setShowAppendix((v) => !v)} hitSlop={6} accessibilityRole="button">
          <Text style={[styles.label, { color: t.subtext }]}>자동 첨부 {showAppendix ? '▾' : '▸'}</Text>
          <Text selectable style={{ color: t.subtext, fontSize: 12, lineHeight: 18 }}>
            {showAppendix ? action.appendix : action.appendixNote}
          </Text>
        </Pressable>
      )}
      {!!error && (
        <View style={{ gap: 6 }}>
          <Text style={{ color: t.danger, fontSize: 13, lineHeight: 19 }}>{error}</Text>
          {unsureStop && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
              {onUnsureSent ? (
                <Pressable onPress={() => settleUnsure(true)} disabled={sending} hitSlop={6} accessibilityRole="button">
                  <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700' }}>✅ 나갔어요 — 카드 닫기</Text>
                </Pressable>
              ) : null}
              <Pressable onPress={() => settleUnsure(false)} disabled={sending} hitSlop={6} accessibilityRole="button">
                <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700' }}>↩ 안 나갔어요 — 다시 보낼게요</Text>
              </Pressable>
            </View>
          )}
          {!isMail && !otpRefused && !unsureStop && !isSave && !isCall && (
            <Pressable
              onPress={async () => {
                // 공유로 넘기기 전에도 인증번호를 한 번 더 확인한다(확인 카드의 보내기와 같은 규칙).
                if (await otpBlocked(shareText).catch(() => null)) {
                  setError(OTP_REFUSAL);
                  return;
                }
                // 개발 요청은 카톡이 아니라 휴대폰 공유창으로만(공유는 요청을 보낸 게 아니라서 onShared도 안 부름).
                const viaKakao = shareVia === 'kakao' && !isDev;
                const opened = viaKakao ? shareToKakao(shareText) : null;
                if (opened !== 'kakao' && opened !== 'chooser') Share.share({ message: shareText }).catch(() => {});
                if (!isDev) onShared?.(current());
              }}
              hitSlop={6}
            >
              <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700' }}>{shareVia === 'kakao' && !isDev ? '📤 카톡 공유 화면으로 보내기' : '📤 공유창으로 보내기'}</Text>
            </Pressable>
          )}
        </View>
      )}
      <View style={styles.row}>
        <Pressable
          onPress={send}
          disabled={sending || !text.trim()}
          style={[styles.btn, isDev && { flex: 1.3 }, { backgroundColor: t.accent, opacity: sending || !text.trim() ? 0.5 : 1 }]}
        >
          {sending ? (
            <ActivityIndicator size="small" color={t.accentText} />
          ) : (
            <Text style={[styles.btnText, { color: t.accentText }]}>
              {isDev ? '요청 보내기' : isSave ? '저장' : isCall ? '전화 걸기' : armed && red.length ? '그래도 보내기' : '보내기'}
            </Text>
          )}
        </Pressable>
        {!isRates && !isBrief && (
          <Pressable onPress={toggleEdit} disabled={sending} style={[styles.btn, { backgroundColor: t.accentSoft }]}>
            <Text style={[styles.btnText, { color: t.accent }]}>{editing ? '다 고쳤어요' : '고치기'}</Text>
          </Pressable>
        )}
        <Pressable onPress={() => onCancel(action)} disabled={sending} style={[styles.btn, { backgroundColor: t.bg, borderColor: t.border, borderWidth: StyleSheet.hairlineWidth }]}>
          <Text style={[styles.btnText, { color: t.subtext }]}>취소</Text>
        </Pressable>
      </View>
      <Text style={{ color: t.subtext, fontSize: 11 }}>
        {isDev
          ? '요청 보내기를 눌러야만 보내져요. GitHub에 올라가니 고객 이름·번호·금액은 빼 주세요.'
          : isRates
            ? '저장을 눌러야만 바뀌어요. 고객에게는 아무것도 보내지 않아요. 값이 다르면 취소하고 다시 말씀해 주세요.'
            : isBrain
              ? '저장을 눌러야만 위키에 써져요(교훈 노트 + 규칙 한 줄 + 목차·작업 기록). 고치기로 제목·내용·규칙을 바꿀 수 있어요.'
            : isCall
              ? isBrief
                ? '전화 걸기를 누르면 전화 앱이 열려요. 통화 버튼은 사장님이 누르세요. 취소하면 전화 앱을 열지 않아요.'
                : '전화 걸기를 눌러야만 걸려요. 내용 = 통화 목적(고치기로 바꿀 수 있음). 상대가 끊거나 안 받을 수 있어요.'
              : action.kind === 'kakaoPc'
                ? '보내기를 누르면 사무실 PC 보낼 줄에 들어가요(PC가 꺼지면 20분 뒤 저절로 취소). PC가 안 되면 휴대폰 알림 답장 → 카톡 공유 화면으로 이어 가요. 결과는 대화에 알려 드려요.'
                : action.kind === 'kakao'
                  ? plan[0] === 'officePc'
                    ? '보내기를 누르면 사무실 PC 보낼 줄에 들어가요(PC가 꺼지면 20분 뒤 저절로 취소). PC가 안 되면 휴대폰 알림 답장 → 카톡 공유 화면으로 이어 가요. 결과는 대화에 알려 드려요.'
                    : plan.includes('officePc')
                      ? '보내기를 눌러야만 보내져요. 휴대폰 알림 답장이 안 되면 사무실 PC 카톡 줄 → 카톡 공유 화면으로 이어 가고, 어느 길로 갔는지 대화에 알려 드려요.'
                      : action.app
                        ? '보내기를 눌러야만 보내져요. 알림 답장이 안 되면 휴대폰 공유창을 열어요(카톡으로는 넘기지 않아요).'
                        : '보내기를 눌러야만 보내져요. 알림 답장이 안 되면 휴대폰 공유창을 열어요(어느 메신저 방인지 적혀 있지 않아 카톡 길로는 넘기지 않아요).'
                  : isMail
                    ? '보내기를 눌러야만 보내져요. 다른 말을 해도 이 카드는 남아 있어요(이틀 동안). 보내면 결과가 여기에 남아요.'
                  : '보내기를 눌러야만 보내져요.'}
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
  row: { flexDirection: 'row', gap: 8, marginTop: 10 },
  btn: { flex: 1, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', minHeight: 40 },
  btnText: { fontSize: 14, fontWeight: '700' },
  warn: { borderWidth: 1, borderRadius: 10, padding: 8, gap: 2, marginTop: 6 },
});
