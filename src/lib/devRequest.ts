// '개발 요청': 사장님이 도로시 안에서 "이거 고쳐줘"라고 하면 GitHub(siwoo2223/dorothy-brew)에 이슈로 올리고
// (라벨 dorothy-request), AI 개발자(.github/workflows/claude-dev-request.yml 의 Claude)가 고쳐 PR을 연다.
// 병합은 사장님이 직접 한다. 여기서는 토큰 보관·연결 테스트·요청 만들기/보내기·'내 요청' 상태 읽기를 맡는다.
//
// 보안: 토큰은 이 기기의 보안 저장소(SecureStore)에만 있고, 오류 기록·채팅·백업 어디에도 넣지 않는다.
// 보내기는 언제나 사장님이 확인 카드의 [요청 보내기]를 누른 뒤에만 한다(이 파일은 스스로 보내지 않는다).
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import {
  DEV_LABEL,
  DEV_REPO,
  DEV_REPO_OWNER,
  RETRY_COMMENT,
  brainLabel,
  buildRows,
  linkPulls,
  mainBuilds,
  requestAppendix,
  requestBody,
  requestText,
  requestTitle,
  shippedBuild,
  statusLines,
  type DevRequestRow,
  type GhIssue,
  type GhPull,
  type GhRelease,
} from './devRequestLogic';
import { logError, readErrorLog } from './errorLog';
import { LAYOUT } from './layout';
import { CURRENT_BUILD } from './update';

export type { DevRequestRow } from './devRequestLogic';

const TOKEN_KEY = 'dorothy.devGithubToken';
const CACHE_KEY = 'dorothy.devRequests';
const SHIPPED_KEY = 'dorothy.devShipped';
const API = 'https://api.github.com';

// ---------- 토큰 ----------

let tokenCache: string | null = null;
/** 'dorothy-request' 라벨이 저장소에 있는지 이번 실행에서 확인했는지(토큰을 바꾸면 다시 확인). */
let labelReady = false;

async function readToken(): Promise<string> {
  if (tokenCache !== null) return tokenCache;
  try {
    const v = Platform.OS === 'web' ? await AsyncStorage.getItem(TOKEN_KEY) : await SecureStore.getItemAsync(TOKEN_KEY);
    tokenCache = (v ?? '').trim();
  } catch {
    tokenCache = '';
  }
  return tokenCache;
}

/** 토큰 저장(빈 값이면 지움). 화면에 다시 보여 주지 않는다 — 끝 4자리만. */
export async function setDevToken(value: string): Promise<void> {
  const v = value.trim();
  tokenCache = v;
  labelReady = false;
  if (Platform.OS === 'web') {
    if (v) await AsyncStorage.setItem(TOKEN_KEY, v);
    else await AsyncStorage.removeItem(TOKEN_KEY);
  } else if (v) await SecureStore.setItemAsync(TOKEN_KEY, v);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}

export async function devTokenHint(): Promise<string> {
  const t = await readToken();
  return t ? t.slice(-4) : '';
}

export async function devConnected(): Promise<boolean> {
  return !!(await readToken());
}

// ---------- GitHub 호출 ----------

type GhInit = { method?: string; body?: unknown; auth?: boolean };

