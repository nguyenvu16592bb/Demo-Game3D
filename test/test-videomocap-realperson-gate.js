// test-videomocap-realperson-gate.js — hồi quy cho cổng chặn chibi/vẽ
// ("ảo giác im lặng"). VIDEOMOCAP-ALLPAGES 2026-12-01.
// MediaPipe trả landmark trên video VẼ mà KHÔNG báo NO_POSE: c226 (chibi vẽ
// đứng nghiêng) audit 0 cờ nhưng xương ảo; 0d62 (chibi vẽ múa gậy) 27 cờ.
// Cổng (js/videomocap-utils.js assessRealPerson + computeRealPersonStats,
// nối vào landmarksToClip) kết hợp presence + đường hông + nghiêng hông +
// nghiêng vai (+ tỉ lệ frame cờ khớp khi có audit).
// Ngưỡng hiệu chuẩn từ số đo thật (extract/summary.json + hip_tilt.json):
//   thật: presence 0,996–0,999 (full) / 0,830 (lite) · hông 0,206–0,234 m
//     · hipRatio 0,169–0,171 · nghiêng hông 1,3–4,0° · nghiêng vai 1,5–3,7°
//     · cờ khớp 0–0,067. c226: 0,884 · 0,168 m · 0,138 · 18,2° · 28,0°.
//     0d62: 0,914 · 0,223 m · 0,198 · 3,4° · 2,4° · cờ 27/96 = 0,28.
// HIỆU CHỈNH fix2 (team1, 2026-12-03 — Lỗi 2: dương tính giả múa gậy):
//   hipLineLen fail 0,185 -> 0,120 / warn 0,195 -> 0,135;
//   hipRatio fail 0,150 -> 0,100 / warn 0,158 -> 0,110.
//   Lý do: model lite trong trình duyệt đo hông THẤP HƠN NHIỀU trên cùng
//   video thật (múa gậy 4e8b: full 0,234 · Python lite 0,215 · trình
//   duyệt lite 0,199–0,200 · chạy đủ trang 101 frame 0,140 m / ratio
//   0,115); đường hông và hipRatio là CÙNG một phép đo nên đếm thành
//   2 fail là đếm trùng. Ngưỡng mới chứa cả 2 video thật ở mọi cách đo;
//   c226 VẪN not-real nhờ 2 fail nghiêng hông/vai (18,2°/28,0°).
//   hipRatio của múa gậy chạy đủ trang (0,115) THẤP HƠN c226 (0,138)
//   nên tín hiệu này chỉ còn chặn trường hợp cực đoan (< 0,100).
// Kỳ vọng: 6 video thật → real (kể cả bản lite presence 0,830);
// c226 → not-real (chặn xuất) cả full lẫn lite; 0d62 → suspect (cảnh báo)
// khi có tỉ lệ cờ khớp, real khi không có (chỉ 1 warn: presence).
// Fixtures: test-videomocap-realperson-gate.fixtures.json — landmark thô
// lấy mẫu 1/6 frame từ extract/*/landmarks_raw.npz (builder 1) + object
// stats trung vị builder 1 cho 4 video không còn landmark thô.
// Run: node test/test-videomocap-realperson-gate.js — writes test-videomocap-realperson-gate.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REAL_PERSON_GATE, computeRealPersonStats, assessRealPerson,
} from '../js/videomocap-utils.js';
import { landmarksToClip, mediapipeToCharacterSpace } from '../js/mediapipe-map.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'test-videomocap-realperson-gate.json');
const FIX = JSON.parse(fs.readFileSync(path.join(DIR, 'test-videomocap-realperson-gate.fixtures.json'), 'utf8'));

let pass = 0, fail = 0;
const results = {};
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  results[name] = cond ? 'PASS' : `FAIL${detail ? ' — ' + detail : ''}`;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const near = (a, b, eps) => Math.abs(a - b) <= eps;

