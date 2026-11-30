/**
 * 도로시가 직접 다른 화면(사진·파일 고르기, 공유 창, 카톡 공유, 전화·문자 앱, 지도)을 열었다가 돌아온 것인지.
 *
 * 안드로이드는 다른 앱 화면이 도로시를 덮기만 해도 앱이 '뒤로 갔다'고 알린다. '열면 바로 듣기'(VoiceLauncher)는
 * 3초 넘게 뒤에 있다가 돌아오면 새로 연 것으로 보고 마이크를 켰기 때문에, 사진을 고르고 돌아오면 마이크가 저절로
 * 켜졌다. 그래서 다른 화면을 열기 직전에 markExternalLaunch()로 적어 두고, 돌아왔을 때 그 뒤로 간 시점이
 * 적어 둔 뒤라면 자동 듣기를 건너뛴다.
 */

/** 적어 둔 것이 이보다 오래됐으면 무시한다(열려다 실패했거나, 한참 뒤 사장님이 직접 다시 연 경우). */
export const EXTERNAL_LAUNCH_WINDOW_MS = 60_000;

let launchedAt = 0;

/** 다른 앱 화면을 열기 직전에 부른다. */
export function markExternalLaunch(now: number = Date.now()): void {
  launchedAt = now;
}

/**
 * 앱이 backgroundAt에 뒤로 간 것이 방금 연 다른 화면 때문인지. 맞으면 표시를 지운다(한 번만 쓰인다).
 * backgroundAt이 0이면(뒤로 간 적 없음) false.
 */
export function wasExternalLaunch(backgroundAt: number): boolean {
  if (!launchedAt || !backgroundAt) return false;
  const hit = backgroundAt >= launchedAt - 1000 && backgroundAt - launchedAt <= EXTERNAL_LAUNCH_WINDOW_MS;
  launchedAt = 0;
  return hit;
}

/** 테스트용. */
export function _resetExternalLaunchForTests(): void {
  launchedAt = 0;
}
