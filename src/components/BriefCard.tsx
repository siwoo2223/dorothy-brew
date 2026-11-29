import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { splitBrief, type BriefItem, type BriefVote } from '../lib/briefItems';
import { logError } from '../lib/errorLog';
import { getBriefFeedback, voteBriefItem } from '../lib/morningBrief';
import { useTheme } from '../lib/theme';
import { Markdown } from './Markdown';
import { Card, Title } from './ui';

const timeOf = (iso: string) => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' }) : '';
};

/**
 * '☀️ 도로시 정리' 카드: 아침 브리핑 글을 보여 주고, 글머리표 항목마다 👍(도움 됨) / 그만(이런 건 빼기)을 받는다.
 * 평가는 다음 브리핑과 챙김 알림이 참고한다(morningBrief.ts). 한 번 더 누르면 취소.
 */
export function BriefCard({ text, loading, builtAt, onRebuild }: { text: string; loading: boolean; builtAt?: string; onRebuild?: () => void }) {
  const t = useTheme();
  const parts = useMemo(() => splitBrief(text), [text]);
  const hasItems = parts.some((p) => p.kind === 'item');
  const [votes, setVotes] = useState<Record<string, BriefVote>>({});

  useEffect(() => {
    let alive = true;
    getBriefFeedback()
      .then((list) => {
        if (alive) setVotes(Object.fromEntries(list.map((f) => [f.id, f.vote])));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [text]);

  if (!loading && !text) return null;

  const vote = (item: BriefItem, v: BriefVote) => {
    const next = votes[item.id] === v ? null : v;
    setVotes((cur) => {
      const copy = { ...cur };
      if (next) copy[item.id] = next;
      else delete copy[item.id];
      return copy;
    });
    voteBriefItem(item, next).catch((e) => logError('brief.vote', e));
  };

  const at = builtAt ? timeOf(builtAt) : '';
  return (
    <Card>
      <View style={styles.head}>
        <Title>☀️ 도로시 정리</Title>
        <View style={{ flex: 1 }} />
        {!loading && !!at && <Text style={{ color: t.subtext, fontSize: 12 }}>{at} 정리</Text>}
      </View>
      {loading ? (
        <ActivityIndicator color={t.accent} />
      ) : (
        <View style={{ gap: 4 }}>
          {parts.map((p, i) =>
            p.kind === 'text' ? (
              <Markdown key={`t${i}`} text={p.text} color={t.text} size={15} />
            ) : (
              <ItemRow key={p.item.id} item={p.item} vote={votes[p.item.id]} onVote={(v) => vote(p.item, v)} />
            ),
          )}
        </View>
      )}
      {!loading && (hasItems || !!onRebuild) && (
        <View style={styles.foot}>
          {hasItems && (
            <Text style={{ color: t.subtext, fontSize: 12, flex: 1 }}>👍 도움 됨 · 그만 = 이런 건 다음부터 줄여요</Text>
          )}
          {!hasItems && <View style={{ flex: 1 }} />}
          {!!onRebuild && (
            <Pressable onPress={onRebuild} hitSlop={8} accessibilityRole="button" accessibilityLabel="브리핑 새로 만들기">
              <Text style={{ color: t.accent, fontSize: 12, fontWeight: '700' }}>{at ? '새로 만들기' : '다시 시도'}</Text>
            </Pressable>
          )}
        </View>
      )}
    </Card>
  );
}

function ItemRow({ item, vote, onVote }: { item: BriefItem; vote?: BriefVote; onVote: (v: BriefVote) => void }) {
  const t = useTheme();
  const up = vote === 'up';
  const stop = vote === 'stop';
  return (
    <View style={[styles.item, item.indent ? { marginLeft: item.indent * 14 } : null]}>
      <Text style={{ color: t.subtext, fontSize: 15, lineHeight: 22 }}>•</Text>
      <View style={{ flex: 1, opacity: stop ? 0.45 : 1 }}>
        <Markdown text={item.text} color={t.text} size={15} />
      </View>
      <Pressable
        onPress={() => onVote('up')}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={up ? '도움 됨 취소' : '도움 됨'}
        accessibilityState={{ selected: up }}
        style={[styles.fb, { borderColor: up ? t.accent : t.border, backgroundColor: up ? t.accentSoft : 'transparent' }]}
      >
        <Text style={{ fontSize: 13, opacity: up ? 1 : 0.7 }}>👍</Text>
      </Pressable>
      <Pressable
        onPress={() => onVote('stop')}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={stop ? '이런 건 그만 취소' : '이런 건 그만'}
        accessibilityState={{ selected: stop }}
        style={[styles.fb, { borderColor: stop ? t.danger : t.border, backgroundColor: stop ? t.dangerSoft : 'transparent' }]}
      >
        <Text style={{ fontSize: 12, fontWeight: '700', color: stop ? t.danger : t.subtext }}>그만</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  item: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, paddingVertical: 2 },
  fb: { minWidth: 34, height: 28, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 2 },
});