// ---------- 1. computeRealPersonStats khớp số builder 1 (landmark thô) ----------
const EXPECTED = {
  monster_0d09: { presence: 0.998, hipLineLenM: 0.206, hipRatio: 0.169, hipTiltDeg: 1.5, shoulderTiltDeg: 3.7 },
  chibi_0d62: { presence: 0.914, hipLineLenM: 0.223, hipRatio: 0.198, hipTiltDeg: 3.4, shoulderTiltDeg: 2.4 },
  staff_4e8b: { presence: 0.999, hipLineLenM: 0.234, hipRatio: 0.171, hipTiltDeg: 2.7, shoulderTiltDeg: 3.6 },
  c226: { presence: 0.884, hipLineLenM: 0.168, hipRatio: 0.138, hipTiltDeg: 18.2, shoulderTiltDeg: 28.0 },
};
const statsById = {};
for (const [id, frames] of Object.entries(FIX.frames)) {
  const s = computeRealPersonStats(frames);
  statsById[id] = s;
  const e = EXPECTED[id];
  // Dung sai nới cho nghiêng vai/hông (±1,5°): fixture chỉ lấy 1/6 frame
  // nên trung vị lệch nhẹ so với toàn bộ frame (0d62: vai 3,6° mẫu vs
  // 2,4° đủ frame); presence lấy trung bình nên khớp trong ±0,02.
  check(`${id}: stats khớp builder 1 (presence/hông/ratio/nghiêng)`,
    s && near(s.presence, e.presence, 0.02) && near(s.hipLineLenM, e.hipLineLenM, 0.01)
    && near(s.hipRatio, e.hipRatio, 0.01) && near(s.hipTiltDeg, e.hipTiltDeg, 1.5)
    && near(s.shoulderTiltDeg, e.shoulderTiltDeg, 1.5),
    JSON.stringify(s));
}

// ---------- 2. verdict trên 4 video có landmark thô ----------
const FLAG_RATE = { monster_0d09: 0, chibi_0d62: 27 / 96, staff_4e8b: 8 / 240, c226: 0 };
check('monster_0d09 (người thật mặc đồ quái vật) -> real',
  assessRealPerson(statsById.monster_0d09, { jointFlagRate: 0 }).verdict === 'real');
check('staff_4e8b (người thật múa gậy) -> real',
  assessRealPerson(statsById.staff_4e8b, { jointFlagRate: 8 / 240 }).verdict === 'real');
check('c226 (chibi vẽ đứng nghiêng) -> not-real, chặn xuất',
  (() => { const r = assessRealPerson(statsById.c226, { jointFlagRate: 0 }); return r.verdict === 'not-real' && r.blockExport && r.fails >= 2; })(),
  JSON.stringify(assessRealPerson(statsById.c226, { jointFlagRate: 0 })));
check('0d62 (chibi vẽ múa gậy) + cờ khớp 0,28 -> suspect, chỉ cảnh báo',
  (() => { const r = assessRealPerson(statsById.chibi_0d62, { jointFlagRate: 27 / 96 }); return r.verdict === 'suspect' && !r.blockExport && r.warnExport; })(),
  JSON.stringify(assessRealPerson(statsById.chibi_0d62, { jointFlagRate: 27 / 96 })));
check('0d62 không có tỉ lệ cờ khớp -> real (chỉ 1 warn presence) — ghi rõ giới hạn',
  assessRealPerson(statsById.chibi_0d62).verdict === 'real');

// ---------- 3. verdict trên stats trung vị builder 1 (4 video thật còn lại) ----------
for (const id of ['monk_ba13', 'walk_a707', 'attack_5a42', 'idle_6d61']) {
  const st = FIX.stats[id];
  check(`${id} (người thật, stats builder 1) -> real`,
    assessRealPerson(st, { jointFlagRate: st.jointFlagRate }).verdict === 'real',
    JSON.stringify(assessRealPerson(st, { jointFlagRate: st.jointFlagRate })));
}

// ---------- 4. bản lite trình duyệt: presence thấp không được chặn nhầm ----------
check('walk a707 lite (presence 0,830) -> real, chỉ 1 warn',
  (() => { const r = assessRealPerson(FIX.stats.walk_a707_lite, { jointFlagRate: 0 }); return r.verdict === 'real' && r.warns === 1; })(),
  JSON.stringify(assessRealPerson(FIX.stats.walk_a707_lite, { jointFlagRate: 0 })));
