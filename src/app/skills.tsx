import { useFocusEffect, useNavigation } from 'expo-router';
import { useCallback, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { Body, Button, Card, Title } from '../components/ui';
import { brainAvailable } from '../lib/brain';
import { clearSkillCache, disabledSkills, GRADE_LABEL, isDisabled, listSkills, setSkillEnabled, SKILL_DIR, type SkillInfo } from '../lib/skills';
import { useTheme, type Theme } from '../lib/theme';

/**
 * 스킬: Leo-Brain 위키 _스킬/ 폴더의 업무 지침서 목록. 스킬마다 설명·구분(✅ 사용 · ◐ 일부 · ✖ 클로드 전용)과
 * 켜기·끄기(이 폰에만). 꺼진 스킬과 ✖ 스킬은 도로시가 대화 때 보는 목록에서 빠진다. 스킬 만들기·고치기는 대화에서(저장 카드).
 */
export default function SkillsScreen() {
  const t = useTheme();
  const navigation = useNavigation();
  const [list, setList] = useState<SkillInfo[] | null>(null);
  const [off, setOff] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  useLayoutEffect(() => {
    navigation.setOptions({ title: '스킬' });
  }, [navigation]);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    try {
      if (!(await brainAvailable())) {
        setError('Leo-Brain이 연결돼 있지 않아요. 설정 → 구글 연결에서 드라이브 권한을 주세요.');
        return;
      }
      if (force) clearSkillCache();
      const [l, d] = await Promise.all([listSkills(force), disabledSkills()]);
      setList(l);
      setOff(d);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const toggle = async (s: SkillInfo, on: boolean) => {
    // 켜기는 파일 이름·머리말 이름 둘 다 지운다(어느 쪽으로 꺼 뒀든).
    let next = await setSkillEnabled(s.name, on);
    if (on && s.file !== s.name) next = await setSkillEnabled(s.file, true);
    setOff(next);
  };

  const shown = list?.filter((s) => s.grade !== 'claude' && !isDisabled(s, off)).length ?? 0;

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} refreshControl={<RefreshControl refreshing={loading} onRefresh={() => load(true)} />}>
      <Card>
        <Title>🧩 스킬</Title>
        <Body muted>
          스킬은 일하는 방법을 적어 둔 지침서예요(위키 {SKILL_DIR} 폴더). 도로시는 평소엔 이름과 설명만 알고 있다가, 맞는 일이 오면 그 스킬을 꺼내 읽고 따라 해요.
        </Body>
        <Body muted>끄면 도로시가 쓰지 않아요(이 폰에만 적용). ✖ 클로드 전용 스킬은 처음부터 빠져 있어요. 새 스킬은 대화에서 &quot;스킬로 만들어줘&quot;라고 하세요.</Body>
        <Button label={loading ? '불러오는 중…' : '새로고침'} variant="ghost" onPress={() => load(true)} disabled={loading} />
      </Card>
      {!!error && (
        <Card>
          <Text style={{ color: t.danger, fontSize: 14 }}>{error}</Text>
        </Card>
      )}
      {!list && !error && <ActivityIndicator color={t.accent} />}
      {list && !list.length && (
        <Card>
          <Body muted>아직 스킬이 없어요.</Body>
        </Card>
      )}
      {list && list.length > 0 && (
        <Card>
          <Title>
            스킬 {list.length}개 · 도로시가 보는 것 {shown}개
          </Title>
          {list.map((s) => (
            <SkillRow key={s.path} t={t} s={s} on={!isDisabled(s, off)} expanded={open === s.path} onExpand={() => setOpen(open === s.path ? null : s.path)} onToggle={(v) => toggle(s, v)} />
          ))}
        </Card>
      )}
    </ScrollView>
  );
}

function Badge({ t, grade }: { t: Theme; grade: SkillInfo['grade'] }) {
  const label = grade ? GRADE_LABEL[grade] : GRADE_LABEL.none;
  const mark = grade === 'ok' ? '✅ ' : grade === 'partial' ? '◐ ' : grade === 'claude' ? '✖ ' : '';
  const color = grade === 'claude' ? t.danger : grade === 'partial' ? t.warn : grade === 'ok' ? t.accent : t.subtext;
  return (
    <View style={[styles.badge, { backgroundColor: grade === 'claude' ? t.dangerSoft : t.accentSoft }]}>
      <Text style={{ color, fontSize: 11, fontWeight: '700' }}>
        {mark}
        {label}
      </Text>
    </View>
  );
}

function SkillRow({ t, s, on, expanded, onExpand, onToggle }: { t: Theme; s: SkillInfo; on: boolean; expanded: boolean; onExpand: () => void; onToggle: (v: boolean) => void }) {
  return (
    <View style={[styles.row, { borderColor: t.border }]}>
      <View style={styles.head}>
        <Pressable onPress={onExpand} style={{ flex: 1, gap: 4 }}>
          <View style={styles.titleLine}>
            <Text style={{ color: on ? t.text : t.subtext, fontSize: 15, fontWeight: '700', flexShrink: 1 }}>{s.name}</Text>
            <Badge t={t} grade={s.grade} />
          </View>
          <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 18 }} numberOfLines={expanded ? undefined : 2}>
            {s.description || '(설명 없음)'}
          </Text>
        </Pressable>
        <Switch value={on} onValueChange={onToggle} trackColor={{ true: t.accent }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  badge: { borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
});
