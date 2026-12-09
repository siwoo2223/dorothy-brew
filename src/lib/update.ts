// In-app updater. The app is distributed as a signed APK published to GitHub Releases
// by .github/workflows/android-apk.yml (tag "build-<run_number>"). Each build bakes its own
// run number in via EXPO_PUBLIC_BUILD_NUMBER, so the app can compare itself to the latest
// release and, when newer, download the APK and hand it to Android's package installer —
// no more "open GitHub, download, install" by hand.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { Platform } from 'react-native';

import { checkUpdateViaCompany, companyConfigured, resolveUpdateUrlViaCompany } from './company';
import { LAYOUT } from './layout';

// 비공개 레포일 때, 설치 주소는 다운로드 직전에 회사 서버에서 새로 받는다(서명 URL은 금방 만료되므로).
// url 자리에 이 표식을 넣어 두고, 설치 시 실제 주소로 바꾼다.
const COMPANY_SENTINEL = 'company://latest-apk';
/** The same for the 도로시 v2 app: its installer address comes from the relay's channel=v2. */
const COMPANY_SENTINEL_V2 = 'company://latest-apk-v2';

const REPO = 'siwoo2223/dorothy-brew';
const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
/**
 * '도로시 v2'(C 화면, LAYOUT==='c')는 따로 깔리는 앱이라 업데이트도 따로 받는다: 'v2-build-<N>' 태그의
 * 시험판 릴리스(--prerelease, latest 아님)에서만 고른다. 본앱은 지금처럼 releases/latest 만 본다.
 */
const IS_V2 = LAYOUT === 'c';
const RELEASES_LIST_API = `https://api.github.com/repos/${REPO}/releases?per_page=20`;
const V2_TAG_PREFIX = 'v2-build-';
/** 본앱 설치 파일의 표시 이름(gh release create의 '#도로시.apk'). */
const MAIN_APK_LABEL = '도로시.apk';
export const RELEASES_PAGE = IS_V2 ? `https://github.com/${REPO}/releases` : `https://github.com/${REPO}/releases/latest`;

/** The build this running app was produced from (0 in dev / unsigned local runs). */
export const CURRENT_BUILD = Number(process.env.EXPO_PUBLIC_BUILD_NUMBER) || 0;
/**
 * 컴퓨터판(웹)은 main이 바뀔 때마다 web.yml이 새로 만든다. 그 빌드 번호는 웹 작업 번호라 폰 빌드 번호와
 * 비교하면 안 된다(웹 50 < 폰 378 → 다 '아직 설치 안 함'이 됨). 웹은 늘 최신이라 '더 새 빌드'는 없다.
 */
export const ALWAYS_LATEST = Platform.OS === 'web';
/** 이 빌드가 지금 깔린 것보다 새것인가. 웹은 항상 false. */
export function isNewerBuild(build: number): boolean {
  return !ALWAYS_LATEST && build > CURRENT_BUILD;
}

export type UpdateInfo = {
  build: number;
  tag: string;
  name: string;
  url: string;
  notes: string;
};

export type UpdateCheck = {
  available: boolean;
  current: number;
  latest: UpdateInfo | null;
};

