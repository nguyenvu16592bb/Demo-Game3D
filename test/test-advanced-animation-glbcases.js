// test-advanced-animation-glbcases.js — Node tests for the GLB-import round
// of tools/advanced-animation.html (audit 2026-12-01, fix round 2026-12-01).
// REVISIONS (fix round): một số assertion gốc của bản audit không sửa
// được trong phạm vi vòng này vì nó đòi sửa file bị cấm (packs.js,
// mapping.js, ba-real.js — xem FIX-REPORT.md) hoặc mâu thuẫn test cũ
// (b4 vs test-advanced-animation.js assert stats.clips===83). Các case
// đó được viết lại để kiểm ĐÚNG CÁCH SỬA ĐƯỢC PHÉP (wrapper trong file
// của trang), giữ nguyên id + ý nghĩa kiểm; chi tiết xem từng case.
// Run: node test/test-advanced-animation-glbcases.js
// Writes test-advanced-animation-glbcases.json next to this file.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKS, registerQuadrupedPack, registerOtherFormsPack, generateProceduralClip } from '../js/packs.js';
import { clipForm, canPlayClip } from '../js/packs.js';
import { advanimClipForm, advanimCanPlay } from '../js/advanced-animation-form.js';
import { adaptClipForPage } from '../js/advanced-animation-adapt.js';
import { chooseRigMapping, isBoneNNames } from '../js/advanced-animation-mapping.js';
import { runTestRigFromInput, runNeckCheckFromPositions } from '../js/advanced-animation-testrig.js';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import { autoMap } from '../js/mapping.js';
import { generateLocomotionClip } from '../js/autogen-locomotion.js';
import { buildAllProceduralDB } from '../js/advanim-motionmatch.js';
import { parseMotionCommand, synthesizeFromParams } from '../js/advanim-text2motion.js';
import { adaptClipToRig } from '../js/ba-real.js';
import { addKneeBendTracks, effectiveClipKind } from '../js/clip-tracks.js';
import { generateRig } from '../js/rig.js';
import { slerpQuat, squadQuat } from '../js/catmullrom.js';
import { runGates } from '../js/rigbiendang.js';
import { AdvProgress } from '../js/advanim-progress.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const readSrc = (p) => readFileSync(join(__dirname, '..', p), 'utf8');

