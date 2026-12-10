// 8비트 효과음(사각파) WAV를 만든다: node scripts/make-sfx.mjs → assets/sounds/*.wav
// 외부 음원 없이 계산으로 만든 소리라 저작권 걱정이 없다. 소리를 바꾸려면 아래 음표만 고치고 다시 돌린다.
import { writeFileSync } from 'node:fs';

const RATE = 22050;
const note = (n) => 440 * 2 ** ((n - 69) / 12); // MIDI 번호 → 주파수

/** [MIDI 음, 길이(초)] 목록 → 8비트 PCM. 0 = 쉼표. 음마다 끝을 살짝 줄여(감쇠) '딸깍' 소리를 없앤다. */
function render(seq, vol = 0.22) {
  const out = [];
  for (const [n, dur] of seq) {
    const len = Math.round(RATE * dur);
    const f = n ? note(n) : 0;
    for (let i = 0; i < len; i++) {
      const env = Math.min(1, (len - i) / (RATE * 0.012)) * Math.min(1, i / (RATE * 0.002));
      const sq = f ? ((i * f) / RATE) % 1 < 0.5 ? 1 : -1 : 0;
      out.push(Math.round(128 + 127 * vol * env * sq));
    }
  }
  return Buffer.from(out);
}

function wav(pcm) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE, 28); h.writeUInt16LE(1, 32); h.writeUInt16LE(8, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

const SFX = {
  send: [[84, 0.04], [91, 0.06]], // 뿅(올라가는 두 음)
  receive: [[79, 0.05], [0, 0.02], [79, 0.05]], // 삑삑(대사 도착)
  done: [[72, 0.06], [76, 0.06], [79, 0.1]], // 도미솔(할 일 끝)
  levelup: [[72, 0.08], [76, 0.08], [79, 0.08], [84, 0.08], [0, 0.04], [79, 0.08], [84, 0.22]], // 빠밤빠밤~
};
for (const [name, seq] of Object.entries(SFX)) writeFileSync(`assets/sounds/${name}.wav`, wav(render(seq)));
console.log('made', Object.keys(SFX).join(', '));
