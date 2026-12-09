import { useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { markExternalLaunch } from '../lib/appReturn';
import { companyEndpointUrl } from '../lib/company';
import * as cw from '../lib/companyWrite';
import { useTheme } from '../lib/theme';

type Phase = 'ready' | 'confirmMoney' | 'working' | 'applied' | 'undone' | 'cancelled';

/**
 * 회사 자료 바꾸기 확인 카드(대화 안). 도로시가 미리보기만 해 둔 변경을 보여 주고, 사장님이 [적용]을 눌러야만 바뀐다.
 * - 돈이 걸린 변경(입금 기록, 영수증 만들기·전환 = 미수금)은 금액·통화를 크게 보여 주고 한 번 더 묻는다.
 * - 견적서·영수증을 만들었으면 문서번호·합계와 [사이트에서 보기]·[이미지로 저장]·[고객에게 보낼 글].
 *   보낼 글은 대화의 보내기 확인 카드로만 넘긴다(보내기는 그 카드에서 사장님이).
 * - 적용하려는데 그 사이 바뀌었거나(409) 10분이 지났으면(410) 미리보기를 다시 받아 새 내용으로 다시 묻는다(자동 적용 없음).
 * - 적용 뒤에는 서버 요약과 [되돌리기] 칩(24시간, 서버 undo_until 까지).
 * - mode=undo 카드(도로시가 "방금 거 되돌려줘"로 띄움): [되돌리기]를 눌러야 되돌린다.
 * 웹(PC)에서도 쓰이므로 Alert 없이 결과·오류를 모두 카드 안에 글로 보여 준다.
 */
export function CompanyWriteCard({
  action,
  onCancel,
  onApplied,
  onUndone,
  onSaveImage,
  onDraftMessage,
}: {
  action: cw.CompanyWriteAction;
  onCancel: (a: cw.CompanyWriteAction) => void;
  /** 적용됐을 때(대화에 한 줄 남기기·'도로시가 한 일' 기록용). */
  onApplied?: (a: cw.CompanyWriteAction, r: cw.WriteApplied) => void;
  onUndone?: (a: cw.CompanyWriteAction, r: cw.WriteUndone) => void;
  /** 문서를 이미지로(대화의 '이미지로 저장'과 같은 캡처). text = 그릴 글(표). */
  onSaveImage?: (text: string) => void;
  /** 고객에게 보낼 글 초안 → 대화의 보내기 확인 카드(보내지 않음). */
  onDraftMessage?: (text: string, customerName: string) => void;
}) {
  const t = useTheme();
  const [preview, setPreview] = useState<cw.WritePreview | null>(action.mode === 'apply' ? action.preview : null);
  const [phase, setPhase] = useState<Phase>('ready');
  const [notice, setNotice] = useState(''); // 다시 확인하게 된 이유(빨강)
  const [error, setError] = useState('');
  const [applied, setApplied] = useState<cw.WriteApplied | null>(null);
  const [undone, setUndone] = useState<cw.WriteUndone | null>(null);
  const [undoError, setUndoError] = useState('');

  const isUndoCard = action.mode === 'undo';
  const op = action.op;
  const args = action.mode === 'apply' ? action.args : {};
  const pay = preview ? cw.moneyConfirmOf(op, args, preview) : null;
  const [doc, setDoc] = useState<cw.DocView | null>(null);
  const [docBusy, setDocBusy] = useState(false);
  const [docError, setDocError] = useState('');
  const lines = preview ? cw.changeLines(op, preview.before, preview.after, preview.details) : [];
  const warns = preview ? cw.warningRows(preview.warnings, preview.customer_notify) : [];
  const busy = phase === 'working';
  const changeId = applied?.change_id ?? (action.mode === 'undo' ? action.changeId : '');
  const undoUntil = applied?.undo_until ?? (action.mode === 'undo' ? action.undoUntil : null);

  const fail = (e: unknown) => (e instanceof Error ? e.message : String(e));

  /** 그 사이 바뀜·시간 지남: 미리보기를 다시 받아 카드를 새 내용으로(적용은 다시 사장님이). */
  const repreview = async (why: string) => {
    if (action.mode !== 'apply') return;
    try {
      const p = await cw.writePreview(action.op, action.args);
      if (!p.ok) {
        setPreview(null);
        setError(`${why}\n다시 확인하지 못했어요: ${cw.writeErrorText(p, 'preview')}`);
        return;
      }
      setPreview(p);
      setNotice(why);
    } catch (e) {
      setPreview(null);
      setError(`${why}\n다시 확인하지 못했어요: ${fail(e)}`);
    }
  };

  const apply = async () => {
    if (!preview || busy) return;
    // 돈 기록은 한 번 더: 금액·통화를 크게 보여 주고 '네'를 눌러야.
    if (pay && phase === 'ready') {
      setPhase('confirmMoney');
      return;
    }
    setPhase('working');
    setError('');
    setNotice('');
    try {
      const r = await cw.writeApply(preview.change_id);
      if (r.ok) {
        setApplied(r);
        setPhase('applied');
        onApplied?.(action, r);
        return;
      }
      setPhase('ready');
      if (cw.needsRepreview(r.error)) await repreview(cw.writeErrorText(r, 'apply'));
      else setError(cw.writeErrorText(r, 'apply'));
    } catch (e) {
      setPhase('ready');
      setError(`${fail(e)} (적용됐는지 모르면 회사 변경 기록을 확인해 주세요)`);
    }
  };

  const undo = async () => {
    if (!changeId || busy) return;
    setPhase('working');
    setUndoError('');
    try {
      const r = await cw.writeUndo(changeId);
      if (r.ok) {
        setUndone(r);
        setPhase('undone');
        onUndone?.(action, r);
        return;
      }
      setPhase(isUndoCard ? 'ready' : 'applied');
      setUndoError(cw.writeErrorText(r, 'undo'));
    } catch (e) {
      setPhase(isUndoCard ? 'ready' : 'applied');
      setUndoError(fail(e));
    }
  };

  const cancel = () => {
    setPhase('cancelled');
    onCancel(action);
  };

  const btn = (label: string, onPress: () => void, kind: 'main' | 'ghost' | 'danger' = 'main', flex = 1) => (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      style={[
        styles.btn,
        { flex },
        kind === 'main' && { backgroundColor: t.accent },
        kind === 'danger' && { backgroundColor: t.danger },
        kind === 'ghost' && { backgroundColor: t.bg, borderColor: t.border, borderWidth: StyleSheet.hairlineWidth },
        busy && { opacity: 0.5 },
      ]}
    >
      <Text style={[styles.btnText, { color: kind === 'ghost' ? t.subtext : t.accentText }]}>{label}</Text>
    </Pressable>
  );

  /* ── 적용 끝 / 되돌림 끝 ── */
  if (phase === 'undone' && undone) {
    return (
      <View style={[styles.card, { backgroundColor: t.card, borderColor: t.border }]}>
        <Text style={[styles.title, { color: t.text }]}>↩ 되돌렸어요</Text>
        <Text selectable style={[styles.value, { color: t.text }]}>{undone.summary_ko}</Text>
        {undone.warnings.map((w, i) => (
          <Text key={i} style={{ color: t.danger, fontSize: 13, lineHeight: 19 }}>⚠️ {w}</Text>
        ))}
      </View>
    );
  }
  if (phase === 'cancelled') return null;

  if (isUndoCard) {
    const left = cw.undoLeft(undoUntil);
    return (
      <View style={[styles.card, { backgroundColor: t.card, borderColor: t.accent }]}>
        <Text style={[styles.title, { color: t.text }]}>↩ 이 회사 자료 변경을 되돌릴까요?</Text>
        <Text selectable style={[styles.summary, { color: t.text }]}>{action.text}</Text>
        <Text style={{ color: t.subtext, fontSize: 12 }}>{left ? `되돌리기 가능: ${left}` : '되돌리기 시간이 지났을 수 있어요(서버가 확인해요).'}</Text>
        {!!undoError && <Text style={{ color: t.danger, fontSize: 13, lineHeight: 19 }}>{undoError}</Text>}
        <View style={styles.row}>
          {busy ? <ActivityIndicator size="small" color={t.accent} style={{ flex: 1 }} /> : btn('되돌리기', undo, 'main')}
          {btn(undoError ? '닫기' : '취소', cancel, 'ghost')}
        </View>
        <Text style={{ color: t.subtext, fontSize: 11 }}>되돌리기를 눌러야만 되돌려져요. 이미 나간 카톡 알림은 거둘 수 없어요.</Text>
      </View>
    );
  }

  if (phase === 'applied' && applied) {
    const left = cw.undoLeft(applied.undo_until);
    const made = cw.appliedDocOf(op, applied);
    const viewUrl = made ? cw.adminViewUrl(companyEndpointUrl(), made.adminViewPath) : null;
    /** 문서 한 건(품목 포함)을 서버에서 한 번만 읽어 둔다. */
    const loadDoc = async (): Promise<cw.DocView | null> => {
      if (doc) return doc;
      if (!made) return null;
      setDocBusy(true);
      setDocError('');
      try {
        const r = await cw.writeDoc(made.documentId);
        const d = r.ok === true ? cw.parseDoc(r) : null;
        if (!d) {
          setDocError(r.ok === true ? '문서를 읽지 못했어요.' : cw.writeErrorText(r, 'preview'));
          return null;
        }
        setDoc(d);
        return d;
      } catch (e) {
        setDocError(fail(e));
        return null;
      } finally {
        setDocBusy(false);
      }
    };
    const openSite = () => {
      if (!viewUrl) return;
      markExternalLaunch();
      Linking.openURL(viewUrl).catch(() => setDocError('브라우저를 열지 못했어요.'));
    };
    const saveImage = async () => {
      const d = await loadDoc();
      if (d) onSaveImage?.(cw.docMarkdown(d));
    };
    const draftMessage = async () => {
      const d = await loadDoc();
      const name = d?.customerName || '';
      const text = cw.customerDocMessage(
        d ? { docType: d.docType, docNo: d.docNo, total: d.total, currency: d.currency, customerName: name }
          : { docType: made!.docType, docNo: made!.docNo, total: made!.total, currency: made!.currency },
      );
      onDraftMessage?.(text, name);
    };
    return (
      <View style={[styles.card, { backgroundColor: t.card, borderColor: t.border }]}>
        <Text style={[styles.title, { color: t.text }]}>✅ 회사 자료에 적용했어요</Text>
        <Text selectable style={[styles.value, { color: t.text }]}>{applied.summary_ko}</Text>
        {made && (
          <View style={[styles.moneyBox, { borderColor: t.border, backgroundColor: t.bg }]}>
            <Text selectable style={{ color: t.subtext, fontSize: 13 }}>{made.docType === 'quote' ? '견적서' : '영수증'} {made.docNo}</Text>
            <Text selectable style={{ color: t.text, fontSize: 24, fontWeight: '800' }}>{cw.moneyText(made.total, made.currency) || `${made.total} ${made.currency}`}</Text>
            {made.docType === 'receipt' && <Text style={{ color: t.subtext, fontSize: 12 }}>입금확인 전까지 미수금으로 잡혀요</Text>}
          </View>
        )}
        {made && (
          <View style={styles.wrapRow}>
            {viewUrl ? (
              <Pressable onPress={openSite} hitSlop={6} accessibilityRole="link" style={[styles.chip, { borderColor: t.border, backgroundColor: t.bg }]}>
                <Text style={{ color: t.text, fontSize: 13 }}>📄 사이트에서 보기</Text>
              </Pressable>
            ) : null}
            {onSaveImage ? (
              <Pressable onPress={saveImage} disabled={docBusy} hitSlop={6} accessibilityRole="button" style={[styles.chip, { borderColor: t.border, backgroundColor: t.bg }]}>
                <Text style={{ color: t.text, fontSize: 13 }}>🖼 이미지로 저장</Text>
              </Pressable>
            ) : null}
            {onDraftMessage ? (
              <Pressable onPress={draftMessage} disabled={docBusy} hitSlop={6} accessibilityRole="button" style={[styles.chip, { borderColor: t.border, backgroundColor: t.bg }]}>
                <Text style={{ color: t.text, fontSize: 13 }}>💬 고객에게 보낼 글</Text>
              </Pressable>
            ) : null}
            {docBusy ? <ActivityIndicator size="small" color={t.accent} /> : null}
          </View>
        )}
        {!!docError && <Text style={{ color: t.danger, fontSize: 13, lineHeight: 19 }}>{docError}</Text>}
        {!!undoError && <Text style={{ color: t.danger, fontSize: 13, lineHeight: 19 }}>{undoError}</Text>}
        {left ? (
          <Pressable onPress={undo} disabled={busy} hitSlop={6} accessibilityRole="button" style={[styles.chip, { borderColor: t.border, backgroundColor: t.bg }]}>
            {busy ? <ActivityIndicator size="small" color={t.accent} /> : <Text style={{ color: t.text, fontSize: 12 }}>↩ 되돌리기 · {left}</Text>}
          </Pressable>
        ) : (
          <Text style={{ color: t.subtext, fontSize: 12 }}>되돌리기 시간이 지났어요. 고치려면 관리자 화면에서 해 주세요.</Text>
        )}
      </View>
    );
  }

  /* ── 미리보기(적용 전) ── */
  return (
    <View style={[styles.card, { backgroundColor: t.card, borderColor: warns.some((w) => w.strong) ? t.danger : t.accent }]}>
      <Text style={[styles.title, { color: t.text }]}>🏢 회사 자료를 이렇게 바꿀까요? · {cw.OP_LABEL[op as cw.WriteOp] ?? op}</Text>
      {preview ? (
        <>
          <Text selectable style={[styles.summary, { color: t.text }]}>{preview.summary_ko}</Text>
          {pay && (
            <View style={[styles.moneyBox, { borderColor: t.accent, backgroundColor: t.accentSoft }]}>
              <Text selectable style={{ color: t.text, fontSize: 28, fontWeight: '800' }}>{cw.moneyText(pay.amount, pay.currency) || `${pay.amount} ${pay.currency}`}</Text>
              <Text style={{ color: t.subtext, fontSize: 13, textAlign: 'center' }}>{pay.sub}</Text>
            </View>
          )}
          {lines.length > 0 && (
            <>
              <Text style={[styles.label, { color: t.subtext }]}>바뀌는 것 (이전 → 새)</Text>
              {lines.map((l, i) => (
                <Text key={i} selectable style={{ color: t.text, fontSize: 13, lineHeight: 19 }}>· {l}</Text>
              ))}
            </>
          )}
          {warns.map((w, i) => (
            <View key={i} style={[styles.warn, { borderColor: t.danger, backgroundColor: w.strong ? t.dangerSoft : t.bg }]}>
              <Text style={{ color: t.danger, fontSize: w.strong ? 14 : 13, lineHeight: 19, fontWeight: w.strong ? '800' : '500' }}>
                {w.strong ? '📣 ' : '⚠️ '}
                {w.text}
              </Text>
            </View>
          ))}
        </>
      ) : (
        <Text style={{ color: t.subtext, fontSize: 13 }}>{action.text}</Text>
      )}
      {!!notice && <Text style={{ color: t.danger, fontSize: 13, fontWeight: '700', lineHeight: 19 }}>{notice}</Text>}
      {!!error && <Text style={{ color: t.danger, fontSize: 13, lineHeight: 19 }}>{error}</Text>}
      {phase === 'confirmMoney' && pay ? (
        <>
          <Text style={{ color: t.text, fontSize: 16, fontWeight: '800', marginTop: 8 }}>{pay.question}</Text>
          <View style={styles.row}>
            {btn(pay.yes, apply, 'danger', 1.3)}
            {btn('아니요', () => setPhase('ready'), 'ghost')}
          </View>
        </>
      ) : (
        <View style={styles.row}>
          {busy ? <ActivityIndicator size="small" color={t.accent} style={{ flex: 1 }} /> : preview ? btn('적용', apply, 'main') : null}
          {btn(preview ? '취소' : '닫기', cancel, 'ghost')}
        </View>
      )}
      <Text style={{ color: t.subtext, fontSize: 11 }}>
        적용을 눌러야만 회사 자료가 바뀌어요. 적용 뒤 24시간 안에는 되돌릴 수 있어요. 확인은 10분 동안만 유효해요(지나면 다시 확인).
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { alignSelf: 'stretch', borderWidth: 1.5, borderRadius: 16, padding: 14, gap: 4, marginTop: 4 },
  title: { fontSize: 15, fontWeight: '800', marginBottom: 2 },
  summary: { fontSize: 15, fontWeight: '700', lineHeight: 21 },
  label: { fontSize: 11, fontWeight: '700', marginTop: 6 },
  value: { fontSize: 14, lineHeight: 20 },
  row: { flexDirection: 'row', gap: 8, marginTop: 10, alignItems: 'center' },
  btn: { borderRadius: 12, paddingVertical: 10, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', minHeight: 40 },
  btnText: { fontSize: 14, fontWeight: '700' },
  warn: { borderWidth: 1, borderRadius: 10, padding: 8, marginTop: 6 },
  moneyBox: { borderWidth: 1.5, borderRadius: 12, padding: 12, marginTop: 6, alignItems: 'center', gap: 2 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  chip: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6, marginTop: 6 },
});
