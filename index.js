// 앱 진입점. 맨 먼저 백그라운드 작업을 정의한다(앱이 꺼진 뒤 안드로이드가 화면 없이 JS만 깨울 때도
// 'dorothy-proactive' 작업이 정의돼 있어야 실행된다 — 아니면 정의 안 된 작업으로 보고 지워 버린다).
// 그다음 expo-router를 띄우고, 안드로이드 홈 위젯의 백그라운드 핸들러를 등록한다(위젯은 안드로이드에만 있다 —
// 웹 미리보기에선 등록하지 않는다).
import './src/lib/proactiveTask';
import 'expo-router/entry';

import { Platform } from 'react-native';
import { registerWidgetTaskHandler } from 'react-native-android-widget';

import { widgetTaskHandler } from './src/widget-task-handler';

if (Platform.OS === 'android') registerWidgetTaskHandler(widgetTaskHandler);
