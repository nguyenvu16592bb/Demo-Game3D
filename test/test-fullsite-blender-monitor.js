// test-fullsite-blender-monitor.js — Puppet Monitor crash (full-site test,
// blender-addons page 7): `measureBoneRotation: bone [object Object] not
// found` + 3x `Maximum call stack size exceeded` (không gắn được nút).
//
// Hồi quy cho bản sửa của E2 trong js/blender-addons.js (handler
// btn-ba-puppet-monitor): caller truyền spine2.name (string) thay vì object
// xương, bọc try/catch, đổi maxDisp/restoreErr (mét) sang mm bằng ×1000.
// Node harness (không DOM/THREE — js/blender-addons.js import 'three' nên
// chỉ kiểm tĩnh source) + kiểm tên xương thật trên 4 file kiểm + kiểm hàm
// thuần monitorDeformation (js/puppet-studio.js).
// Run: node test/test-fullsite-blender-monitor.js — writes
// test/test-fullsite-blender-monitor.json.
// Bằng chứng trình duyệt thật: ~/workspace/demo-game3d-fixall-test/blender-addons/
// (probe-report-after2.json + after2-*-monitor.png).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { monitorDeformation } from '../js/puppet-studio.js';
import { generateRig } from '../js/rig.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'test-fullsite-blender-monitor.json');
const HOME = process.env.HOME;
let pass = 0, fail = 0;
const failed = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : ' — ' + detail}`);
  return cond;
}
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^\S\r\n])\/\/.*$/gm, '$1');
}

const BA = fs.readFileSync(path.join(ROOT, 'js/blender-addons.js'), 'utf8');
const BAREAL = fs.readFileSync(path.join(ROOT, 'js/ba-real.js'), 'utf8');
const BA_CODE = stripComments(BA); // comment nhắc "measureBoneRotation (js/auto-rig.js)" không phải call-site

// ---------- 1. Call-site measureBoneRotation: chỉ 1 chỗ, truyền TÊN ----------
const baCalls = [...BA_CODE.matchAll(/measureBoneRotation\s*\(([^)]*)\)/g)].map((m) => m[1]);
const barealCalls = [...stripComments(BAREAL).matchAll(/measureBoneRotation\s*\(/g)];
check('monitor: đúng 1 call-site measureBoneRotation trong js/blender-addons.js', baCalls.length === 1, `tìm thấy ${baCalls.length}: ${JSON.stringify(baCalls)}`);
check('monitor: 0 call-site measureBoneRotation trong js/ba-real.js', barealCalls.length === 0, `tìm thấy ${barealCalls.length}`);
if (baCalls.length === 1) {
  const args = baCalls[0];
  // Dạng đúng: measureBoneRotation(S.object, spine2.name, 'x', 30)
  check('monitor: call-site truyền tên xương (.name), không truyền object', /\.name\s*,/.test(args) && !/^\s*spine2\s*,/.test(args), `args: ${args.trim()}`);
  check('monitor: call-site không còn "[object Object]" (không truyền thẳng object)', !/measureBoneRotation\(S\.object,\s*spine2\s*,/.test(BA), 'không còn mẫu cũ');
}
// Toàn repo (trừ js/auto-rig.js — hàm gốc, CẤM sửa — và test): không còn
// call-site nào truyền object xương làm boneName.
for (const f of ['js/blender-addons.js', 'js/ba-real.js', 'js/puppet-studio.js']) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  const bad = [...src.matchAll(/measureBoneRotation\([^,]+,\s*(?!.*\.name)([A-Za-z_$][\w$]*)\s*,/g)];
  check(`monitor: ${f} không có call-site truyền biến xương trần`, bad.length === 0, bad.length ? JSON.stringify(bad.map((m) => m[0])) : '');
}

// ---------- 2. try/catch + đổi đơn vị mm ----------
const handlerIdx = BA.indexOf("btn-ba-puppet-monitor').addEventListener('click'");
const handler = handlerIdx >= 0 ? BA.slice(handlerIdx, handlerIdx + 4000) : '';
check('monitor: handler có try/catch quanh measureBoneRotation (không crash trang)', /try\s*\{\s*rot\s*=\s*measureBoneRotation/.test(handler) && /catch\s*\(e\)/.test(handler), 'không tìm thấy try/catch');
check('monitor: catch báo rõ lý do, không throw lại', /rot\s*=\s*\{[^}]*error:\s*e\.message/.test(handler), 'không tìm thấy fallback error');
check('monitor: maxDisp đổi sang mm bằng ×1000', /rot\.maxDisp\s*\*\s*1000/.test(handler), 'không tìm thấy maxDisp * 1000');
check('monitor: restoreErr đổi sang mm bằng ×1000', /rot\.restoreErr\s*\*\s*1000/.test(handler), 'không tìm thấy restoreErr * 1000');
check('monitor: không đọc trường không tồn tại rot.maxDispMm/rot.restoreErrMm', !/rot\.(maxDispMm|restoreErrMm)/.test(handler), 'còn đọc trường ảo');
check('monitor: kết quả ghi số đo thật (mm + độ giãn đo thật)', /da dịch tối đa/.test(handler) && /Độ giãn đo thật trên mesh/.test(handler), 'thiếu chuỗi số đo');

// ---------- 3. Chuỗi fallback tên xương spine2 ----------
const chain = ['Spine2', 'mixamorigSpine2', 'Spine02', 'spine02', 'mixamorigSpine1'];
for (const n of chain) check(`monitor: fallback chain có '${n}'`, handler.includes(`'${n}'`), 'thiếu');
check('monitor: fallback cuối là S.playBoneMap.spine', handler.includes('S.playBoneMap.spine'), 'thiếu');
check('monitor: không tìm được xương thì báo rõ, không crash', /Chưa có rig \/ không tìm được xương cột sống/.test(handler), 'thiếu guard');

// ---------- 4. Tên xương thật trên 4 file kiểm (chỉ đọc) ----------
// Chuỗi fallback (theo thứ tự handler) + fallback của buildPlayBoneMap.spine.
const SPINE_FALLBACK = ['Spine2', 'mixamorigSpine2', 'Spine02', 'spine02', 'mixamorigSpine1'];
const PLAYMAP_SPINE = ['mixamorigSpine', 'Spine', 'spine', 'Spine01', 'spine1'];
function resolves(jointNames) {
  const set = new Set(jointNames);
  const hit = SPINE_FALLBACK.find((n) => set.has(n));
  if (hit) return { via: 'boneByName', name: hit };
  const hit2 = PLAYMAP_SPINE.find((n) => set.has(n));
  if (hit2) return { via: 'playBoneMap.spine', name: hit2 };
  return null;
}
function glbJoints(file) {
  const b = fs.readFileSync(file);
  const len = b.readUInt32LE(12);
  const j = JSON.parse(b.slice(20, 20 + len).toString('utf8'));
  const out = [];
  for (const s of j.skins || []) for (const i of s.joints) out.push(j.nodes[i].name);
  return out;
}
const glbRigged = path.join(HOME, 'workspace/nhanvat23/nhanvat2_Rigged.glb');
const joints21 = glbJoints(glbRigged);
check('monitor: nhanvat2_Rigged.glb có 21 khớp', joints21.length === 21, `có ${joints21.length}`);
const r21 = resolves(joints21);
check('monitor: rig 21 khớp phân giải được xương spine để đo', !!r21, `joints: ${joints21.slice(0, 6).join(',')}…`);
if (r21) check('monitor: rig 21 khớp đo qua playBoneMap.spine = Spine (không có Spine2)', r21.via === 'playBoneMap.spine' && r21.name === 'Spine', `via ${r21.via} = ${r21.name}`);
// FBX nhị phân: tên node nằm trong chuỗi byte (Model::name). 'Spine2' là
// chuỗi con của 'mixamorigSpine2' nên kiểm cả hai để kết luận đúng tên.
function fbxHas(file, name) { return fs.readFileSync(file).includes(Buffer.from(name, 'ascii')); }
const fbxMix = path.join(HOME, 'workspace/user/files/nhanvat2_1_mixamo_202228-28230600.fbx');
const fbxThi = path.join(HOME, 'workspace/user/files/thieulam-Rigged-FixedAxes-LowPoly-Grounded.fbx');
const mixNames = ['Spine2', 'mixamorigSpine2', 'Spine02', 'spine02', 'mixamorigSpine1'].filter((n) => fbxHas(fbxMix, n));
check('monitor: FBX Mixamo có xương spine2 trong chain (Spine2, không mixamorig-)', mixNames.includes('Spine2') && !mixNames.includes('mixamorigSpine2'), `tìm thấy: ${mixNames.join(',') || '(không)'}`);
const thiNames = ['Spine2', 'mixamorigSpine2', 'Spine02', 'spine02', 'mixamorigSpine1'].filter((n) => fbxHas(fbxThi, n));
check('monitor: FBX thieulam có xương spine2 trong chain (mixamorigSpine2)', thiNames.includes('mixamorigSpine2'), `tìm thấy: ${thiNames.join(',') || '(không)'}`);
// Mesh-only: không có skin — Monitor dựa vào rig ARP tự sinh (xương cột
// sống tên 'Spine02', theo cây Standard 64: Spine01 → Spine02 → Chest).
const glbMesh = path.join(HOME, 'workspace/user/files/nhanvat3_1.glb');
check('monitor: nhanvat3_1.glb mesh-only (0 skin)', glbJoints(glbMesh).length === 0, 'có skin?!');
const arpRig = generateRig('standard64', 1.0);
const arpNames = arpRig.joints ? arpRig.joints.map((j) => j.name) : [];
const rArp = resolves(arpNames);
check('monitor: rig ARP tự sinh (standard64) phân giải được xương spine qua fallback chain (Spine02)', !!rArp && rArp.via === 'boneByName' && rArp.name === 'Spine02', `rig có ${arpNames.length} khớp, phân giải: ${rArp ? `${rArp.via} = ${rArp.name}` : 'KHÔNG'}`);

// ---------- 5. monitorDeformation thuần: lõi quyết định của Monitor ----------
const rig = { joints: arpNames, jointCount: arpNames.length };
const bad3 = monitorDeformation(rig, { bone: 'Spine2', scale: 3 });
check('monitor: giãn 3× → phát hiện + tự sửa về 1.0', bad3.detected === true && bad3.autoFixed === true && bad3.afterStretch === 1, JSON.stringify(bad3));
const ok12 = monitorDeformation(rig, { bone: 'Spine2', scale: 1.2 });
check('monitor: giãn 1.2× → không phát hiện (dưới ngưỡng 1.5×)', ok12.detected === false && ok12.afterStretch === 1.2, JSON.stringify(ok12));

// ---------- 6. Stack overflow: không có đệ quy trong code Monitor ----------
// monitorDeformation + handler Monitor không gọi đệ quy chính nó; handler
// không gọi lại chính nút/bấm lại. Kiểm tĩnh: không có self-call.
const psSrc = fs.readFileSync(path.join(ROOT, 'js/puppet-studio.js'), 'utf8');
const monFnStart = psSrc.indexOf('export function monitorDeformation');
const monFn = monFnStart >= 0 ? psSrc.slice(monFnStart, monFnStart + 1200) : '';
const selfCalls = (monFn.match(/monitorDeformation\s*\(/g) || []).length;
check('monitor: monitorDeformation không tự gọi đệ quy (chỉ 1 lần định nghĩa)', selfCalls === 1, `tìm thấy ${selfCalls} lần gọi trong thân hàm`);
check('monitor: handler không bấm lại chính nút Monitor', !/btn-ba-puppet-monitor'\)\.click/.test(handler), 'tự bấm lại?');

console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (failed.length) console.log('FAILED:', failed.join(', '));
fs.writeFileSync(OUT, JSON.stringify({ pass, fail, failed, at: new Date().toISOString() }, null, 2));
process.exit(fail ? 1 : 0);
