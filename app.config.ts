import type { ConfigContext, ExpoConfig } from 'expo/config';

// Google sends the OAuth result back to the reversed client ID scheme
// (com.googleusercontent.apps.<id>), so the app must register it alongside its own scheme.
const reversed = (clientId?: string) => (clientId ? clientId.split('.').reverse().join('.') : null);

export default ({ config }: ConfigContext): ExpoConfig => {
  // APP_VARIANT=c builds '도로시 v2' (the "업무별 공간" layout) as a SEPARATE app next to the main one:
  // its own package, name and scheme. It registers only 'dorothyv2' — never 'dorothy' or the Google
  // reversed-client schemes — so the main app's deep links and Google sign-in redirects never open v2.
  const v2 = process.env.APP_VARIANT === 'c';
  const schemes = v2
    ? ['dorothyv2']
    : [
        'dorothy',
        reversed(process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID),
        reversed(process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID),
      ].filter((s): s is string => !!s);

  // The CI build passes its run number as EXPO_PUBLIC_BUILD_NUMBER. Baking it into versionCode
  // makes every published APK a proper Android upgrade (so the in-app updater's install is
  // accepted, not rejected as a same-version reinstall), and the app reads the same value to
  // know which build it is. Omitted in local dev, where the app.json default (1) is fine.
  const buildNumber = Number(process.env.EXPO_PUBLIC_BUILD_NUMBER) || undefined;

  return {
    ...config,
    name: v2 ? '도로시 v2' : (config.name ?? '도로시'),
    slug: config.slug ?? 'dorothy',
    scheme: [...new Set(schemes)],
    ...(v2 ? { ios: { ...config.ios, bundleIdentifier: 'com.dorothybrew.app.v2' } } : {}),
    android: {
      ...config.android,
      // 위젯(react-native-android-widget)·알림 리스너는 이 패키지 이름을 따라 만들어져서, 두 앱이 같이 깔려도 따로 돈다.
      ...(v2 ? { package: 'com.dorothybrew.app.v2' } : {}),
      ...(buildNumber ? { versionCode: buildNumber } : {}),
    },
  };
};
