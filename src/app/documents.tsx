import { useMemo, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Body, Card, Title } from '../components/ui';
import { RichMessage } from '../components/RichMessage';
import { createAndOpenFile, createAndShareFile } from '../lib/documents';
import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';
import type { SavedDoc } from '../lib/types';

const KIND_LABEL: Record<SavedDoc['kind'], string> = { quote: '견적서', invoice: '인보이스', report: '보고서', other: '문서' };
const FILTERS: { key: 'all' | SavedDoc['kind']; label: string }[] = [
  { key: 'all', label: '전체' },
  { key: 'quote', label: '견적서' },
  { key: 'invoice', label: '인보이스' },
  { key: 'report', label: '보고서' },
];

/**
 * 도로시가 만들어 보관한 견적서·인보이스·보고서를 모아 보고, 파일로 열거나 다시 보내거나 지운다.
 * 팀 보고서 링크(dorothy:/documents?code=<id>)로 오면 그 문서를 맨 위에 펼쳐 보여 준다.
 */
export default function Documents() {
  const t = useTheme();
  const { state, actions } = useStore();
  const { id: focusId } = useLocalSearchParams<{ id?: string }>();
  const [filter, setFilter] = useState<'all' | SavedDoc['kind']>('all');
  const [open, setOpen] = useState<string | null>(focusId ?? null);
  // 다른 보고서 링크로 다시 오면(화면이 이미 열려 있어도) 그 문서를 펼친다 — 렌더 중 상태 맞추기(React 권장 방식).
  const [seenFocus, setSeenFocus] = useState(focusId);
  if (focusId !== seenFocus) {
    setSeenFocus(focusId);
    if (focusId) { setFilter('all'); setOpen(focusId); }
  }
  const [busy, setBusy] = useState<string | null>(null);

  const docs = useMemo(
    () => {
      const list = (state.documents ?? []).filter((d) => filter === 'all' || d.kind === filter);
      // 링크로 연 문서는 맨 위에.
      const i = focusId ? list.findIndex((d) => d.id === focusId) : -1;
      return i > 0 ? [list[i], ...list.slice(0, i), ...list.slice(i + 1)] : list;
    },
    [state.documents, filter, focusId],
  );

  const reshare = async (d: SavedDoc) => {
    setBusy(d.id);
    try {
      await createAndShareFile({ format: d.format, title: d.title, content: d.content, headers: d.headers, rows: d.rows });
    } catch (e) {
      Alert.alert('다시 보내기 실패', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  /** 파일로 열어 읽기(안드로이드는 PDF·엑셀 보기 앱, 없으면 공유창). 보고서는 PDF(본문)·엑셀(표) 둘 다 된다. */
  const view = async (d: SavedDoc, format: SavedDoc['format']) => {
    setBusy(d.id);
    try {
      await createAndOpenFile(
        format === 'excel'
          ? { format, title: d.title, headers: d.headers, rows: d.rows, sheets: d.sheets }
          : { format, title: d.title, content: d.content ?? (d.headers?.length ? [d.headers, ...(d.rows ?? [])].map((r) => `| ${r.join(' | ')} |`).join('\n') : '') },
      );
    } catch (e) {
      Alert.alert('파일 열기 실패', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const remove = (d: SavedDoc) =>
    Alert.alert('문서 삭제', `"${d.title}"을(를) 보관함에서 지울까요?`, [
      { text: '취소' },
      { text: '삭제', style: 'destructive', onPress: () => actions.deleteDocument(d.id) },
    ]);

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <View style={styles.filters}>
        {FILTERS.map((f) => {
          const active = filter === f.key;
          return (
            <Pressable
              key={f.key}
              onPress={() => setFilter(f.key)}
              style={[styles.chip, { borderColor: active ? t.accent : t.border, backgroundColor: active ? t.accent : 'transparent' }]}
            >
              <Text style={{ color: active ? t.accentText : t.text, fontSize: 13 }}>{f.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {docs.length === 0 ? (
        <Card>
          <Title>아직 보관된 문서가 없어요</Title>
          <Body muted>
            도로시에게 &quot;○○ 견적서/인보이스 만들어 줘&quot;라고 하거나 비서 팀이 보고서를 쓰면 여기에 자동으로 쌓여요. 나중에 &quot;지난 ○○ 견적 보여줘&quot;라고 하면 바로 찾아 드려요.
          </Body>
        </Card>
      ) : (
        docs.map((d) => (
          <Card key={d.id}>
            <View style={styles.row}>
              <View style={[styles.badge, { backgroundColor: d.kind === 'invoice' ? '#E5698C' : t.accent }]}>
                <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>{KIND_LABEL[d.kind]}</Text>
              </View>
              <Text style={{ color: t.subtext, fontSize: 12 }}>{d.format.toUpperCase()} · {d.createdAt.slice(0, 10)}</Text>
            </View>
            <Title>{d.title}</Title>
            {d.customer ? <Body muted>거래처: {d.customer}</Body> : null}

            <View style={styles.actions}>
              {d.content ? (
                <Pressable onPress={() => view(d, d.format === 'word' ? 'word' : 'pdf')} disabled={busy === d.id} style={[styles.btn, { backgroundColor: t.accent, opacity: busy === d.id ? 0.5 : 1 }]}>
                  <Text style={{ color: t.accentText, fontWeight: '700', fontSize: 13 }}>{d.format === 'word' ? '📝 워드 열기' : '📄 PDF 열기'}</Text>
                </Pressable>
              ) : null}
              {d.headers?.length ? (
                <Pressable onPress={() => view(d, 'excel')} disabled={busy === d.id} style={[styles.btn, { backgroundColor: '#1D6F42', opacity: busy === d.id ? 0.5 : 1 }]}>
                  <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>📊 엑셀 열기</Text>
                </Pressable>
              ) : null}
              <Pressable onPress={() => reshare(d)} disabled={busy === d.id} style={[styles.btn, { backgroundColor: t.card, borderWidth: StyleSheet.hairlineWidth, borderColor: t.border, opacity: busy === d.id ? 0.5 : 1 }]}>
                <Text style={{ color: t.text, fontWeight: '700', fontSize: 13 }}>{busy === d.id ? '여는 중…' : '📤 보내기'}</Text>
              </Pressable>
              <Pressable onPress={() => setOpen(open === d.id ? null : d.id)} style={[styles.btn, { backgroundColor: t.card, borderWidth: StyleSheet.hairlineWidth, borderColor: t.border }]}>
                <Text style={{ color: t.text, fontWeight: '700', fontSize: 13 }}>{open === d.id ? '내용 접기' : '👁 내용 보기'}</Text>
              </Pressable>
              <Pressable onPress={() => remove(d)} hitSlop={6} style={[styles.btn, { backgroundColor: 'transparent' }]}>
                <Text style={{ color: t.danger, fontWeight: '700', fontSize: 13 }}>🗑</Text>
              </Pressable>
            </View>

            {open === d.id ? (
              <View style={{ marginTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border, paddingTop: 10 }}>
                {!d.content ? (
                  <Body muted>엑셀 표: {(d.headers ?? []).join(' · ')} · {(d.rows ?? []).length}행</Body>
                ) : (
                  <RichMessage text={d.content ?? '(내용 없음)'} color={t.text} />
                )}
              </View>
            ) : null}
          </Card>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 7 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  badge: { borderRadius: 7, paddingHorizontal: 8, paddingVertical: 3 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 10 },
  btn: { borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9 },
});