check('c226 lite (presence 0,531) -> not-real, chặn xuất',
  assessRealPerson(FIX.stats.c226_lite, { jointFlagRate: 0 }).verdict === 'not-real');

// ---------- 5. landmarksToClip nối cổng: clip mang verdict + cảnh báo ----------
// (frames đã ở không gian MediaPipe; đổi sang character space như capture làm.)
const c226clip = landmarksToClip(
  FIX.frames.c226.map((f) => ({ ...f, world: mediapipeToCharacterSpace(f.world) })),
  { id: 'x-c226', name: 'c226', fps: 24, source: 'video', jointFlagRate: 0 });
check('landmarksToClip c226: realPersonGate not-real + warning real-person-gate',
  c226clip.realPersonGate && c226clip.realPersonGate.verdict === 'not-real'
  && c226clip.realPersonGate.blockExport
  && c226clip.warnings.some((w) => w.code === 'real-person-gate'),
  JSON.stringify(c226clip.realPersonGate));
const staffClip = landmarksToClip(
  FIX.frames.staff_4e8b.map((f) => ({ ...f, world: mediapipeToCharacterSpace(f.world) })),
  { id: 'x-staff', name: 'staff', fps: 24, source: 'video', jointFlagRate: 8 / 240 });
check('landmarksToClip staff 4e8b: realPersonGate real, không warning cổng',
  staffClip.realPersonGate && staffClip.realPersonGate.verdict === 'real'
  && !staffClip.warnings.some((w) => w.code === 'real-person-gate'));
const d62clip = landmarksToClip(
  FIX.frames.chibi_0d62.map((f) => ({ ...f, world: mediapipeToCharacterSpace(f.world) })),
  { id: 'x-0d62', name: '0d62', fps: 24, source: 'video', jointFlagRate: 27 / 96 });
check('landmarksToClip 0d62 + cờ khớp: suspect, không chặn xuất',
  d62clip.realPersonGate && d62clip.realPersonGate.verdict === 'suspect'
  && !d62clip.realPersonGate.blockExport && d62clip.realPersonGate.warnExport);

// ---------- 6. biên + trường hợp thiếu dữ liệu ----------
check('stats null -> unknown, không chặn',
  (() => { const r = assessRealPerson(null); return r.verdict === 'unknown' && !r.blockExport; })());
check('computeRealPersonStats < 2 frame -> null',
  computeRealPersonStats([]) === null && computeRealPersonStats([FIX.frames.c226[0]]) === null);
check('ngưỡng: presence đúng 0,95 / hông đúng 0,195 m không warn (so sánh <, không <=)',
  (() => {
    const r = assessRealPerson({
      presence: 0.95, hipLineLenM: 0.195, hipRatio: 0.158, hipTiltDeg: 8, shoulderTiltDeg: 10,
    });
    return r.verdict === 'real' && r.warns === 0;
  })());
check('1 fail đơn lẻ (chỉ nghiêng hông 20°) -> suspect, không chặn',
  (() => {
    const r = assessRealPerson({
      presence: 0.997, hipLineLenM: 0.22, hipRatio: 0.17, hipTiltDeg: 20, shoulderTiltDeg: 3,
    });
    return r.verdict === 'suspect' && !r.blockExport;
  })());
check('hằng ngưỡng khớp số đã công bố (fix2: hông 0,120/0,135 · ratio 0,100/0,110)',
  REAL_PERSON_GATE.presenceFail === 0.70 && REAL_PERSON_GATE.hipLineLenFailM === 0.120
  && REAL_PERSON_GATE.hipLineLenWarnM === 0.135 && REAL_PERSON_GATE.hipRatioFail === 0.100
  && REAL_PERSON_GATE.hipRatioWarn === 0.110
  && REAL_PERSON_GATE.hipTiltFailDeg === 12 && REAL_PERSON_GATE.shoulderTiltFailDeg === 15
  && REAL_PERSON_GATE.jointFlagRateWarn === 0.15);