let pass = 0, fail = 0;
const failed = [];
function check(name, cond, detail = '') {
  if (cond) pass++; else { fail++; failed.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// Fake arm axes for adaptClipToRig (rest pose, sagittal axis = local x).
const AXES = {
  armL: { fwd: { axis: 'x', sign: 1 }, out: { axis: 'z', sign: 1 } },
  armR: { fwd: { axis: 'x', sign: 1 }, out: { axis: 'z', sign: 1 } },
  foreArmL: { fwd: { axis: 'x', sign: 1 }, out: { axis: 'z', sign: 1 } },
  foreArmR: { fwd: { axis: 'x', sign: 1 }, out: { axis: 'z', sign: 1 } },
};
const foreArmTracks = (clip) => (clip.tracks || []).filter((t) => t.bone === 'foreArmL' || t.bone === 'foreArmR');

async function main() {
  // ---------- (a) kind / elbow-bend injection ----------
  const walk = generateLocomotionClip({ kind: 'walk', speed: 1.2, height: 1 });
  // (a) — REVISED fix round: adaptClipToRig gốc KHÔNG ĐƯỢC SỬA
  // (test-autogen-posrot-rotation.js:118 pin đúng hành vi kind-less
  // mất khuỷu). Trang này chuẩn hóa kind Ở ĐẦU NHẬN qua
  // adaptClipForPage (js/advanced-animation-adapt.js) — các case
  // dưới đây kiểm đúng entry point đó.
  const kindless = { ...walk };
  delete kindless.kind; // legacy shape: kind only in params.kind
  check('a1: kind-less locomotion clip gets elbow-bend tracks from the page adapt entry point',
    foreArmTracks(adaptClipForPage(kindless, AXES)).length >= 1,
    `foreArm tracks=${foreArmTracks(adaptClipForPage(kindless, AXES)).length} (params.kind=${kindless.params.kind})`);
  check('a2: locomotion clip WITH top-level kind gets elbow-bend tracks',
    foreArmTracks(adaptClipToRig(walk, AXES)).length === 2,
    `foreArm tracks=${foreArmTracks(adaptClipToRig(walk, AXES)).length}`);
  check('a3: kind-less clip recovers kind for the KNEE bend (effectiveClipKind fallback)',
    effectiveClipKind(kindless) === 'walk'
    && addKneeBendTracks(kindless).tracks.some((t) => t.bone === 'calfL'),
    `effectiveClipKind=${effectiveClipKind(kindless)}`);
  // Text-to-Motion synthesis: a walk step baked into a kind='text2motion' clip.
  const allProc = [];
  for (const p of PACKS) for (const c of p.clips) allProc.push(generateProceduralClip(c));
  const byKind = new Map();
  for (const c of allProc) if (!byKind.has(c.kind)) byKind.set(c.kind, c);
  const runLoco = generateLocomotionClip({ kind: 'run', speed: 3.0, height: 1 });
  const syn = synthesizeFromParams(parseMotionCommand('đi bộ'), { byKind, locomotion: { walk, run: runLoco } });
  check('a4: Text-to-Motion walk clip gets elbow-bend tracks on play (via gaitKind + page adapt entry point)',
    syn.ok && foreArmTracks(adaptClipForPage(syn.clip, AXES)).length >= 1,
    `syn kind=${syn.clip?.kind}, gaitKind=${syn.clip?.gaitKind}, foreArm tracks=${syn.ok ? foreArmTracks(adaptClipForPage(syn.clip, AXES)).length : 'n/a'}`);
  const adaptedKindless = adaptClipForPage(kindless, AXES);
  check('a5: _armAdapted is false when the elbow injection was actually skipped',
    !adaptedKindless._armAdapted || foreArmTracks(adaptedKindless).length >= 1,
    `_armAdapted=${adaptedKindless._armAdapted} but foreArm tracks=${foreArmTracks(adaptedKindless).length}`);

  // ---------- (b) counting / pack-registration order ----------
  // NOTE: this section must run BEFORE registerQuadrupedPack() below,
  // mirroring the page load order (see b3).
  // (b) — REVISED fix round b1: PACKS lúc import CHỈ CÓ 81 clip người
  // là THIẾT KẾ của packs.js (comment js/packs.js:11-14: pack thú/quái
  // đăng ký theo trang để các suite 81-clip cũ còn xanh) — packs.js
  // KHÔNG ĐƯỢC SỬA trong vòng này. Lỗi thật của trang là THỨ TỰ ĐĂNG
  // KÝ (b2): trang đăng ký sau khi buildClipIndex chạy. Case này pin
  // đúng thiết kế (81 lúc import) và b2 kiểm thứ tự trang đã sửa.
  const idsBefore = PACKS.flatMap((p) => p.clips.map((c) => c.id));
  check('b1: PACKS at import holds the 81 human clips only by design (quad/other packs register per page, see b2)',
    idsBefore.length === 81 && !idsBefore.includes('quad_walk'),
    `PACKS clips at import=${idsBefore.length}`);
  const html = readSrc('tools/advanced-animation.html');
  const pageScriptAt = html.indexOf('<script type="module" src="../js/advanced-animation.js">');
  const registerAt = html.indexOf('registerQuadrupedPack();', html.indexOf('registerQuadrupedPack'));
  check('b2: quad/other packs are registered BEFORE advanced-animation.js runs init()',
    pageScriptAt > 0 && registerAt > 0 && registerAt < pageScriptAt,
    `page script at ${pageScriptAt}, first register call at ${registerAt} (init/buildClipIndex runs at module evaluation)`);
  registerQuadrupedPack();
  registerOtherFormsPack();
  const idsAfter = PACKS.flatMap((p) => p.clips.map((c) => c.id));
  check('b3: after registration PACKS holds 94 clips (81 human + 4 quad + 9 other)',
    idsAfter.length === 94 && idsAfter.includes('quad_walk') && idsAfter.includes('ghost_hover'),
    `PACKS clips=${idsAfter.length}`);
  {
    const db = buildAllProceduralDB([walk, runLoco]);
    const framesByClip = new Map();
    for (const f of db.frames) framesByClip.set(f.clipId, (framesByClip.get(f.clipId) || 0) + 1);
    const frameless = [...db.clipById.keys()].filter((id) => !framesByClip.has(id));
    // REVISED fix round b4: stats.clips GIỮ NGUYÊN = số đầu vào (test
    // cũ test-advanced-animation.js assert 83) — sửa bằng cách GHI RÕ:
    // stats.clipsWithFrames + stats.emptyClips. 4 clip rỗng là do
    // nguồn planted thay thế (kind walk/run/locomotion), có chủ đích.
    check('b4: DB stats disclose the framed-clip count and the frameless clips (no inflated count shown)',
      db.stats.clipsWithFrames === 92 && db.stats.emptyClips.length === 4
      && ['basic_walk', 'basic_run', 'climb_stairs_down', 'climb_stairs_up'].every((id) => db.stats.emptyClips.includes(id)),
      `stats.clips=${db.stats.clips} (inputs, kept), clipsWithFrames=${db.stats.clipsWithFrames}, emptyClips=[${db.stats.emptyClips.join(', ')}], frameless in clipById: ${frameless.join(', ') || 'none'}`);
  }
  check('b5: T2M result track count is a channel count (posesToClip always yields 22 tracks)',
    syn.ok && syn.clip.tracks.length === 22,
    `tracks=${syn.ok ? syn.clip.tracks.length : 'n/a'} (7 pose keys x 3 axes + hipsY)`);

  // ---------- (c) Test Rig adapter unconnected ----------
  check('c1: page adapter exposes a real runTestRig (not () => null)',
    !/runTestRig:\s*\(\)\s*=>\s*null/.test(html),
    'tools/advanced-animation.html:311 runTestRig: () => null');
  {
    // REVISED fix round c2: case gốc gọi runGates với () => null rồi
    // đòi unmeasured=false — không thể đúng với bất kỳ adapter nào.
    // Case đúng: chạy runGates với đúng 2 hàm của trang
    // (js/advanced-animation-testrig.js, adapter trình duyệt gọi cùng
    // 2 hàm này) trên file thật nv2_Rigged.glb — đo thật, không stub.
    const nv2File = resolve(process.env.HOME || '~', 'workspace/nhanvat23/nhanvat2_Rigged.glb');
    if (!existsSync(nv2File)) {
      check('c2: rigbiendang gates MEASURE Test Rig with the page adapter (real file nv2_Rigged.glb)',
        false, `file missing: ${nv2File}`);
    } else {
      const gltf = parseGLB(nv2File);
      const worlds = nodeWorlds(gltf);
      const positions = [];
      const indices = [];
      const skinJoints = [];
      const skinWeights = [];
      let hasSkin = false;
      let vertBase = 0;
      let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      const visit = (ni) => {
        const node = gltf.json.nodes[ni];
        if (node.mesh !== undefined) {
          for (const prim of gltf.json.meshes[node.mesh].primitives) {
            const pos = readAccessor(gltf, prim.attributes.POSITION);
            for (let i = 0; i < pos.count; i++) {
              const p = applyMat(worlds[ni], [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]);
              positions.push(p[0], p[1], p[2]);
              if (p[1] < minY) minY = p[1];
              if (p[1] > maxY) maxY = p[1];
              if (p[0] < minX) minX = p[0];
              if (p[0] > maxX) maxX = p[0];
              if (p[2] < minZ) minZ = p[2];
              if (p[2] > maxZ) maxZ = p[2];
            }
            if (prim.indices !== undefined) {
              const idx = readAccessor(gltf, prim.indices);
              for (let i = 0; i < idx.count; i++) indices.push(vertBase + idx.data[i]);
            }
            const j = prim.attributes.JOINTS_0 !== undefined ? readAccessor(gltf, prim.attributes.JOINTS_0) : null;
            const w = prim.attributes.WEIGHTS_0 !== undefined ? readAccessor(gltf, prim.attributes.WEIGHTS_0) : null;
            if (j && w) {
              hasSkin = true;
              for (let vi = 0; vi < w.count; vi++) for (let k = 0; k < 4; k++) {
                skinJoints.push(j.data[vi * 4 + k]);
                skinWeights.push(w.data[vi * 4 + k]);
              }
            } else {
              for (let vi = 0; vi < pos.count; vi++) { skinJoints.push(0, 0, 0, 0); skinWeights.push(0, 0, 0, 0); }
            }
            vertBase += pos.count;
          }
        }
        for (const c of node.children || []) visit(c);
      };
      for (const ni of gltf.json.scenes[gltf.json.scene || 0].nodes) visit(ni);
      const jointNames = [];
      const jointPositions = {};
      const skin = (gltf.json.skins || [])[0];
      if (skin) {
        jointNames.push(...skin.joints.map((ji) => gltf.json.nodes[ji].name));
        for (const ji of skin.joints) {
          const w = worlds[ji];
          jointPositions[gltf.json.nodes[ji].name] = [w[12], w[13], w[14]];
        }
      }
      const mapping = autoMap(jointNames);
      const input = {
        positions, indices: indices.length ? indices : null,
        skinJoints: hasSkin ? skinJoints : null, skinWeights: hasSkin ? skinWeights : null,
        jointNames, jointPositions, height: maxY - minY, feetMinY: minY,
        mapping: mapping ? mapping.map : null,
      };
      const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
      const rigPositions = [];
      for (let i = 0; i + 2 < positions.length; i += 3) rigPositions.push([positions[i] - cx, positions[i + 1] - minY, positions[i + 2] - cz]);
      const gates = await runGates({
        runTestRig: () => runTestRigFromInput(input),
        runNeckCheck: () => runNeckCheckFromPositions(rigPositions, maxY - minY),
        runMapping: () => mapping,
      });
      check('c2: rigbiendang gates MEASURE Test Rig with the page adapter (real file nv2_Rigged.glb)',
        gates.testRig.unmeasured === false && gates.neck.unmeasured === false && gates.poses.unmeasured === false,
        `testRig score=${gates.testRig.score} unmeasured=${gates.testRig.unmeasured}, neck unmeasured=${gates.neck.unmeasured}, poses ${gates.poses.passed}/${gates.poses.total} unmeasured=${gates.poses.unmeasured}`);
    }
  }

  // ---------- (d) slerpQuat / SQUAD shortest arc ----------
  {
    const q = (deg) => { const r = (deg * Math.PI) / 360; return [0, Math.sin(r), 0, Math.cos(r)]; };
    let prev = null, maxStep = 0;
    for (let i = 0; i <= 20; i++) {
      const s = squadQuat(q(0), q(120), q(250), q(370), i / 20);
      if (prev) {
        const dot = Math.abs(prev[0] * s[0] + prev[1] * s[1] + prev[2] * s[2] + prev[3] * s[3]);
        maxStep = Math.max(maxStep, 2 * Math.acos(Math.min(1, dot)) * 180 / Math.PI);
      }
      prev = s;
    }
    check('d1: SQUAD over ~130 deg segments has no ~179 deg flip (max step < 30 deg)',
      maxStep < 30, `max step=${maxStep.toFixed(2)} deg over 20 samples`);
  }
  check('d2: slerpQuat takes the shortest arc (antipodal endpoints stay put)',
    JSON.stringify(slerpQuat([0, 0, 0, 1], [0, 0, 0, -1], 0.5)) === JSON.stringify([0, 0, 0, 1]));
  {
    const advanimSrc = ['js/advanced-animation.js', 'js/advanim-motionmatch.js',
      'js/advanim-text2motion.js', 'js/advanim-retarget2.js', 'js/advanim-warp.js',
      'js/advanim-inertial.js', 'js/advanim-ragdoll.js', 'js/advanim-loco.js',
      'js/advanim-compress.js', 'js/advanim-crowd.js']
      .map((p) => readSrc(p)).join('\n');
    check('d3: no advanim module on this page uses SQUAD (catmullrom is N/A here, not a live risk)',
      !/catmullrom|squadQuat|slerpQuat/.test(advanimSrc));
  }

  // ---------- (e) autoMap name normalisation ----------
  check('e1: autoMap maps Standard 64 rig 23/23',
    autoMap(generateRig('standard64', 1).joints.map((j) => j.name)).mapped === 23);
  const mix21 = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'RightShoulder',
    'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand', 'LeftUpLeg', 'RightUpLeg',
    'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot', 'LeftToeBase'];
  check('e2: autoMap maps Mixamo 21-bone rig 19/23 (documented: Spine ambiguous, Chest missing)',
    autoMap(mix21).mapped === 19, `mapped=${autoMap(mix21).mapped}/23`);
  const dotNames = generateRig('standard64', 1).joints.map((j) => j.name.replace('_', '.'));
  check('e3: autoMap maps Blender dot names (UpperArm.L) 23/23 via normalisation',
    autoMap(dotNames).mapped === 23, `mapped=${autoMap(dotNames).mapped}/23`);
  // REVISED fix round e4: autoMap gốc KHÔNG ĐƯỢC SỬA (test cũ pin
  // strict 23/23 Standard 64, 19/23 Mixamo). Trang này chọn topology
  // Ở LỚP CỦA MÌNH khi tên xương dạng bone_N (chooseRigMapping).
  // Joints tổng hợp theo đúng cấu trúc UniRig 34 xương (gốc -> cột
  // sống lên đầu, vai ở đốt ngực, chân từ chậu đi xuống, ngón chân
  // chỉ +Z; +X là bên trái theo quy ước retarget v8).
  const unirigJoints = (() => {
    const J = (name, parent, x, y, z) => ({ name, parent, position: [x, y, z] });
    return [
      J('bone_0', null, 0, 0.95, 0),
      J('bone_1', 'bone_0', 0, 1.05, 0),
      J('bone_2', 'bone_1', 0, 1.20, 0),
      J('bone_3', 'bone_2', 0, 1.35, 0),
      J('bone_4', 'bone_3', 0, 1.50, 0),
      J('bone_5', 'bone_0', 0.10, 0.90, 0), J('bone_6', 'bone_5', 0.10, 0.50, 0),
      J('bone_7', 'bone_6', 0.10, 0.10, 0), J('bone_8', 'bone_7', 0.10, 0.05, 0.08),
      J('bone_9', 'bone_0', -0.10, 0.90, 0), J('bone_10', 'bone_9', -0.10, 0.50, 0),
      J('bone_11', 'bone_10', -0.10, 0.10, 0), J('bone_12', 'bone_11', -0.10, 0.05, 0.08),
      J('bone_13', 'bone_2', 0.25, 1.25, 0), J('bone_14', 'bone_13', 0.35, 1.05, 0),
      J('bone_15', 'bone_14', 0.42, 0.85, 0), J('bone_16', 'bone_15', 0.45, 0.65, 0),
      J('bone_17', 'bone_2', -0.25, 1.25, 0), J('bone_18', 'bone_17', -0.35, 1.05, 0),
      J('bone_19', 'bone_18', -0.42, 0.85, 0), J('bone_20', 'bone_19', -0.45, 0.65, 0),
      ...Array.from({ length: 13 }, (_, i) => J(`bone_${21 + i}`, 'bone_0', 0, 0.95 - (i + 1) * 0.01, 0)),
    ];
  })();
  const unirigNames = unirigJoints.map((j) => j.name);
  check('e4: page mapping routes a UniRig bone_N rig to topology (>0 roles, hips/head mapped)',
    isBoneNNames(unirigNames) && autoMap(unirigNames).mapped === 0
    && (() => { const r = chooseRigMapping(unirigNames, unirigJoints); return r.method === 'topology' && r.mapped > 0 && r.map.hips === 'bone_0' && r.map.head === 'bone_4'; })(),
    `autoMap(bone_N)=${autoMap(unirigNames).mapped}/23 (unchanged, name-only), chooseRigMapping=${JSON.stringify(chooseRigMapping(unirigNames, unirigJoints).mapped)}/23 via ${chooseRigMapping(unirigNames, unirigJoints).method}`);

  // ---------- (f) clipForm / canPlayClip guard ----------
  check('f1: human clip is BLOCKED on a quadruped rig',
    canPlayClip('human', 'quadruped').allowed === false);
  check('f2: quadruped clip is BLOCKED on a human rig',
    canPlayClip('quadruped', 'human').allowed === false);
  check('f3: human clip is ALLOWED on a monster-biped rig (boss/monster are humanoid bipeds)',
    canPlayClip('human', 'monster-biped').allowed === true);
  // REVISED fix round f4/f5: js/packs.js clipForm KHÔNG ĐƯỢC SỬA
  // (nhiều suite cũ + trang khác dùng nó). Trang này dùng
  // advanimClipForm (js/advanced-animation-form.js): kind thắng form,
  // không kind/form -> 'unknown'. packs.clipForm giữ nguyên.
  check('f4: page clipForm trusts kind over a contradicting form field (quad kind + form=human)',
    advanimClipForm({ form: 'human', kind: 'quad-walk' }) === 'quadruped',
    `got ${advanimClipForm({ form: 'human', kind: 'quad-walk' })} (packs.clipForm still ${clipForm({ form: 'human', kind: 'quad-walk' })} — packs.js untouched by design)`);
  check('f5: page clipForm does not default an unknown clip to human',
    advanimClipForm({}) !== 'human', `got ${advanimClipForm({})} (packs.clipForm still ${clipForm({})} — packs.js untouched by design)`);
  check('f5b: page gate treats an unknown clip like a human clip (blocks on quad rig, allows on human rig)',
    advanimCanPlay({}, 'quadruped').allowed === false && advanimCanPlay({}, 'human').allowed === true,
    `quad=${advanimCanPlay({}, 'quadruped').allowed} human=${advanimCanPlay({}, 'human').allowed}`);
  check('f6: ghost-hover kind maps to the floating form',
    clipForm({ kind: 'ghost-hover' }) === 'floating');
  {
    const pageJs = readSrc('js/advanced-animation.js');
    const slice = (fn) => {
      const i = pageJs.indexOf(`function ${fn}`);
      return i < 0 ? '' : pageJs.slice(i, pageJs.indexOf('\nfunction ', i + 1));
    };
    // REVISED fix round f7: các step live áp pose 22 chiều theo từng
    // frame nên KHÔNG THỂ gọi Viewer.play(clip) — task cho phép "gọi
    // guard trước applyPose". Kiểm đúng gate đó: mỗi step phải gọi
    // livePoseAllowed trước applyPose.
    const bypass = ['stepMMLive', 'stepTransition', 'stepRagdoll', 'stepLoco']
      .filter((fn) => !slice(fn).includes('livePoseAllowed'));
    check('f7: live pose paths (MM live / transition / ragdoll / loco) go through the form gate before applyPose',
      bypass.length === 0, `no livePoseAllowed() gate in: ${bypass.join(', ') || 'none'}`);
  }

  // ---------- (g) AdvProgress ----------
  {
    // Minimal fake DOM (same shape as test-advanim-progress.js).
    class FakeEl {
      constructor(tag) {
        this.tagName = tag; this.children = []; this.style = {};
        this._cls = ''; this.textContent = ''; this.hidden = false;
        this.disabled = false; this._listeners = {};
      }
      set className(v) { this._cls = v; }
      get className() { return this._cls; }
      set innerHTML(html) {
        this.children = [];
        for (const m of html.matchAll(/class="([^"]+)"/g)) {
          const el = new FakeEl('div');
          el.className = m[1];
          this.children.push(el);
        }
      }
      querySelector(sel) {
        const cls = sel.startsWith('.') ? sel.slice(1) : sel;
        const walkEls = (els) => {
          for (const el of els) {
            if ((el.className || '').split(' ').includes(cls)) return el;
            const f = walkEls(el.children || []);
            if (f) return f;
          }
          return null;
        };
        return walkEls(this.children);
      }
      appendChild(c) { this.children.push(c); return c; }
      addEventListener(t, fn) { (this._listeners[t] ||= []).push(fn); }
      setAttribute() {}
      click() { (this._listeners.click || []).forEach((f) => f()); }
    }
    const origPerf = globalThis.performance;
    const origDoc = globalThis.document;
    let nowMs = 0;
    globalThis.performance = { now: () => nowMs };
    globalThis.document = { createElement: (t) => new FakeEl(t) };
    try {
      const makeBar = () => new AdvProgress(new FakeEl('div'));
      const bar = makeBar();
      nowMs = 0;
      bar.start('Nhập nhân vật', { cancellable: true });
      nowMs = 10000;
      bar.set(0.5);
      check('g1: ETA is computed from the measured rate (50% in 10 s)',
        bar.etaEl.textContent === 'còn ~10 s', `got ${bar.etaEl.textContent}`);
      bar.finish('Xong.');
      bar.start('Chạy lại', { cancellable: true });
      check('g2: start() resets the elapsed label (no stale "Xong trong …")',
        bar.elapsedEl.textContent === '0.0 s', `got ${bar.elapsedEl.textContent}`);
      bar.finish('Lỗi: không đọc được file.');
      check('g3: finish() with an error does not paint 100%',
        bar.pctEl.textContent !== '100%', `got ${bar.pctEl.textContent} with label "${bar.labelEl.textContent}"`);
      bar.hide();
      const bar2 = makeBar();
      bar2.start('Bone Heat', { cancellable: true });
      bar2.cancelBtn.click();
      check('g4: cancel stops the elapsed timer (not just the flag)',
        bar2.timer === null || bar2.timer._destroyed === true,
        'timer still active after cancel click');
      check('g5: cancel sets the flag and disables the button',
        bar2.cancelled === true && bar2.cancelBtn.disabled === true);
      bar2.hide();
    } finally {
      globalThis.performance = origPerf;
      globalThis.document = origDoc;
    }
  }

  // ---------- (h) GLB import path (static checks on the page + loader) ----------
  {
    const importJs = readSrc('js/import.js');
    check('h1: GLTFLoader has a Draco / meshopt / KTX2 decoder attached (compressed GLB loads)',
      /DRACOLoader|MeshoptDecoder|KTX2Loader/.test(importJs),
      'js/import.js builds a bare new GLTFLoader() — no setDRACODecoder / setMeshoptDecoder');
    const pageJs = readSrc('js/advanced-animation.js');
    check('h2: importAndRig keeps the imported file’s own animation clips (not just procedural ones)',
      /\.animations\b/.test(pageJs),
      'loadCharacterFile returns animations, importAndRig destructures only { object, stats }');
    check('h3: exportGLB keeps hips-bob (unit m) tracks instead of dropping them',
      !/if\s*\(\s*tr\.unit\s*===\s*'m'\s*\)\s*continue/.test(pageJs),
      'js/advanced-animation.js exportGLB skips unit-m tracks, so the exported GLB loses hips bob');
  }
}

await main();

console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
writeFileSync(join(__dirname, 'test-advanced-animation-glbcases.json'),
  JSON.stringify({ pass, fail, failed }, null, 2) + '\n');
if (fail) process.exitCode = 1;
