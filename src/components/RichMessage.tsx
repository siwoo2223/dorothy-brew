import { Fragment, memo, useMemo } from 'react';
import { Text, View } from 'react-native';

import { Chart, parseChartSpec } from './Chart';
import { ImageBlock, parseImageSpec } from './ImageBlock';
import { Markdown } from './Markdown';
import { useTheme } from '../lib/theme';

/**
 * Renders one of Dorothy's replies: Markdown text (tables, code, quotes …) with any ```chart``` or
 * ```image``` blocks turned into a drawn chart / photo gallery. While a reply is still streaming, an
 * unfinished such block is hidden behind a small placeholder instead of flashing raw JSON.
 */
export const RichMessage = memo(function RichMessage({ text, color, streaming, fit }: { text: string; color: string; streaming?: boolean; /** 표를 이 폭에 맞춰 그림(이미지 캡처용) */ fit?: number }) {
  const t = useTheme();
  // 글·색·폭이 같으면 다시 나누지 않는다(긴 대화에서 글자 칠 때마다 모든 답을 다시 훑던 일).
  const { parts, pending } = useMemo(() => split(text, color, !!streaming, fit), [text, color, streaming, fit]);

  return (
    <View style={{ gap: 6 }}>
      {parts.map((p, k) => (
        <Fragment key={k}>{p}</Fragment>
      ))}
      {pending ? <Text style={{ color: t.subtext, fontSize: 13 }}>{pending}</Text> : null}
    </View>
  );
});

function split(text: string, color: string, streaming: boolean, fit: number | undefined): { parts: React.ReactNode[]; pending: string } {

  // A chart/image block still being written (open fence, no close) — don't show its JSON.
  // 저장된 말이 글자가 아니어도(옛 데이터·깨진 줄) 멈추지 않게 늘 글자로.
  let body = String(text ?? '');
  let pending = '';
  if (streaming) {
    for (const [tag, label] of [['```chart', '📊 그래프 그리는 중…'], ['```image', '🖼️ 사진 불러오는 중…']] as const) {
      const open = body.lastIndexOf(tag);
      if (open !== -1 && body.indexOf('```', open + tag.length) === -1) {
        body = body.slice(0, open);
        pending = label;
        break;
      }
    }
  }

  const parts: React.ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of body.matchAll(/```(chart|image)\s*\n([\s\S]*?)```/g)) {
    const idx = m.index ?? 0;
    const before = body.slice(last, idx).trim();
    if (before) parts.push(<Markdown key={`t${i}`} text={before} color={color} fit={fit} />);
    if (m[1] === 'image') {
      const img = parseImageSpec(m[2]);
      if (img) parts.push(<View key={`i${i}`} style={{ marginVertical: 4 }}><ImageBlock urls={img.urls} caption={img.caption} /></View>);
    } else {
      const spec = parseChartSpec(m[2]);
      if (spec) parts.push(<View key={`c${i}`} style={{ marginVertical: 4 }}><Chart spec={spec} /></View>);
      else parts.push(<Markdown key={`r${i}`} text={m[2]} color={color} fit={fit} />);
    }
    last = idx + m[0].length;
    i++;
  }
  const rest = body.slice(last).trim();
  if (rest) parts.push(<Markdown key="tail" text={rest} color={color} fit={fit} />);
  if (parts.length === 0 && !pending) parts.push(<Markdown key="only" text={body} color={color} fit={fit} />);
  return { parts, pending };
}
