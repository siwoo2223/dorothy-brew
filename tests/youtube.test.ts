// 2026-12-13 #260 유튜브 링크 읽기.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { captionText, parsePlayer, pickTrack, youtubeId } from '../src/lib/youtube';

describe('youtubeId', () => {
  it('reads short, watch, shorts and embed links', () => {
    assert.equal(youtubeId('https://youtu.be/kB4hZ7z37sQ?si=h9tfaBFpbx2Mvi7G'), 'kB4hZ7z37sQ');
    assert.equal(youtubeId('https://www.youtube.com/watch?v=kB4hZ7z37sQ&t=30'), 'kB4hZ7z37sQ');
    assert.equal(youtubeId('https://m.youtube.com/shorts/kB4hZ7z37sQ'), 'kB4hZ7z37sQ');
    assert.equal(youtubeId('https://www.youtube.com/embed/kB4hZ7z37sQ'), 'kB4hZ7z37sQ');
  });
  it('rejects other sites and bad ids', () => {
    assert.equal(youtubeId('https://example.com/watch?v=kB4hZ7z37sQ'), null);
    assert.equal(youtubeId('https://youtu.be/short'), null);
    assert.equal(youtubeId('javascript:alert(1)'), null);
    assert.equal(youtubeId(''), null);
  });
});

const page = (player: object) => `<html><script>var ytInitialPlayerResponse = ${JSON.stringify(player)};var meta = {};</script></html>`;

describe('parsePlayer', () => {
  it('reads details and caption tracks', () => {
    const info = parsePlayer(
      page({
        playabilityStatus: { status: 'OK' },
        videoDetails: { title: '제목 {괄호} "따옴표"', author: '채널', lengthSeconds: '754', shortDescription: '설명' },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              { baseUrl: 'https://www.youtube.com/api/timedtext?v=x&lang=en', languageCode: 'en', name: { simpleText: 'English' } },
              { baseUrl: 'https://www.youtube.com/api/timedtext?v=x&lang=ko&kind=asr', languageCode: 'ko', kind: 'asr', name: { runs: [{ text: '한국어 (자동 생성됨)' }] } },
            ],
          },
        },
      }),
    );
    assert.equal(info.ok, true);
    assert.equal(info.title, '제목 {괄호} "따옴표"');
    assert.equal(info.seconds, 754);
    assert.equal(info.tracks.length, 2);
    assert.equal(pickTrack(info.tracks)?.lang, 'ko');
  });
  it('gives the reason when a video cannot play', () => {
    const info = parsePlayer(page({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: '연령 제한 영상' }, videoDetails: { title: 'x' } }));
    assert.equal(info.ok, false);
    assert.equal(info.reason, '연령 제한 영상');
  });
  it('says so when the page has no player data', () => {
    assert.match(parsePlayer('<html>consent</html>').reason, /찾지 못했/);
  });
});

describe('pickTrack', () => {
  const t = (lang: string, auto: boolean) => ({ baseUrl: 'https://a', lang, name: lang, auto });
  it('prefers human Korean, then auto Korean, then English', () => {
    assert.deepEqual(pickTrack([t('en', false), t('ko', true), t('ko', false)]), t('ko', false));
    assert.deepEqual(pickTrack([t('en', true), t('en', false)]), t('en', false));
    assert.deepEqual(pickTrack([t('ja', true)]), t('ja', true));
    assert.equal(pickTrack([]), null);
  });
});

describe('captionText', () => {
  it('reads json3', () => {
    const body = JSON.stringify({ events: [{ segs: [{ utf8: '안녕 ' }, { utf8: '하세요' }] }, { tStartMs: 1 }, { segs: [{ utf8: '\n다음' }] }] });
    assert.equal(captionText(body), '안녕 하세요 다음');
  });
  it('reads xml and decodes entities', () => {
    assert.equal(captionText('<transcript><text start="0">A &amp; B</text><text start="1">it&#39;s</text></transcript>'), "A & B it's");
  });
  it('returns empty for empty or broken bodies', () => {
    assert.equal(captionText(''), '');
    assert.equal(captionText('{broken'), '');
  });
});
