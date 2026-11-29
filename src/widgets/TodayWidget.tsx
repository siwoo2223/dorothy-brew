import { FlexWidget, TextWidget } from 'react-native-android-widget';

import { LAYOUT } from '../lib/layout';

/** 누르면 A(본앱 기본)는 대화가, B는 '오늘' 피드가 바로 열린다. 도로시 v2(C)는 자기 주소(dorothyv2://)를 쓴다. */
const TODAY_URI = LAYOUT === 'c' ? 'dorothyv2://today' : LAYOUT === 'a' ? 'dorothy://chat' : 'dorothy://today';

/** 홈 화면 '오늘' 위젯: 할 일·회신 대기를 한눈에. 데이터는 핸들러가 넣어 준다. */
export function TodayWidget({ lines }: { lines: string[] }) {
  return (
    <FlexWidget
      style={{
        height: 'match_parent',
        width: 'match_parent',
        flexDirection: 'column',
        backgroundColor: '#1A1714',
        borderRadius: 16,
        padding: 12,
      }}
      clickAction="OPEN_URI"
      clickActionData={{ uri: TODAY_URI }}
    >
      <TextWidget text="🏠 도로시 · 오늘" style={{ fontSize: 13, fontWeight: 'bold', color: '#E0855F' }} />
      {lines.slice(0, 4).map((l, i) => (
        <TextWidget key={i} text={l} style={{ fontSize: 13, color: '#F1EBE2', marginTop: 5 }} />
      ))}
    </FlexWidget>
  );
}
