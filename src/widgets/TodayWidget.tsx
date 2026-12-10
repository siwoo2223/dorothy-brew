import { FlexWidget, SvgWidget, TextWidget } from 'react-native-android-widget';

import { LAYOUT } from '../lib/layout';
import { spriteSvg, themeFor, type Mood, type SkinPref } from '../lib/skins';

/** 누르면 A(본앱 기본)는 대화가, B는 '오늘' 피드가 바로 열린다. 도로시 v2(C)는 자기 주소(dorothyv2://)를 쓴다. */
const TODAY_URI = LAYOUT === 'c' ? 'dorothyv2://today' : LAYOUT === 'a' ? 'dorothy://chat' : 'dorothy://today';

/** 위젯 안 도트 글꼴: react-native-android-widget 플러그인이 assets/fonts에 넣은 파일 이름(확장자 뺀 것). */
const WIDGET_FONT = 'Galmuri11';
const WIDGET_FONT_BOLD = 'Galmuri11-Bold';

export type TodayLook = { pref: SkinPref; mood: Mood; xp: string };

/**
 * 홈 화면 '오늘' 위젯: 할 일·회신 대기를 한눈에. 데이터는 핸들러가 넣어 준다.
 * 도트 스타일이면 그 스킨 색·도트 글꼴·네모 테두리 + 캐릭터 얼굴과 업무 레벨 줄. 기본(둥근)이면 예전 모습.
 */
export function TodayWidget({ lines, look }: { lines: string[]; look?: TodayLook }) {
  const pref = look?.pref;
  // 위젯엔 시스템 밝기를 알 길이 없어 크림·기본은 어두운 쪽(예전 위젯 색)으로.
  const th = pref ? themeFor(pref.skin, true) : null;
  if (!pref || !th || !th.pixel) {
    return (
      <FlexWidget
        style={{ height: 'match_parent', width: 'match_parent', flexDirection: 'column', backgroundColor: '#1A1714', borderRadius: 16, padding: 12 }}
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
  const face = pref.mascot !== 'none';
  const hex = (c: string) => c as `#${string}`;
  return (
    <FlexWidget
      style={{ height: 'match_parent', width: 'match_parent', flexDirection: 'column', backgroundColor: hex(th.card), borderWidth: 3, borderColor: hex(th.edge), padding: 10 }}
      clickAction="OPEN_URI"
      clickActionData={{ uri: TODAY_URI }}
    >
      <FlexWidget style={{ flexDirection: 'row', alignItems: 'center', width: 'match_parent' }}>
        {face ? <SvgWidget svg={spriteSvg(pref.mascot as Exclude<SkinPref['mascot'], 'none'>, pref.skin, look?.mood)} style={{ width: 30, height: 30, marginRight: 8 }} /> : null}
        <FlexWidget style={{ flexDirection: 'column', flex: 1 }}>
          <TextWidget text="도로시 · 오늘" style={{ fontSize: 13, color: hex(th.accent), fontFamily: WIDGET_FONT_BOLD }} />
          {look?.xp ? <TextWidget text={look.xp} style={{ fontSize: 11, color: hex(th.subtext), fontFamily: WIDGET_FONT, marginTop: 2 }} /> : null}
        </FlexWidget>
      </FlexWidget>
      {lines.slice(0, face ? 3 : 4).map((l, i) => (
        <TextWidget key={i} text={l} style={{ fontSize: 12, color: hex(th.text), fontFamily: WIDGET_FONT, marginTop: 5 }} />
      ))}
    </FlexWidget>
  );
}