// ---------- 7. hồi quy fix2 — Lỗi 2: múa gậy 4e8b phải QUA cổng ----------
// Số đo chạy đủ trang (verify vid2-diag, 101 frame @10fps lite GPU) —
// ĐÃ TÁI HIỆN Y HỆT bằng page re-run team1 (101 frame, 1001 s):
// presence 0,967 · hip 0,140 · height 1,217 (suy ra) · ratio 0,115 ·
// nghiêng hông 2,3° · nghiêng vai 3,9° · verdict cũ not-real (2 fail).
// jointFlagRate 0,27 là giữa khoảng warn (sau solve cổng báo
// warn:joint-flags, tức 0,15–0,35).
const STAFF_VERIFY = {
  frames: 101, presence: 0.967, hipLineLenM: 0.140, heightM: 1.217,
  hipRatio: 0.115, hipTiltDeg: 2.3, shoulderTiltDeg: 3.9,
};
check('fix2: múa gậy 4e8b chạy đủ trang (hip 0,140 / ratio 0,115) -> real, không chặn',
  (() => { const r = assessRealPerson(STAFF_VERIFY, { jointFlagRate: 0.27 }); return r.verdict === 'real' && !r.blockExport; })(),
  JSON.stringify(assessRealPerson(STAFF_VERIFY, { jointFlagRate: 0.27 })));
check('fix2: múa gậy 4e8b lúc trích (chưa có cờ khớp) -> real, 0 fail',
  (() => { const r = assessRealPerson(STAFF_VERIFY); return r.verdict === 'real' && r.fails === 0 && r.warns === 0; })(),
  JSON.stringify(assessRealPerson(STAFF_VERIFY)));
// Số đo probe trình duyệt ĐỘC LẬP, đúng luồng trang (blob URL — xem
// REPORT.md §2: probe dùng src HTTP trực tiếp cho 0,199 là SAI luồng
// trang, không dùng nữa). Blob CPU 100 frame: hip 0,143 / ratio 0,118.
check('fix2: múa gậy 4e8b probe trình duyệt đúng luồng trang (hip 0,143 / ratio 0,118) -> real',
  assessRealPerson({
    frames: 100, presence: 0.966, hipLineLenM: 0.143, heightM: 1.218,
    hipRatio: 0.118, hipTiltDeg: 2.2, shoulderTiltDeg: 3.4,
  }, { jointFlagRate: 0.27 }).verdict === 'real');
// Ngưỡng mới vẫn chặn trường hợp hông cực hẹp (2 fail từ 1 phép đo +
// ratio — đây là sàn chặn, không phải video thật: chưa có video thật nào
// đo dưới 0,140 m / 0,115).
check('fix2: hông cực hẹp (0,119 m / ratio 0,099) -> not-real, chặn xuất',
  (() => {
    const r = assessRealPerson({
      presence: 0.99, hipLineLenM: 0.119, hipRatio: 0.099,
      hipTiltDeg: 2, shoulderTiltDeg: 3,
    });
    return r.verdict === 'not-real' && r.blockExport && r.fails === 2;
  })());
check('fix2: sát ngưỡng mới nhưng trên warn (0,136 m / ratio 0,111) -> real',
  assessRealPerson({
    presence: 0.99, hipLineLenM: 0.136, hipRatio: 0.111,
    hipTiltDeg: 2, shoulderTiltDeg: 3,
  }).verdict === 'real');
check('fix2: giữa fail và warn (0,121 m / ratio 0,101) -> suspect (2 warn), không chặn',
  (() => {
    const r = assessRealPerson({
      presence: 0.99, hipLineLenM: 0.121, hipRatio: 0.101,
      hipTiltDeg: 2, shoulderTiltDeg: 3,
    });
    return r.verdict === 'suspect' && !r.blockExport && r.warns === 2;
  })());

fs.writeFileSync(OUT, JSON.stringify({
  generated: new Date().toISOString(), pass, fail, results,
  gateVerdicts: Object.fromEntries(Object.entries(statsById).map(([k, s]) => [k, assessRealPerson(s, { jointFlagRate: FLAG_RATE[k] }).verdict])),
}, null, 2) + '\n');
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
process.exit(fail ? 1 : 0);