export function parseBuild(tag: string): number {
  const m = /build-(\d+)/.exec(tag ?? '');
  return m ? Number(m[1]) : 0;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * GitHub에 최신 릴리스를 묻되, 일시적 오류(요청 타임아웃, 502/503/504, 네트워크 끊김)면 잠깐 쉬고
 * 몇 번 다시 시도한다. GitHub가 순간적으로 느려 504가 떠도 사용자에게 바로 실패로 보이지 않게 한다.
 * 429(요청 과다)·4xx 같은 '다시 해도 같은' 오류는 재시도하지 않고 바로 알린다.
 */
async function fetchLatestRelease(retries = 3, url = LATEST_RELEASE_API): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < retries; attempt++) {
    if (attempt > 0) await sleep(800 * attempt); // 0 → 0.8s → 1.6s
    try {
      // 15초 안에 응답이 없으면 끊고 재시도(멈춘 요청을 하염없이 기다리지 않게).
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      let res: Response;
      try {
        res = await fetch(url, {
          headers: { Accept: 'application/vnd.github+json' },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      // 일시적 서버 오류는 재시도, 그 외(성공·4xx 등)는 그대로 반환.
      if (res.status === 502 || res.status === 503 || res.status === 504) {
        lastErr = new Error(`업데이트 확인 실패 (${res.status})`);
        continue;
      }
      return res;
    } catch (e) {
      lastErr = e; // 네트워크 끊김·타임아웃(abort) → 재시도
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('업데이트 확인 실패 (네트워크)');
}

export type ReleaseAsset = { name?: string; label?: string | null; browser_download_url?: string };
type Release = { tag_name?: string; name?: string; body?: string; draft?: boolean; assets?: ReleaseAsset[] };

const isApk = (a: ReleaseAsset) => (a.name ?? '').toLowerCase().endsWith('.apk');
const mentionsV2 = (a: ReleaseAsset) => /v2/i.test(`${a.name ?? ''} ${a.label ?? ''}`);

/**
 * 본앱이 받을 설치 파일: 이름(또는 표시 이름)이 정확히 '도로시.apk'인 것, 없으면 이름에 v2가 없는 첫 .apk.
 * v2 설치 파일은 절대 고르지 않는다(다른 앱이라 본앱 위에 깔리지 않는다).
 */
export function mainApk(assets: ReleaseAsset[]): ReleaseAsset | null {
  return (
    assets.find((a) => a.name === MAIN_APK_LABEL || a.label === MAIN_APK_LABEL) ??
    assets.find((a) => isApk(a) && !mentionsV2(a)) ??
    null
  );
}

/**
 * v2 앱: 회사 서버가 연결돼 있으면 중계기에 channel=v2로 먼저 묻는다. 중계기가 v2를 모르면 본앱 최신을
 * 돌려줄 수 있으니, 태그가 'v2-build-'로 시작할 때만 믿는다. 아니면(없음·실패 포함) GitHub로 간다:
 * 최근 릴리스 20개 중 'v2-build-'로 시작하는 가장 새 빌드와 그 .apk.
 */
async function checkV2Update(): Promise<UpdateCheck> {
  if (companyConfigured()) {
    try {
      const info = await checkUpdateViaCompany('v2');
      if (info && info.tag.startsWith(V2_TAG_PREFIX)) {
        const build = Number(info.tag.slice(V2_TAG_PREFIX.length)) || 0;
        if (build > 0) {
          const latest: UpdateInfo = { build, tag: info.tag, name: info.name || info.tag, url: COMPANY_SENTINEL_V2, notes: info.notes };
          rememberNotes(latest.build, latest.notes).catch(() => {});
          return { available: isNewerBuild(build), current: CURRENT_BUILD, latest };
        }
      }
    } catch {
      // relay missing or failed: the public GitHub list below
    }
  }
  const res = await fetchLatestRelease(3, RELEASES_LIST_API);
  if (!res.ok) throw new Error(`업데이트 확인 실패 (${res.status})`);
  const list = (await res.json()) as unknown;
  const releases = (Array.isArray(list) ? (list as Release[]) : []).filter(
    (r) => !!r && !r.draft && typeof r.tag_name === 'string' && r.tag_name.startsWith(V2_TAG_PREFIX),
  );
  const newest = releases
    .map((r) => ({ r, build: Number(r.tag_name!.slice(V2_TAG_PREFIX.length)) || 0 }))
    .filter((x) => x.build > 0)
    .sort((a, b) => b.build - a.build)[0];
  if (!newest) return { available: false, current: CURRENT_BUILD, latest: null };
  const assets = Array.isArray(newest.r.assets) ? newest.r.assets : [];
  const asset = assets.find(isApk) ?? null;
  const url = asset?.browser_download_url ?? '';
  const tag = newest.r.tag_name ?? '';
  const latest: UpdateInfo = { build: newest.build, tag, name: newest.r.name ?? tag, url, notes: typeof newest.r.body === 'string' ? newest.r.body : '' };
  rememberNotes(latest.build, latest.notes).catch(() => {});
  return { available: isNewerBuild(newest.build) && !!url, current: CURRENT_BUILD, latest };
}

/** Ask GitHub for the newest release and whether it is newer than this app. */
export async function checkForUpdate(): Promise<UpdateCheck> {
  // v2 시험판은 v2 릴리스만 본다(회사 서버 경유도 channel=v2로만).
  if (IS_V2) return checkV2Update();
  // 회사 서버가 연결돼 있으면 그쪽으로 확인한다(비공개 레포 지원 — GitHub 토큰은 서버에만, 폰엔 없음).
  if (companyConfigured()) {
    try {
      const info = await checkUpdateViaCompany();
      if (info && info.build > 0) {
        const latest: UpdateInfo = { build: info.build, tag: info.tag, name: info.name || info.tag, url: COMPANY_SENTINEL, notes: info.notes };
        rememberNotes(latest.build, latest.notes).catch(() => {});
        return { available: isNewerBuild(info.build), current: CURRENT_BUILD, latest };
      }
    } catch {
      // 회사 경로 실패 시 공개 레포 경로로 폴백(공개였을 때·개발용). 비공개면 아래가 실패해 오류 안내로 이어진다.
    }
  }
  const res = await fetchLatestRelease();
  if (!res.ok) throw new Error(`업데이트 확인 실패 (${res.status})`);
  const data = await res.json();
  const tag: string = data.tag_name ?? '';
  const build = parseBuild(tag);
  const asset = mainApk(Array.isArray(data.assets) ? (data.assets as ReleaseAsset[]) : []);
  const url: string = asset?.browser_download_url ?? '';
  const latest: UpdateInfo = {
    build,
    tag,
    name: data.name ?? tag,
    url,
    notes: typeof data.body === 'string' ? data.body : '',
  };
  rememberNotes(latest.build, latest.notes).catch(() => {});
  return { available: isNewerBuild(build) && !!url, current: CURRENT_BUILD, latest };
}

// ---------- Release notes ('새로 생긴 기능') ----------

const SEEN_BUILD_KEY = 'dorothy.seenBuild';
const NOTES_KEY = 'dorothy.releaseNotes';
type NoteEntry = { build: number; text: string };

/** The useful part of a release body: drops the install boilerplate line and markdown headings. */
export function cleanReleaseNotes(body: string): string {
  return String(body ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^휴대폰에서 이 페이지를 열고/.test(l) && !/^#+\s/.test(l))
    .join('\n')
    .slice(0, 1200)
    .trim();
}

async function readNotes(): Promise<NoteEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(NOTES_KEY);
    const arr: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr)
      ? arr.filter((x): x is NoteEntry => !!x && typeof x.build === 'number' && typeof x.text === 'string')
      : [];
  } catch {
    return [];
  }
}

/** Keeps the last few builds' notes on the phone so Dorothy can say what was added. */
async function rememberNotes(build: number, body: string): Promise<void> {
  const text = cleanReleaseNotes(body);
  if (!build || !text) return;
  const list = (await readNotes()).filter((n) => n.build !== build);
  list.push({ build, text });
  list.sort((a, b) => b.build - a.build);
  await AsyncStorage.setItem(NOTES_KEY, JSON.stringify(list.slice(0, 5)));
}

/** The release body for one build: GitHub first (public repo), else the company relay (latest only). null = offline. */
async function fetchNotesFor(build: number): Promise<string | null> {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/tags/${IS_V2 ? V2_TAG_PREFIX : 'build-'}${build}`, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (res.ok) {
      const d = await res.json();
      return typeof d?.body === 'string' ? d.body : '';
    }
  } catch {
    // offline or blocked: try the company relay below
  }
  // 회사 서버는 본앱 최신 릴리스만 알려 준다(v2 빌드 번호와 겹치므로 v2는 묻지 않는다).
  if (!IS_V2 && companyConfigured()) {
    try {
      const info = await checkUpdateViaCompany();
      if (info && info.build === build) return info.notes;
      if (info) return '';
    } catch {
      // fall through
    }
  }
  return null;
}

let whatsNewAsked = false;
/**
 * Once per installed build: what's new, ready to post in chat as Dorothy's message. null when it was
 * already shown, the notes say nothing useful, or the phone is offline (then it tries again next time).
 */
export async function whatsNewOnce(): Promise<string | null> {
  // Once per app run is enough (the chat screen can mount more than once); the stored build covers restarts.
  if (!CURRENT_BUILD || ALWAYS_LATEST || whatsNewAsked) return null;
  whatsNewAsked = true;
  const seen = Number(await AsyncStorage.getItem(SEEN_BUILD_KEY).catch(() => null)) || 0;
  if (seen >= CURRENT_BUILD) return null;
  const body = await fetchNotesFor(CURRENT_BUILD);
  if (body == null) return null;
  await AsyncStorage.setItem(SEEN_BUILD_KEY, String(CURRENT_BUILD)).catch(() => {});
  await rememberNotes(CURRENT_BUILD, body).catch(() => {});
  const text = cleanReleaseNotes(body);
  return text ? `🎉 새로 생긴 기능 (빌드 ${CURRENT_BUILD})\n${text}` : null;
}

/** The last few builds' notes for Dorothy's context, newest first ('' when none are known yet). */
export async function recentReleaseNotes(max = 3): Promise<string> {
  const list = (await readNotes()).slice(0, max);
  return list
    .map((n) => `[빌드 ${n.build}${isNewerBuild(n.build) ? ' · 아직 설치 안 함' : ALWAYS_LATEST ? ' · 컴퓨터판에 들어 있음' : ' · 설치됨'}]\n${n.text.slice(0, 500)}`)
    .join('\n');
}

/**
 * Download the APK (showing progress 0..1) and open Android's installer on it.
 * Android then shows its own "update 도로시?" confirmation — the same signing key means it
 * installs as an update over the existing app, keeping all data.
 */
export async function downloadAndInstall(url: string, onProgress?: (fraction: number) => void): Promise<void> {
  if (Platform.OS !== 'android') throw new Error('안드로이드에서만 앱 설치가 가능해요.');
  // 비공개 레포면 다운로드 직전에 회사 서버에서 새 서명 URL을 받아 온다(폰엔 토큰이 없다).
  const realUrl =
    url === COMPANY_SENTINEL ? await resolveUpdateUrlViaCompany() : url === COMPANY_SENTINEL_V2 ? await resolveUpdateUrlViaCompany('v2') : url;
  if (!realUrl) throw new Error('설치 파일 주소를 찾지 못했어요.');

  const target = `${FileSystem.cacheDirectory}dorothy-update.apk`;
  try {
    await FileSystem.deleteAsync(target, { idempotent: true });
  } catch {
    // a leftover file is fine; downloadResumable overwrites
  }

  const task = FileSystem.createDownloadResumable(realUrl, target, {}, (p) => {
    if (onProgress && p.totalBytesExpectedToWrite > 0) {
      onProgress(p.totalBytesWritten / p.totalBytesExpectedToWrite);
    }
  });
  const result = await task.downloadAsync();
  if (!result?.uri) throw new Error('다운로드에 실패했어요. 와이파이를 확인하고 다시 시도해 주세요.');

  // Android 7+ forbids file:// across apps; hand the installer a content:// URI from Expo's FileProvider.
  const contentUri = await FileSystem.getContentUriAsync(result.uri);
  await IntentLauncher.startActivityAsync('android.intent.action.INSTALL_PACKAGE', {
    data: contentUri,
    flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
  });
}
