import { FlexWidget, TextWidget } from 'react-native-android-widget';

/** 홈 '회사' 위젯: 이번 달 장부(매출·지출, 통화별)와 이번 주 출항·입항·멈춘 화물 요약 줄들. */
export function CompanyWidget({ lines }: { lines: string[] }) {
  return (
    <FlexWidget
      style={{ height: 'match_parent', width: 'match_parent', flexDirection: 'column', backgroundColor: '#1A1714', borderRadius: 16, padding: 12 }}
      clickAction="OPEN_APP"
    >
      <TextWidget text="🏢 도로시 · 회사" style={{ fontSize: 13, fontWeight: 'bold', color: '#E0855F' }} />
      {lines.slice(0, 5).map((l, i) => (
        <TextWidget key={i} text={l} maxLines={1} truncate="END" style={{ fontSize: 12, color: '#F1EBE2', marginTop: 4 }} />
      ))}
    </FlexWidget>
  );
}
