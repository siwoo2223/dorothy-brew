import { FlexWidget, TextWidget } from 'react-native-android-widget';

import { deepLink } from '../lib/appScheme';
import { LAYOUT } from '../lib/layout';

/** 홈 '일정' 위젯: 구글 캘린더의 다가오는 일정(앱이 받아 둔 것). 누르면 '오늘' 화면(v2는 '일정' 탭)이 열린다. */
export function CalendarWidget({ lines, asOf }: { lines: string[]; asOf: string }) {
  return (
    <FlexWidget
      style={{ height: 'match_parent', width: 'match_parent', flexDirection: 'column', backgroundColor: '#1A1714', borderRadius: 16, padding: 12 }}
      clickAction="OPEN_URI"
      clickActionData={{ uri: deepLink(LAYOUT === 'c' ? 'c-agenda' : 'today') }}
    >
      <TextWidget text="📅 도로시 · 일정" style={{ fontSize: 13, fontWeight: 'bold', color: '#E0855F' }} />
      {lines.slice(0, 4).map((l, i) => (
        <TextWidget key={i} text={l} maxLines={1} truncate="END" style={{ fontSize: 13, color: '#F1EBE2', marginTop: 5 }} />
      ))}
      {asOf ? <TextWidget text={asOf} style={{ fontSize: 10, color: '#A79E93', marginTop: 4 }} /> : null}
    </FlexWidget>
  );
}
