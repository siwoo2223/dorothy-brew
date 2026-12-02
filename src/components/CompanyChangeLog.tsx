import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { companyConfigured } from '../lib/company';
import * as cw from '../lib/companyWrite';
import { useTheme } from '../lib/theme';

/**
 * 회사 변경 기록: 도로시가 회사 서버 자료를 바꾼 기록(dorothy_write.php ?action=log, 최신 30줄).
 * 24시간 안의 적용은 [되돌리기] → [정말 되돌리기]로 되돌린다(두 번 눌러야). 결과는 그 줄 아래 글로(웹에서도 보이게, Alert 없음).
 * 회사가 연결돼 있지 않으면 아무것도 그리지 않는다.
 */
export function CompanyChangeLog() {
  const t = useTheme();
  const [rows, setRows] = useState<cw.WriteLogRow[] | null>(null);
  const [error, setError] = useState('');
  const [armed, setArmed] = useState(''); // 되돌리기를 한 번 누른 줄의 change_id
  const [working, setWorking] = useState('');
  const [results, setResults] = useState<Record<string, { ok: boolean; text: string }>>({});
  const on = companyConfigured();

  const load = useCallback(() => {
    if (!companyConfigured()) return;
    setError('');
    cw.writeLog(30)
      .then(setRows)
      .catch((e) => {
        setRows([]);
        setError(e instanceof Error ? e.message : String(e));
      });
  }, []);
  useFocusEffect(load);

  if (!on) return null;

  const undo = async (r: cw.WriteLogRow) => {
    if (working) return;
    if (armed !== r.change_id) {
      setArmed(r.change_id);
      return;
    }
    setArmed('');
    setWorking(r.change_id);
    try {
      const res = await cw.writeUndo(r.change_id);
      setResults((m) => ({
        ...m,
        [r.change_id]: res.ok
          ? { ok: true, text: `↩ ${res.summary_ko}${res.warnings.length ? `\n⚠️ ${res.warnings.join('\n⚠️ ')}` : ''}` }
          : { ok: false, text: cw.writeErrorText(res, 'undo') },
      }));
      if (res.ok) load();
    } catch (e) {
      setResults((m) => ({ ...m, [r.change_id]: { ok: false, text: e instanceof Error ? e.message : String(e) } }));
    } finally {
      setWorking('');
    }
  };

  return (
    <View style={{ gap: 6, marginTop: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ color: t.text, fontSize: 15, fontWeight: '800' }}>🏢 회사 변경 기록</Text>
        <Pressable onPress={load} hitSlop={8} accessibilityRole="button">
          <Text style={{ color: t.accent, fontSize: 12, fontWeight: '700' }}>새로고침</Text>
        </Pressable>
      </View>
      <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 17 }}>
        도로시가 회사 서버 자료를 바꾼 기록이에요(사장님이 카드에서 [적용]을 누른 것만). 적용 뒤 24시간 안에는 여기서 되돌릴 수 있어요.
      </Text>
      {rows === null ? (
        <ActivityIndicator size="small" color={t.accent} />
      ) : error ? (
        <Text style={{ color: t.danger, fontSize: 13 }}>{error}</Text>
      ) : rows.length === 0 ? (
        <Text style={{ color: t.subtext, fontSize: 13 }}>아직 바꾼 것이 없어요.</Text>
      ) : (
        <View style={[styles.listCard, { backgroundColor: t.card, borderColor: t.border }]}>
          {rows.map((r, i) => {
            const left = r.event === 'apply' && r.change?.can_undo ? cw.undoLeft(r.change.undo_until) : null;
            const res = results[r.change_id];
            const bad = /refused|conflict|failed/.test(r.event);
            return (
              <View key={`${r.id}-${i}`} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }]}>
                <Text style={{ color: t.text, fontSize: 14, lineHeight: 20 }}>{r.summary_ko || cw.OP_LABEL[r.op as cw.WriteOp] || r.op}</Text>
                <Text style={{ color: bad ? t.danger : t.subtext, fontSize: 11 }}>
                  {cw.shortManila(r.at)} · {cw.eventLabel(r.event)}
                  {r.event === 'apply' && r.change?.state === 'undone' ? ' · 나중에 되돌림' : ''}
                  {left ? ` · 되돌리기 ${left}` : ''}
                </Text>
                {left && !res?.ok && (
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 4, alignItems: 'center' }}>
                    {working === r.change_id ? (
                      <ActivityIndicator size="small" color={t.accent} />
                    ) : (
                      <Pressable
                        onPress={() => undo(r)}
                        accessibilityRole="button"
                        style={[styles.chip, { borderColor: armed === r.change_id ? t.danger : t.border, backgroundColor: armed === r.change_id ? t.dangerSoft : t.bg }]}
                      >
                        <Text style={{ color: armed === r.change_id ? t.danger : t.text, fontSize: 12, fontWeight: '700' }}>
                          {armed === r.change_id ? '정말 되돌리기' : '↩ 되돌리기'}
                        </Text>
                      </Pressable>
                    )}
                    {armed === r.change_id && (
                      <Pressable onPress={() => setArmed('')} hitSlop={6} accessibilityRole="button">
                        <Text style={{ color: t.subtext, fontSize: 12 }}>아니요</Text>
                      </Pressable>
                    )}
                  </View>
                )}
                {res && r.event === 'apply' && <Text style={{ color: res.ok ? t.text : t.danger, fontSize: 12, lineHeight: 18, marginTop: 2 }}>{res.text}</Text>}
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  listCard: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, paddingHorizontal: 12 },
  row: { paddingVertical: 10, gap: 2 },
  chip: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5 },
});
