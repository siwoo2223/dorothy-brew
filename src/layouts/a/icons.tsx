/** A 화면의 선 아이콘(시안과 같은 모양). 색은 부르는 쪽이 테마 색으로 준다. */
import Svg, { Circle, Path, Rect } from 'react-native-svg';

export type AIconName = 'menu' | 'search' | 'chev' | 'back' | 'check' | 'ship' | 'wallet' | 'cal' | 'list' | 'brain' | 'book' | 'gear' | 'doc' | 'receipt' | 'sun' | 'mic' | 'notes' | 'tool' | 'building' | 'team';

export function AIcon({ name, size = 22, color }: { name: AIconName; size?: number; color: string }) {
  const sw = 1.9;
  const line = { stroke: color, strokeWidth: sw, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {name === 'menu' && <Path d="M4 7h16M4 12h16M4 17h10" {...line} strokeWidth={2} />}
      {name === 'search' && (
        <>
          <Circle cx={11} cy={11} r={6.3} {...line} strokeWidth={2} />
          <Path d="m16 16 4 4" {...line} strokeWidth={2} />
        </>
      )}
      {name === 'chev' && <Path d="m9.5 6 6 6-6 6" {...line} strokeWidth={2} />}
      {name === 'back' && <Path d="m14.5 6-6 6 6 6" {...line} strokeWidth={2.2} />}
      {name === 'check' && <Path d="m5.5 12.5 4.2 4.2L18.5 8" {...line} strokeWidth={3} />}
      {name === 'team' && (
        <>
          <Circle cx={9} cy={8.5} r={3} {...line} />
          <Path d="M3.5 19.5c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" {...line} />
          <Circle cx={16.5} cy={9.5} r={2.4} {...line} />
          <Path d="M15.5 14.6c2.6-.3 4.6 1.4 5 4.4" {...line} />
        </>
      )}
      {name === 'building' && <Path d="M4.5 20V5.5h9V20M13.5 10h6V20M3 20h18M7.5 9h3M7.5 12.5h3M7.5 16h3M16 13.5h1M16 16.5h1" {...line} />}
      {name === 'ship' && <Path d="M3.5 14.5h17l-2.3 4.5H5.8zM6.5 14.5V9.5h11v5M10 9.5V6h4v3.5" {...line} />}
      {name === 'wallet' && (
        <>
          <Rect x={3.5} y={6.5} width={17} height={12.5} rx={2.5} {...line} />
          <Path d="M15 12.8h5.5M6 6.5l8.5-2.5 1 2.5" {...line} />
        </>
      )}
      {name === 'cal' && (
        <>
          <Rect x={4} y={5.5} width={16} height={14} rx={2.5} {...line} />
          <Path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" {...line} />
        </>
      )}
      {name === 'list' && (
        <>
          <Path d="M9 7h11M9 12h11M9 17h11" {...line} />
          <Path d="m3.8 7 1.2 1.2L7 6M3.8 12l1.2 1.2L7 11" {...line} strokeWidth={1.6} />
        </>
      )}
      {name === 'brain' && (
        <Path
          d="M12 5.5a3.5 3.5 0 0 0-6.6 1.6A3.3 3.3 0 0 0 4.5 13a3.4 3.4 0 0 0 3 5.5A3 3 0 0 0 12 19zm0 0a3.5 3.5 0 0 1 6.6 1.6 3.3 3.3 0 0 1 .9 5.9 3.4 3.4 0 0 1-3 5.5A3 3 0 0 1 12 19"
          {...line}
          strokeWidth={1.7}
        />
      )}
      {name === 'book' && <Path d="M5 5.5A1.5 1.5 0 0 1 6.5 4H19v14H6.5A1.5 1.5 0 0 0 5 19.5zM5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3" {...line} strokeWidth={1.8} />}
      {name === 'gear' && (
        <>
          <Circle cx={12} cy={12} r={3} {...line} />
          <Path d="M12 3.5v2.3M12 18.2v2.3M3.5 12h2.3M18.2 12h2.3M6 6l1.6 1.6M16.4 16.4 18 18M6 18l1.6-1.6M16.4 7.6 18 6" {...line} />
        </>
      )}
      {name === 'mic' && (
        <>
          <Rect x={9} y={3.5} width={6} height={11} rx={3} {...line} />
          <Path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" {...line} />
        </>
      )}
      {name === 'notes' && <Path d="M6 3.5h12v17H6zM9 8h6M9 11.5h6M9 15h4" {...line} />}
      {name === 'tool' && <Path d="M14.5 6.5a4 4 0 0 0-5.3 5.3L4.5 16.5l3 3 4.7-4.7a4 4 0 0 0 5.3-5.3l-2.4 2.4-2.1-.6-.6-2.1z" {...line} />}
      {name === 'doc' && <Path d="M7 3.5h7l4 4v13H7zM14 3.5v4h4M9.5 12.5h6M9.5 16h6" {...line} />}
      {name === 'receipt' && <Path d="M6 3.5h12v17l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4-2 1.4zM9 8.5h6M9 12h6M9 15.5h4" {...line} />}
      {name === 'sun' && (
        <>
          <Circle cx={12} cy={12} r={3.6} {...line} />
          <Path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6 18 18M6 18l1.4-1.4M16.6 7.4 18 6" {...line} />
        </>
      )}
    </Svg>
  );
}
