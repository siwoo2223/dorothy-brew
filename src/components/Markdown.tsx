import { memo, useContext, useMemo } from 'react';
import { Linking, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { openCiteUrl } from '../lib/citeLink';
import { numericColumns, parseBlocks, parseInline, tableWidths, type Align, type Seg } from '../lib/markdown';
import { useTheme } from '../lib/theme';
import { MessagePressContext } from './MessageMenu';

/**
 * A small, dependency-free Markdown renderer for Dorothy's replies, so answers read like the Claude
 * app: bold, lists, headings, inline code, links, quotes, rules, ``` code blocks and | tables |.
 * Consecutive plain lines are drawn as ONE Text so a long-press selection can run across them
 * (Android cannot carry a selection from one Text into the next). Parsing lives in lib/markdown.ts.
 * Inside a chat bubble (MessagePressContext) long-press opens the message menu instead, so the text is
 * not natively selectable there (partial copy is the menu's '글자 선택'); a link long-press opens that menu too.
 */

// 표·코드·인용의 선·배경: 밝은/어두운 화면, 카메라 위 흰 글씨 어디서나 보이는 중간 회색.
const LINE = 'rgba(127,127,127,0.35)';
const SHADE = 'rgba(127,127,127,0.12)';

function Inline({ segs, color, size }: { segs: Seg[]; color: string; size: number }) {
  const t = useTheme();
  const press = useContext(MessagePressContext);
  return (
    <>
      {segs.map((seg, i) => {
        if (seg.url) {
          return (
            <Text key={i} style={{ color: t.accent, textDecorationLine: 'underline' }} onPress={() => openCiteUrl(seg.url!) || Linking.openURL(seg.url!).catch(() => {})} onLongPress={press?.onLongPress}>
              {seg.text}
            </Text>
          );
        }
        if (seg.code) {
          return (
            <Text key={i} style={{ color, fontFamily: 'monospace', fontSize: size - 1, backgroundColor: 'rgba(127,127,127,0.18)' }}>
              {seg.text}
            </Text>
          );
        }
        return (
          // 굵게만 지정한다 — '400'을 박으면 제목·표 머리글의 굵기를 덮어써 버린다.
          <Text key={i} style={seg.bold ? { color, fontWeight: '700' } : { color }}>
            {seg.text}
          </Text>
        );
      })}
    </>
  );
}

/** | 표 | → 테두리 있는 칸. 열 너비를 맞춰 줄이 가지런하고, 넓으면 옆으로 밀어 본다. */
function Table({ header, rows, align, color, size, fit }: { header: string[] | null; rows: string[][]; align: Align[]; color: string; size: number; fit?: number }) {
  const fs = size - 1;
  const ff = useTheme().bodyFont;
  // 폰 글자 크기 설정(예: 1.3배)만큼 글자가 실제로 넓게 그려지므로 폭 계산에도 반영한다.
  const { fontScale } = useWindowDimensions();
  const measureFs = fs * Math.max(1, fontScale || 1);
  const selectable = useContext(MessagePressContext) == null;
  // 금액·숫자 열은 머리글까지 오른쪽 정렬, 이미지로 맞출 때도 덜 줄인다. 폭 계산은 표가 바뀔 때만.
  const { all, numeric, widths } = useMemo(() => {
    const all = header ? [header, ...rows] : rows;
    const numeric = numericColumns(rows, all[0]?.length ?? 0);
    return { all, numeric, widths: tableWidths(all, measureFs, { fit, rigid: numeric }) };
  }, [header, rows, measureFs, fit]);
  const grid = (
    <View style={styles.table}>
      {all.map((r, ri) => {
        const head = !!header && ri === 0;
        return (
          <View key={ri} style={[styles.tr, ri < all.length - 1 && styles.trLine, head && { backgroundColor: SHADE }]}>
            {r.map((cell, ci) => {
              const textAlign = align[ci] ?? (numeric[ci] ? 'right' : 'left');
              return (
                <View key={ci} style={[styles.td, { width: widths[ci], flexShrink: 1, minWidth: 0 }, ci < r.length - 1 && styles.tdLine]}>
                  <Text selectable={selectable} style={{ color, fontSize: fs, lineHeight: Math.round(fs * 1.4), fontWeight: head ? '700' : '400', textAlign, fontFamily: ff }}>
                    <Inline segs={parseInline(cell)} color={color} size={fs} />
                  </Text>
                </View>
              );
            })}
          </View>
        );
      })}
    </View>
  );
  // 표는 늘 말풍선 폭에 맞춘다(칸 안에서 줄바꿈). 예전엔 옆으로 미는 ScrollView였는데, 대화 목록 안에서 옆으로 잘 안 밀려
  // 오른쪽 칸이 안 보였다(사장님 영상). 목록 안에 옆 스크롤을 넣지 않으면 안드로이드 그리기도 단순해진다.
  return <View style={{ alignSelf: 'flex-start', marginVertical: 2, maxWidth: '100%' }}>{grid}</View>;
}

/**
 * `fit`: draw tables to fit this width (px) instead of scrolling sideways — for the off-screen card
 * that 🖼️ 이미지 captures as a PNG.
 */
export const Markdown = memo(function Markdown({ text, color, size = 15, fit: fitIn }: { text: string; color: string; size?: number; fit?: number }) {
  // 폭을 안 주면 대화 말풍선 폭(화면의 92% − 안쪽 여백)에 맞춘다.
  const { width: screenW } = useWindowDimensions();
  const fit = fitIn ?? Math.max(160, Math.floor((screenW - 16 * 2) * 0.92 - 30 - 4));
  const lh = size * 1.5;
  // 도트 스킨이면 본문도 도트 글꼴(안쪽 굵게·링크 Text는 이 글꼴을 물려받는다). 코드 블록은 고정폭 그대로.
  const ff = useTheme().bodyFont;
  const blocks = useMemo(() => parseBlocks(String(text ?? '')), [text]);
  // 대화 말풍선 안이면 길게 누르기가 메뉴를 연다: OS 글자 선택은 끈다.
  const selectable = useContext(MessagePressContext) == null;

  return (
    <View>
      {blocks.map((b, idx) => {
        switch (b.t) {
          case 'space':
            return <View key={idx} style={{ height: 6 }} />;
          case 'h':
            return (
              <Text key={idx} selectable={selectable} style={{ color, fontWeight: '800', fontSize: size + (b.level === 1 ? 4 : b.level === 2 ? 2 : 1), marginTop: idx ? 4 : 0, lineHeight: (size + 6) * 1.3, fontFamily: ff }}>
                <Inline segs={parseInline(b.text)} color={color} size={size + 2} />
              </Text>
            );
          case 'li':
            return (
              <View key={idx} style={[styles.li, b.indent ? { marginLeft: b.indent * 14 } : null]}>
                <Text style={{ color, fontSize: size, lineHeight: lh, fontWeight: b.ordered ? '600' : '400', fontFamily: ff }}>{b.marker}</Text>
                <Text selectable={selectable} style={{ color, fontSize: size, lineHeight: lh, flex: 1, fontFamily: ff }}>
                  <Inline segs={parseInline(b.text)} color={color} size={size} />
                </Text>
              </View>
            );
          case 'quote':
            return (
              <View key={idx} style={styles.quote}>
                <View style={styles.quoteBar} />
                <Text selectable={selectable} style={{ color, opacity: 0.85, fontSize: size, lineHeight: lh, flex: 1, fontFamily: ff }}>
                  <Inline segs={parseInline(b.text)} color={color} size={size} />
                </Text>
              </View>
            );
          case 'hr':
            return <View key={idx} style={styles.hr} />;
          case 'code': {
            const code = (
              <Text selectable={selectable} style={{ color, fontFamily: 'monospace', fontSize: size - 2, lineHeight: Math.round((size - 2) * 1.45) }}>
                {b.text}
              </Text>
            );
            // 긴 줄은 옆으로 밀어 본다(줄바꿈하면 정렬이 깨짐). 이미지로 담을 땐 밀 수 없으니 줄바꿈.
            return (
              <View key={idx} style={styles.code}>
                {code}
              </View>
            );
          }
          case 'table':
            return <Table key={idx} header={b.header} rows={b.rows} align={b.align} color={color} size={size} fit={fit} />;
          default:
            return (
              <Text key={idx} selectable={selectable} style={{ color, fontSize: size, lineHeight: lh, fontFamily: ff }}>
                <Inline segs={parseInline(b.text)} color={color} size={size} />
              </Text>
            );
        }
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  li: { flexDirection: 'row', gap: 7, alignItems: 'flex-start' },
  quote: { flexDirection: 'row', gap: 8, marginVertical: 2 },
  quoteBar: { width: 3, borderRadius: 2, backgroundColor: LINE },
  hr: { height: 1, backgroundColor: LINE, marginVertical: 8 },
  code: { backgroundColor: SHADE, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, marginVertical: 2 },
  table: { borderWidth: 1, borderColor: LINE, borderRadius: 8, overflow: 'hidden', maxWidth: '100%' },
  tr: { flexDirection: 'row' },
  trLine: { borderBottomWidth: 1, borderBottomColor: LINE },
  td: { paddingHorizontal: 8, paddingVertical: 5, justifyContent: 'center' },
  tdLine: { borderRightWidth: 1, borderRightColor: LINE },
});
