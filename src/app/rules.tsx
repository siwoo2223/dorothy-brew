// 회사 규칙집(/rules): 사장님이 정한 규칙을 종류별로 보고·추가·고치기·지우기.
// 저장은 기억(분류 '규칙')이라 폰·컴퓨터에 같이 맞춰진다. 도로시는 대화·답장 초안마다 이 규칙을 맨 먼저 읽는다.
import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Card } from '../components/ui';
import { RULE_CATEGORY, RULE_KINDS, ruleContent, rulesFrom, type Rule, type RuleKind } from '../lib/rules';
import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';

export default function RulesScreen() {
  const t = useTheme();
  const { state, actions } = useStore();
  const rules = useMemo(() => rulesFrom(state.memories ?? []), [state.memories]);
  const [kind, setKind] = useState<RuleKind>('approve');
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const add = () => {
    const body = text.trim();
    if (!body) return;
    actions.addMemory(RULE_CATEGORY, ruleContent(kind, body), { kind: 'said', at: new Date().toISOString() });
    setText('');
  };
  const saveEdit = (r: Rule) => {
    const body = draft.trim();
    if (body && body !== r.text) actions.updateMemory(r.id, { content: ruleContent(r.kind, body) });
    setEditing(null);
  };
  const remove = (r: Rule) =>
    Alert.alert('규칙 지우기', r.text, [
      { text: '취소', style: 'cancel' },
      { text: '지우기', style: 'destructive', onPress: () => actions.deleteMemory(r.id) },
    ]);

  const groups = [...RULE_KINDS.map((k) => ({ key: k.key as Rule['kind'], label: k.label, hint: k.hint })), { key: 'other' as const, label: '기타', hint: '' }]
    .map((g) => ({ ...g, items: rules.filter((r) => r.kind === g.key) }))
    .filter((g) => g.items.length || g.key !== 'other');
  const hint = RULE_KINDS.find((k) => k.key === kind)?.hint ?? '';

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={{ color: t.subtext, fontSize: 13, lineHeight: 19, fontFamily: t.bodyFont }}>
        여기 적은 규칙은 도로시가 대화·답장 초안·견적을 쓸 때 무엇보다 먼저 지켜요. 규칙에 걸리는 일은 진행하지 않고 먼저 여쭤요. 대화에서 &ldquo;앞으로 ~하지 마&rdquo;라고 말해도
        여기에 들어가요.
      </Text>

      <Card style={{ gap: 10, padding: 14 }}>
        <View style={styles.chips}>
          {RULE_KINDS.map((k) => {
            const on = kind === k.key;
            return (
              <Pressable
                key={k.key}
                onPress={() => setKind(k.key)}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                style={[styles.chip, { borderColor: on ? t.accent : t.border, backgroundColor: on ? t.accent : 'transparent' }, t.pixel && { borderRadius: 0, borderWidth: 2 }]}
              >
                <Text style={{ color: on ? t.accentText : t.text, fontSize: 13, fontFamily: t.bodyFont }}>{k.label}</Text>
              </Pressable>
            );
          })}
        </View>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={hint}
          placeholderTextColor={t.subtext}
          multiline
          style={[styles.input, { color: t.text, borderColor: t.border, fontFamily: t.bodyFont }]}
        />
        <Pressable onPress={add} disabled={!text.trim()} accessibilityRole="button" style={[styles.addBtn, { backgroundColor: text.trim() ? t.accent : t.border }, t.pixel && { borderRadius: 0 }]}>
          <Text style={{ color: t.accentText, fontWeight: '700', fontFamily: t.bodyFont }}>규칙 추가</Text>
        </Pressable>
      </Card>

      {groups.map((g) => (
        <View key={g.key} style={{ gap: 6 }}>
          <Text style={[styles.group, { color: t.subtext, fontFamily: t.font }]}>
            {g.label} {g.items.length ? g.items.length : ''}
          </Text>
          {g.items.length ? (
            g.items.map((r) => (
              <Card key={r.id} style={{ padding: 12, gap: 6 }}>
                {editing === r.id ? (
                  <>
                    <TextInput value={draft} onChangeText={setDraft} multiline autoFocus style={[styles.input, { color: t.text, borderColor: t.accent, fontFamily: t.bodyFont }]} />
                    <View style={{ flexDirection: 'row', gap: 14, justifyContent: 'flex-end' }}>
                      <Text onPress={() => setEditing(null)} style={{ color: t.subtext, fontFamily: t.bodyFont }}>
                        취소
                      </Text>
                      <Text onPress={() => saveEdit(r)} style={{ color: t.accent, fontWeight: '700', fontFamily: t.bodyFont }}>
                        저장
                      </Text>
                    </View>
                  </>
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                    <Text
                      onPress={() => {
                        setEditing(r.id);
                        setDraft(r.text);
                      }}
                      style={{ flex: 1, color: t.text, fontSize: 14, lineHeight: 20, fontFamily: t.bodyFont }}
                    >
                      {r.text}
                    </Text>
                    <Text onPress={() => remove(r)} accessibilityLabel="규칙 지우기" style={{ color: t.subtext, fontSize: 16 }}>
                      ✕
                    </Text>
                  </View>
                )}
              </Card>
            ))
          ) : (
            <Text style={{ color: t.subtext, fontSize: 12, paddingHorizontal: 4, fontFamily: t.bodyFont }}>아직 없어요 · {g.hint}</Text>
          )}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 14, paddingBottom: 40 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, minHeight: 44, textAlignVertical: 'top' },
  addBtn: { borderRadius: 10, paddingVertical: 11, alignItems: 'center' },
  group: { fontSize: 13, fontWeight: '800', paddingHorizontal: 4 },
});