/** 15초 제한의 GitHub 요청. auth=false 면 토큰 없이(공개 저장소 읽기). 토큰은 헤더로만 가고 어디에도 기록되지 않는다. */
async function gh(path: string, init: GhInit = {}): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (init.auth !== false) {
    const token = await readToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    return await fetch(`${API}${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
    });
  } catch {
    throw new Error('GitHub에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.');
  } finally {
    clearTimeout(timer);
  }
}

/** 실패한 응답을 사장님이 알아들을 한국어 한 줄로. */
function explain(res: Response, what: string): string {
  if (res.status === 401) return `${what} 실패 — 토큰이 맞지 않거나 만료됐어요. 설정 → 🛠️ 개발 요청 연결에서 새 토큰을 넣어 주세요.`;
  if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') return `${what} 실패 — GitHub 요청이 잠깐 너무 많았어요. 몇 분 뒤 다시 해 주세요.`;
  if (res.status === 403) return `${what} 실패 — 토큰 권한이 모자라요(Issues 읽기/쓰기 · Pull requests 읽기 필요). 설정 → 🛠️ 개발 요청 연결에서 토큰의 Issues를 "Read and write"로 바꿔 주세요.`;
  if (res.status === 404) return `${what} 실패 — 저장소를 찾지 못했어요. 토큰에 dorothy-brew 저장소가 선택됐는지 확인해 주세요.`;
  if (res.status === 410) return `${what} 실패 — 저장소의 Issues 기능이 꺼져 있어요.`;
  return `${what} 실패 (GitHub ${res.status})`;
}

async function jsonOf<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/** 'dorothy-request' 라벨이 저장소에 있게 한다(없으면 만든다). 앱이 켜진 동안 한 번만. */
async function ensureLabel(): Promise<void> {
  if (labelReady) return;
  const res = await gh(`/repos/${DEV_REPO}/labels/${encodeURIComponent(DEV_LABEL)}`);
  if (res.ok) {
    labelReady = true;
    return;
  }
  if (res.status !== 404) throw new Error(explain(res, '라벨 확인'));
  const made = await gh(`/repos/${DEV_REPO}/labels`, {
    method: 'POST',
    body: { name: DEV_LABEL, color: 'BE5D3E', description: '도로시 앱에서 온 개발 요청 (AI 개발자가 작업)' },
  });
  // 422 = 그사이 누가 만들었음(이미 있음).
  if (!made.ok && made.status !== 422) throw new Error(explain(made, '라벨 만들기'));
  labelReady = true;
}

// ---------- 연결 테스트 ----------

export type DevTestResult = { ok: boolean; lines: string[]; isPublic?: boolean };

/**
 * 설정의 [연결 테스트]: 토큰 주인, 저장소 접근, 이슈 쓰기(라벨 확인·만들기), PR 읽기를 차례로 본다.
 * 이슈 쓰기는 'dorothy-request' 라벨 설명을 같은 값으로 다시 저장해 확인한다(새 이슈는 만들지 않음).
 */
export async function testDevConnection(): Promise<DevTestResult> {
  const lines: string[] = [];
  if (!(await readToken())) return { ok: false, lines: ['토큰이 아직 없어요. 먼저 토큰을 저장해 주세요.'] };
  let ok = true;

  const me = await gh('/user');
  if (!me.ok) return { ok: false, lines: [explain(me, '토큰 확인')] };
  const login = String((await jsonOf<{ login?: string }>(me))?.login ?? '');
  lines.push(`✅ 토큰 확인 (${login || '계정'})`);
  if (login && login.toLowerCase() !== DEV_REPO_OWNER.toLowerCase()) {
    ok = false;
    lines.push(`⚠️ 저장소 주인(${DEV_REPO_OWNER}) 계정의 토큰이어야 AI 개발자가 일을 시작해요.`);
  }

  const repo = await gh(`/repos/${DEV_REPO}`);
  if (!repo.ok) return { ok: false, lines: [...lines, explain(repo, '저장소 확인')] };
  const repoInfo = await jsonOf<{ private?: boolean; has_issues?: boolean }>(repo);
  const isPublic = repoInfo?.private === false;
  lines.push(`✅ 저장소 dorothy-brew${isPublic ? ' (공개 — 요청 글은 누구나 볼 수 있어요)' : ''}`);
  if (repoInfo?.has_issues === false) {
    ok = false;
    lines.push('⚠️ 저장소의 Issues 기능이 꺼져 있어요(저장소 Settings → Features → Issues).');
  }

  try {
    labelReady = false;
    await ensureLabel();
    const touch = await gh(`/repos/${DEV_REPO}/labels/${encodeURIComponent(DEV_LABEL)}`, {
      method: 'PATCH',
      body: { color: 'BE5D3E', description: '도로시 앱에서 온 개발 요청 (AI 개발자가 작업)' },
    });
    if (touch.ok) lines.push('✅ 요청 쓰기 (Issues 읽기/쓰기)');
    else {
      ok = false;
      lines.push(touch.status === 403 ? '⚠️ Issues 쓰기 권한이 없어요 — 토큰에서 Issues를 "Read and write"로.' : explain(touch, '요청 쓰기 확인'));
    }
  } catch (e) {
    ok = false;
    lines.push(e instanceof Error ? e.message : '요청 쓰기 확인 실패');
  }

  const pulls = await gh(`/repos/${DEV_REPO}/pulls?per_page=1&state=all`);
  if (pulls.ok) lines.push('✅ 진행 상황 읽기 (Pull requests 읽기)');
  else {
    ok = false;
    lines.push(pulls.status === 403 ? '⚠️ Pull requests 읽기 권한이 없어요 — 토큰에서 Pull requests를 "Read-only" 이상으로.' : explain(pulls, 'PR 읽기 확인'));
  }
  return { ok, lines, isPublic };
}

// ---------- 요청 만들기 · 보내기 ----------

export type DevDraft = { title: string; text: string; appendix: string; appendixNote: string };

/** 채팅·건의 화면 공통: 사장님 말 → 확인 카드에 띄울 초안(아직 아무 데도 안 보냄). */
export async function draftDevRequest(input: {
  title?: string | null;
  what: string;
  where?: string | null;
  example?: string | null;
  photoNotes?: string | null;
  photos?: number;
  model?: string;
  /** 가릴 거래처·사람 이름(publicNames(state)). 소스에는 이름을 적지 않는다. */
  names?: readonly string[];
}): Promise<DevDraft | null> {
  const names = input.names ?? [];
  const text = requestText({ what: input.what, where: input.where, example: input.example, photoNotes: input.photoNotes }, names);
  if (!text.trim()) return null;
  const errors = await readErrorLog().catch(() => []);
  const errLines = errors.slice(-10).map((e) => `${String(e.at ?? '').slice(0, 16).replace('T', ' ')} ${e.where}: ${e.message}`);
  const { markdown, note } = requestAppendix(
    {
      build: CURRENT_BUILD,
      layout: LAYOUT,
      device: `${Platform.OS === 'ios' ? 'iOS' : Platform.OS === 'android' ? 'Android' : Platform.OS} ${String(Platform.Version ?? '')}`.trim(),
      brain: brainLabel(input.model),
      photos: input.photos ?? 0,
    },
    errLines,
  );
  return { title: requestTitle(input.title, input.what, names), text, appendix: markdown, appendixNote: note };
}

type SentRecord = { number: number; title: string; url: string; createdAt: string };

/**
 * 확인 카드의 [요청 보내기]를 누른 뒤에만 부른다: GitHub 이슈를 만들고 'dorothy-request' 라벨을 붙인다
 * (라벨이 붙는 순간 AI 개발자 작업이 시작됨). 실패하면 한국어 이유로 throw.
 */
export async function sendDevRequest(title: string, body: string): Promise<{ number: number; url: string }> {
  if (!(await readToken())) {
    throw new Error('개발 요청 연결이 아직 안 돼 있어요. 설정 → 🛠️ 개발 요청 연결에서 GitHub 토큰을 넣어 주세요. (아직 보내지 않았어요)');
  }
  // 라벨 확인·만들기가 막혀도(토큰에 라벨 권한 없음) 요청 자체는 올린다 — 라벨은 아래에서 한 번 더 붙여 본다.
  await ensureLabel().catch((e) => logError('devRequest.ensureLabel', e instanceof Error ? e.message : String(e)));
  const res = await gh(`/repos/${DEV_REPO}/issues`, { method: 'POST', body: { title, body, labels: [DEV_LABEL] } });
  if (!res.ok) throw new Error(explain(res, '요청 보내기'));
  const j = await jsonOf<GhIssue>(res);
  if (!j || typeof j.number !== 'number') throw new Error('요청은 보냈는데 번호를 받지 못했어요. 내 요청 목록에서 확인해 주세요.');
  // 권한이 모자라면 GitHub이 라벨을 조용히 빼고 만든다 — 그러면 AI 작업이 안 시작되니 한 번 더 붙여 본다.
  const hasLabel = (j.labels ?? []).some((l) => (typeof l === 'string' ? l : l?.name) === DEV_LABEL);
  if (!hasLabel) {
    const add = await gh(`/repos/${DEV_REPO}/issues/${j.number}/labels`, { method: 'POST', body: { labels: [DEV_LABEL] } });
    if (!add.ok) logError('devRequest.label', `라벨 붙이기 실패 (GitHub ${add.status})`);
  }
  const rec: SentRecord = { number: j.number, title, url: j.html_url, createdAt: j.created_at ?? new Date().toISOString() };
  await rememberSent(rec).catch(() => {});
  return { number: j.number, url: j.html_url };
}

/**
 * 확인 카드의 글(사장님이 [고치기]로 고쳤을 수 있음)을 보내기 직전에 한 번 더 가리고 보낸다 — 채팅·건의 화면 공통.
 * 공개 저장소라 키·토큰·금액·거래처 이름(names)은 여기서 꼭 가려진다.
 */
export async function sendDevDraft(
  a: { title: string; text: string; appendix: string },
  names: readonly string[] = [],
): Promise<{ number: number; url: string }> {
  return sendDevRequest(requestTitle(a.title, a.text, names), requestBody(a.text, a.appendix, names));
}

/** '다시 시도': 요청에 '@claude' 댓글을 달아 AI 작업을 다시 시작한다(사장님이 버튼을 눌렀을 때만). */
export async function retryDevRequest(number: number): Promise<void> {
  const res = await gh(`/repos/${DEV_REPO}/issues/${number}/comments`, { method: 'POST', body: { body: RETRY_COMMENT } });
  if (!res.ok) throw new Error(explain(res, '다시 시도'));
}

// ---------- '내 요청' 상태 ----------

type Cache = { at: string; rows: DevRequestRow[] };

async function rememberSent(rec: SentRecord): Promise<void> {
  const cur = await cachedDevRequests();
  const rows = (cur?.rows ?? []).filter((r) => r.number !== rec.number);
  rows.unshift({ number: rec.number, title: rec.title, url: rec.url, createdAt: rec.createdAt, status: { key: 'received', label: '접수됨' } });
  await AsyncStorage.setItem(CACHE_KEY, JSON.stringify({ at: cur?.at ?? new Date().toISOString(), rows: rows.slice(0, 40) }));
}

/** 마지막으로 받아 둔 목록(인터넷이 없어도 바로 보이게). 없으면 null. */
export async function cachedDevRequests(): Promise<Cache | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    const j = raw ? (JSON.parse(raw) as Cache) : null;
    return j && Array.isArray(j.rows) ? j : null;
  } catch {
    return null;
  }
}

async function readShipped(): Promise<Record<string, number>> {
  try {
    const raw = await AsyncStorage.getItem(SHIPPED_KEY);
    const j = raw ? JSON.parse(raw) : {};
    return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** 공개 저장소면 토큰 없이 읽고, 막히면(비공개) 토큰으로 한 번 더. 실패하면 null. */
async function readPublicFirst<T>(path: string): Promise<T | null> {
  try {
    let res = await gh(path, { auth: false });
    if ((res.status === 404 || res.status === 403 || res.status === 401) && (await readToken())) res = await gh(path);
    return res.ok ? await jsonOf<T>(res) : null;
  } catch {
    return null;
  }
}

/** 병합 커밋으로 돈 Android APK 빌드의 번호(= 빌드 번호). 모르면 null. */
async function buildRunOf(sha: string): Promise<number | null> {
  const j = await readPublicFirst<{ workflow_runs?: { path?: string; name?: string; run_number?: number; head_branch?: string }[] }>(
    `/repos/${DEV_REPO}/actions/runs?head_sha=${encodeURIComponent(sha)}&event=push&per_page=20`,
  );
  const runs = (j?.workflow_runs ?? []).filter(
    (r) => (r.path === '.github/workflows/android-apk.yml' || r.name === 'Android APK') && (r.head_branch ?? 'main') === 'main',
  );
  const nums = runs.map((r) => Number(r.run_number) || 0).filter((n) => n > 0);
  return nums.length ? Math.min(...nums) : null;
}

/**
 * '내 요청' 목록을 GitHub에서 새로 받아 온다: 요청(이슈) → 연결된 PR → 병합됐으면 그게 들어간 빌드.
 * 받아 온 결과는 기기에 저장해 다음에 바로 보이게 한다. 실패하면 한국어 이유로 throw.
 */
export async function fetchDevRequests(): Promise<DevRequestRow[]> {
  if (!(await readToken())) throw new Error('개발 요청 연결이 아직 안 돼 있어요. 설정 → 🛠️ 개발 요청 연결에서 GitHub 토큰을 넣어 주세요.');
  const res = await gh(`/repos/${DEV_REPO}/issues?labels=${encodeURIComponent(DEV_LABEL)}&state=all&per_page=30&sort=created&direction=desc`);
  if (!res.ok) throw new Error(explain(res, '내 요청 불러오기'));
  const issues = (await jsonOf<GhIssue[]>(res)) ?? [];

  // PR을 못 읽어도(권한 없음 등) 요청 목록은 보여 준다 — 상태만 덜 자세해진다.
  let pulls: GhPull[] = [];
  try {
    const pr = await gh(`/repos/${DEV_REPO}/pulls?state=all&per_page=50&sort=created&direction=desc`);
    if (pr.ok) pulls = (await jsonOf<GhPull[]>(pr)) ?? [];
    else logError('devRequest.pulls', `PR 목록 실패 (GitHub ${pr.status})`);
  } catch (e) {
    logError('devRequest.pulls', e);
  }

  // 병합된 PR이 어느 빌드에 들어갔는지: 한 번 확인한 건 기기에 기억해 다시 묻지 않는다.
  const shipped = await readShipped();
  const builds = new Map<number, number>();
  const issueNums = new Set(issues.filter((i) => !i.pull_request).map((i) => i.number));
  const merged = [...linkPulls(pulls).entries()].filter(([n, p]) => issueNums.has(n) && !!p.merged_at).map(([, p]) => p);
  const unknown = merged.filter((p) => !shipped[String(p.number)]);
  let changed = false;
  if (unknown.length) {
    const releases = (await readPublicFirst<GhRelease[]>(`/repos/${DEV_REPO}/releases?per_page=40`)) ?? [];
    const list = mainBuilds(releases);
    if (list.length) {
      for (const p of unknown.slice(0, 6)) {
        let b = shippedBuild(p.number, list, null);
        if (!b && p.merge_commit_sha) b = shippedBuild(p.number, list, await buildRunOf(p.merge_commit_sha));
        if (b) {
          shipped[String(p.number)] = b;
          changed = true;
        }
      }
    }
  }
  for (const p of merged) if (shipped[String(p.number)]) builds.set(p.number, shipped[String(p.number)]);
  if (changed) await AsyncStorage.setItem(SHIPPED_KEY, JSON.stringify(shipped)).catch(() => {});

  const rows = buildRows(issues, pulls, builds, CURRENT_BUILD);
  await AsyncStorage.setItem(CACHE_KEY, JSON.stringify({ at: new Date().toISOString(), rows: rows.slice(0, 40) })).catch(() => {});
  return rows;
}

/** 채팅 도구 dev_request_status 의 결과(짧은 목록). 인터넷이 없으면 마지막으로 받아 둔 것. */
export async function devRequestStatusText(): Promise<string> {
  if (!(await readToken())) return '개발 요청 연결이 아직 안 돼 있어요(설정 → 🛠️ 개발 요청 연결에서 GitHub 토큰을 넣으면 볼 수 있어요).';
  try {
    const rows = await fetchDevRequests();
    return `지금 앱: ${CURRENT_BUILD ? `빌드 ${CURRENT_BUILD}` : '개발판'}\n${statusLines(rows)}`;
  } catch (e) {
    const cached = await cachedDevRequests();
    const why = e instanceof Error ? e.message : '불러오기 실패';
    return cached?.rows.length ? `${why}\n마지막으로 확인한 것(${cached.at.slice(0, 16).replace('T', ' ')}):\n${statusLines(cached.rows)}` : why;
  }
}

/** 상태별 색 고르기용(화면). */
export const STATUS_TONE: Record<string, 'good' | 'warn' | 'busy' | 'plain'> = {
  shipped: 'good',
  review: 'busy',
  working: 'busy',
  merged: 'busy',
  needsKey: 'warn',
  failed: 'warn',
  noChange: 'warn',
  received: 'plain',
  closed: 'plain',
};
