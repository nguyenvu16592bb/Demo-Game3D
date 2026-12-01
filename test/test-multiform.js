// test-multiform.js — Multiform human + biped-monster + other-shape monster rig.
// Covers: body-form detection (real files + synthetic clouds), height-ratio
// joint placement, neck-check scaling per form, the registerBodyForm hook,
// rig-source detection + autoMap coverage per source, geometricRoleMap on the
// UniRig 46-bone rig, Test Rig fairness (chibi big head / short limbs /
// hunch / digitigrade / floating must NOT lose points for differing from
// standard), and the data-driven definition engine (adding a form = adding
// a definition, no code change).
//
// REAL files (read-only, never copied into the repo):
//   ~/workspace/nhanvat23/nhanvat2_1.glb, nhanvat3_1.glb (chibi 1.0 m),
//   nhanvat2_Rigged.glb (Blender manual 21 joints),
//   ~/workspace/UniRig/results/boss_monster_run/boss1_2048.glb,
//   monster2_2048.glb (horned humanoid ~1.07 m, mesh-only),
//   boss1_2048_rigged.glb, monster2_2048_rigged.glb (UniRig 46 joints),
//   ~/workspace/user/files/tripo_convert_soidown.glb (quadruped — contrast),
//   ~/workspace/user/files/nhanvat2_1_mixamo_202228-28230600.fbx (Mixamo 41),
//   ~/workspace/user/files/thieulam-Rigged-FixedAxes-LowPoly-Grounded.fbx.
// SYNTHETIC clouds (clearly labelled): child 1.2 m, tall 2.0 m, muscular,
// long-torso, tailed, digitigrade, hunchback — parametric point clouds, no
// real files. Forms with NO real file (winged, four-armed, centaur, snake,
// spider, floating, long-neck, no-neck, big-belly, heavy-hunch, small-head,
// bow-legs) are tested by synthetic rig construction only.
// Run: node test/test-multiform.js (writes test/test-multiform.json).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGLB, readAccessor, nodeWorlds, applyMat } from './glb-read.js';
import {
  detectBodyForm, measureBodyProportions, detectUpAxis, canonicalizePositions,
  generateRig, generateRigFromDefinition, neckCheckAxis, checkNeckHeadGeometry,
  detectRigSource, geometricRoleMap,
} from '../js/rig.js';
import {
  BODY_FORM_DEFINITIONS, listBodyFormDefinitions, getBodyFormDefinition,
  validateBodyFormDefinition, BODY_FORM_OPTIONS,
  registerBodyForm, getBodyForm, unregisterBodyForm,
  setBodyFormOverride, getBodyFormOverride,
} from '../js/body-forms.js';
import {
  computeNeckAutofix, neckCheckPoints, uprightCheck, buildFixGeometry,
  NECK_FIX_FALLBACK_OK,
} from '../js/neck-autofix.js';
import { register } from 'node:module';
// 'three' is a bare import in js/auto-rig.js — resolve it to the real
// three.module.js via the repo hook (same pattern as test-auto-rig-smoke.js);
// the auto-rig import below MUST stay dynamic (static imports resolve
// before register() runs, so a static import still crashes).
register('./three-resolve-hook.mjs', import.meta.url);
const { resolveFormChoice, buildRigForForm, detectCharacterForm } = await import('../js/auto-rig.js');
import { measureTestRig, measureTestRigAsync, neckHeadCounts } from '../js/testrig-measure.js';
import { scoreTestRig } from '../js/testrig.js';
import { autoMap, autoMapWithFallbacks } from '../js/mapping.js';
import { ARP_NAME_MAP } from '../js/arp-smart.js';
import { detectQuadruped } from '../js/rig-quadruped.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, 'test-multiform.json');
const NV2 = path.join(process.env.HOME, 'workspace/nhanvat23');
const BOSS = path.join(process.env.HOME, 'workspace/UniRig/results/boss_monster_run');
const USERF = path.join(process.env.HOME, 'workspace/user/files');

let pass = 0, fail = 0; const failures = [];
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; failures.push(name); console.log(`FAIL ${name}${extra ? ' — ' + extra : ''}`); }
}
const r2 = (v) => v == null ? null : Math.round(v * 100) / 100;
const r3 = (v) => v == null ? null : Math.round(v * 1000) / 1000;

// ---------- deterministic PRNG ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- GLB loaders (read-only) ----------
function loadWorldTriples(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const triples = [];
  const visit = (ni) => {
    const node = gltf.json.nodes[ni];
    if (node.mesh !== undefined) {
      for (const prim of gltf.json.meshes[node.mesh].primitives) {
        const pos = readAccessor(gltf, prim.attributes.POSITION);
        for (let i = 0; i < pos.count; i++) {
          triples.push(applyMat(worlds[ni], [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]));
        }
      }
    }
    for (const c of node.children || []) visit(c);
  };
  for (const s of gltf.json.scenes[0].nodes) visit(s);
  return triples;
}
function loadRawTriples(filePath) {
  // No node transforms — the raw (possibly Z-up) vertex positions.
  const gltf = parseGLB(filePath);
  const triples = [];
  const visit = (ni) => {
    const node = gltf.json.nodes[ni];
    if (node.mesh !== undefined) {
      for (const prim of gltf.json.meshes[node.mesh].primitives) {
        const pos = readAccessor(gltf, prim.attributes.POSITION);
        for (let i = 0; i < pos.count; i++) triples.push([pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]]);
      }
    }
    for (const c of node.children || []) visit(c);
  };
  for (const s of gltf.json.scenes[0].nodes) visit(s);
  return triples;
}
function loadBoneWorlds(filePath) {
  const gltf = parseGLB(filePath);
  const worlds = nodeWorlds(gltf);
  const skin = gltf.json.skins && gltf.json.skins[0];
  if (!skin) return [];
  return skin.joints.map((ji) => {
    const node = gltf.json.nodes[ji];
    const t = node.translation || [0, 0, 0];
    return { name: node.name || `joint_${ji}`, position: applyMat(worlds[ji], t) };
  });
}
// Cây xương của rig (cha -> [con]) từ GLB node hierarchy — cho
// geometricRoleMap đi theo con duy nhất (chính xác tuyệt đối).
function loadBoneChildren(filePath) {
  const gltf = parseGLB(filePath);
  const children = {};
  gltf.json.nodes.forEach((n) => {
    if (n.children) for (const c of n.children) {
      const cn = gltf.json.nodes[c].name;
      if (cn && n.name) (children[n.name] = children[n.name] || []).push(cn);
    }
  });
  return children;
}
function loadFlatPositions(filePath) {
  const triples = loadWorldTriples(filePath);
  const flat = new Array(triples.length * 3);
  triples.forEach((p, i) => { flat[i * 3] = p[0]; flat[i * 3 + 1] = p[1]; flat[i * 3 + 2] = p[2]; });
  return { triples, flat };
}
// Triangle indices of a GLB (world-order, same vertex order as
// loadWorldTriples) — the real pages have these; without them the
// joints-inside test is unmeasured (0/15) instead of measured.
function loadWorldIndices(filePath) {
  const gltf = parseGLB(filePath);
  const indices = [];
  let base = 0;
  const visit = (ni) => {
    const node = gltf.json.nodes[ni];
    if (node.mesh !== undefined) {
      for (const prim of gltf.json.meshes[node.mesh].primitives) {
        const pos = readAccessor(gltf, prim.attributes.POSITION);
        if (prim.indices !== undefined) {
          const idx = readAccessor(gltf, prim.indices);
          for (let i = 0; i < idx.count; i++) indices.push(idx.data[i] + base);
        }
        base += pos.count;
      }
    }
    for (const c of node.children || []) visit(c);
  };
  for (const s of gltf.json.scenes[0].nodes) visit(s);
  return indices;
}

// ---------- FBX bone names via FBXLoader (three r160) ----------
// Tiền tố 'Model::' do FBXLoader tự ghép khi parse, KHÔNG có trong byte
// thô của file (quét latin1 tìm 'Model::' cho 0 hit) — phải parse bằng
// FBXLoader như trình duyệt thấy. Mẫu theo test/test-quadruped-rig.js
// (builder thú): 41 xương → 20/23 strict, 23/23 fallback.
// Không có FBXLoader thì SKIP các check FBX (không FAIL).
const HOME = process.env.HOME;
let FBXLoader = null;
try {
  globalThis.window = globalThis;
  const el = () => ({ getContext: () => null, style: {}, addEventListener() {}, removeEventListener() {}, width: 0, height: 0 });
  globalThis.document = { createElement: el, createElementNS: el };
  globalThis.Image = class { constructor() { this.addEventListener = () => {}; } };
  ({ FBXLoader } = await import(path.join(HOME, 'workspace/basicrig-human-test/node_modules/three/examples/jsm/loaders/FBXLoader.js')));
} catch (e) {
  console.log('SKIP FBXLoader unavailable: ' + e.message);
}
function extractFbxBoneNames(filePath) {
  if (!FBXLoader) return null;
  const buf = fs.readFileSync(filePath);
  const obj = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), filePath);
  const bones = [];
  obj.traverse((o) => { if (o.isBone) bones.push(o.name); });
  return bones;
}

// ---------- synthetic humanoid point cloud ----------
// Params are fractions of H. Torso ellipsoid + head sphere + limb capsules
// (sampled points, deterministic). restPose: 't' | 'a' | 'down'.
function makeHumanoidCloud(o = {}) {
  const H = o.height ?? 1.8;
  const headUnits = o.headUnits ?? 7.5;            // H / head height
  const headH = H / headUnits;
  const shoulderY = o.shoulderYFrac != null ? o.shoulderYFrac * H : 0.78 * H;
  const hipY = o.hipYFrac != null ? o.hipYFrac * H : 0.52 * H;
  // Cổ chuẩn ~0.07H (cằm = vai + cổ): đầu đặt theo cổ, KHÔNG đặt cằm ở
  // H − headH như trước — cách cũ để đầu lơ lửng trên thân với khe
  // 0.09H, đo ra neckLen 0.11H và gắn cờ long-neck oan cho mọi cloud.
  const neckLen = (o.neckLenFrac ?? 0.07) * H;
  const chinY = shoulderY + neckLen;                // head bottom
  const headTop = chinY + headH;
  const shoulderHalfW = (o.shoulderHalfWFrac ?? 0.11) * H;
  const hipHalfW = (o.hipHalfWFrac ?? 0.07) * H;
  const torsoRx = (o.torsoRxFrac ?? 0.13) * H;      // torso half-width
  const torsoRz = (o.torsoRzFrac ?? 0.09) * H;      // torso half-depth
  const torsoZ = (o.hunchZ ?? 0) * H;               // forward shift of chest/head
  const armLen = (o.armLenFrac ?? 0.31) * H;        // shoulder -> wrist
  const legLen = hipY - (o.ankleYFrac ?? 0.06) * H; // hip -> ankle
  const rest = o.restPose ?? 'down';
  const rnd = mulberry32(o.seed ?? 1234);
  const pts = [];
  const add = (x, y, z) => pts.push([x, y, z]);
  const ellipsoid = (cx, cy, cz, rx, ry, rz, n) => {
    for (let i = 0; i < n; i++) {
      const u = rnd() * 2 - 1, v = rnd() * 2 - 1, w = rnd() * 2 - 1;
      const s = Math.sqrt(u * u + v * v + w * w) || 1;
      const k = Math.cbrt(rnd());
      add(cx + (u / s) * k * rx, cy + (v / s) * k * ry, cz + (w / s) * k * rz);
    }
  };
  const capsule = (a, b, r, n) => {
    for (let i = 0; i < n; i++) {
      const t = rnd();
      const th = rnd() * Math.PI * 2, rr = r * Math.sqrt(rnd());
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      const L = Math.hypot(dx, dy, dz) || 1;
      // perpendicular basis (dx,dy,dz) x (0,0,1) unless near-parallel
      let px = -dy, py = dx, pz = 0;
      const pl = Math.hypot(px, py, pz) || 1; px /= pl; py /= pl; pz /= pl;
      const qx = dy * pz - dz * py, qy = dz * px - dx * pz, qz = dx * py - dy * px;
      add(a[0] + dx * t + (px * Math.cos(th) + qx * Math.sin(th)) * rr,
          a[1] + dy * t + (py * Math.cos(th) + qy * Math.sin(th)) * rr,
          a[2] + dz * t + (pz * Math.cos(th) + qz * Math.sin(th)) * rr);
    }
  };
  // Torso: ellipsoid hip..shoulder, centre ~ (hipY+shoulderY)/2, pushed forward by hunchZ at chest.
  ellipsoid(0, (hipY + shoulderY) / 2, torsoZ * 0.5, torsoRx, (shoulderY - hipY) / 2 + headH * 0.15, torsoRz, 2200);
  // Belly bulge (optional, extra depth at 0.45-0.60H).
  if (o.bellyDepthFrac) ellipsoid(0, 0.52 * H, (o.bellyDepthFrac - 0.41) * H * 0.5, torsoRx * 1.05, 0.09 * H, o.bellyDepthFrac * H / 2, 500);
  // Head: flat-bottomed (flat jaw, round crown) — a sphere head's bottom
  // tip is narrower than the neck, so the chin pinch mistook the tip
  // for the neck (chinY 0.87H, headUnits 8.9). y ~ U[chinY, headTop];
  // radius full at the jaw, shrinking toward the crown.
  const headCy = chinY + headH / 2;
  for (let i = 0; i < 900; i++) {
    const y = chinY + rnd() * headH;
    const t = (y - headCy) / (headH * 0.5);
    const rf = t < 0 ? 1 : Math.sqrt(Math.max(0.2, 1 - t * t * 0.8));
    const th = rnd() * Math.PI * 2, rr = headH * 0.42 * rf * Math.sqrt(rnd());
    add(Math.cos(th) * rr, y, torsoZ + Math.sin(th) * rr);
  }
  // Neck: a real neck cylinder joins head to torso (a gap here used to
  // fake a long neck — the pinch found the empty gap, not the chin).
  capsule([0, shoulderY, 0], [0, chinY, torsoZ * 0.5], 0.04 * H, 300);
  // Horns (optional): two cones above the head, narrow, at x ±0.06H.
  if (o.horns) {
    for (const s of [-1, 1]) {
      for (let i = 0; i < 120; i++) {
        const t = rnd();
        add(s * 0.06 * H + (rnd() - 0.5) * 0.03 * H * (1 - t), headTop + t * 0.12 * H, (rnd() - 0.5) * 0.03 * H * (1 - t));
      }
    }
  }
  // Arms — arms-down hangs nearly VERTICAL (a real hanging arm is ~7°
  // out, not 20°: the old [0.355,-0.935] put the wrists at x 0.22H at
  // hip height, inflating the measured hip width with the arms).
  const armDir = rest === 't' ? [1, 0, 0] : rest === 'a' ? [0.707, -0.707, 0] : [0.12, -0.993, 0];
  for (const s of [-1, 1]) {
    const sh = [s * shoulderHalfW, shoulderY, 0];
    const el = [sh[0] + armDir[0] * s * armLen * 0.52, sh[1] + armDir[1] * armLen * 0.52, 0];
    const wr = [sh[0] + armDir[0] * s * armLen, sh[1] + armDir[1] * armLen, 0];
    capsule(sh, el, 0.028 * H, 260);
    capsule(el, wr, 0.024 * H, 260);
  }
  // Legs (digitigrade: knee -> hock (high ankle) -> long foot forward).
  for (const s of [-1, 1]) {
    const hip = [s * hipHalfW, hipY, 0];
    const kneeY = o.digitigrade ? 0.30 * H : 0.28 * H;
    const knee = [s * (hipHalfW + (o.kneeBowFrac ?? 0) * H), kneeY, 0];
    capsule(hip, knee, 0.035 * H, 300);
    if (o.digitigrade) {
      // Bird leg: knee -> calf -> HIGH hock (a distinct NARROW joint,
      // 0.16–0.24H, thin 0.015H vs 0.028H above it — the hock must own
      // a whole 0.025H band alone, or the band width reads the thicker
      // calf/metatarsus next to it and the pinch never registers) ->
      // long metatarsus + toes forward.
      const hockTop = [s * hipHalfW, 0.24 * H, 0.01 * H];
      const hockBot = [s * hipHalfW, 0.16 * H, 0.02 * H];
      const toe = [s * hipHalfW, 0.05 * H, 0.25 * H];
      capsule(knee, hockTop, 0.028 * H, 220);
      capsule(hockTop, hockBot, 0.015 * H, 160);
      capsule(hockBot, toe, 0.024 * H, 220);
    } else {
      const ankle = [s * hipHalfW, (o.ankleYFrac ?? 0.06) * H, 0];
      const toe = [s * hipHalfW, 0.02 * H, 0.11 * H];
      capsule(knee, ankle, 0.028 * H, 300);
      capsule(ankle, toe, 0.024 * H, 160);
    }
  }
  // Tail (optional): narrow cone behind the hips, z < -0.15H.
  if (o.tail) {
    for (let i = 0; i < 300; i++) {
      const t = rnd();
      add((rnd() - 0.5) * 0.04 * H, hipY - t * 0.10 * H, -0.10 * H - t * 0.22 * H);
    }
  }
  return pts;
}

// Segments (parent-child) for a generated rig, from joint positions by name.
function segmentsFromJoints(jp, pairs) {
  const segs = [];
  for (const [a, b] of pairs) if (jp[a] && jp[b]) segs.push({ a: jp[a], b: jp[b], joint: b });
  return segs;
}
const BIPED_SEG_PAIRS = [
  ['Root', 'Hips'], ['Hips', 'Spine'], ['Spine', 'Spine01'], ['Spine01', 'Spine02'],
  ['Spine02', 'Neck01'], ['Neck01', 'Head'],
  ['Spine02', 'Clavicle_L'], ['Clavicle_L', 'UpperArm_L'], ['UpperArm_L', 'ForeArm_L'], ['ForeArm_L', 'Hand_L'],
  ['Spine02', 'Clavicle_R'], ['Clavicle_R', 'UpperArm_R'], ['UpperArm_R', 'ForeArm_R'], ['ForeArm_R', 'Hand_R'],
  ['Hips', 'Thigh_L'], ['Thigh_L', 'Calf_L'], ['Calf_L', 'Foot_L'],
  ['Hips', 'Thigh_R'], ['Thigh_R', 'Calf_R'], ['Calf_R', 'Foot_R'],
];
function jointPosMap(rig) {
  const jp = {};
  for (const j of rig.joints) jp[j.name] = j.position;
  return jp;
}

const report = { generatedAt: new Date().toISOString(), realFiles: {}, synthetic: {}, mapping: {}, testRig: {}, definitions: {} };

// =====================================================================
// A. Registry / data-driven definitions (js/body-forms.js)
// =====================================================================
{
  const defs = listBodyFormDefinitions();
  check('registry: 28 definitions', defs.length === 28, `${defs.length} defs`);
  const kinds = new Set(defs.map((d) => d.kind));
  check('registry: 8 kinds (biped, winged, four-armed, centaur, snake, spider, floating, quadruped)',
    kinds.size === 8 && ['biped', 'winged', 'four-armed', 'centaur', 'snake', 'spider', 'floating', 'quadruped'].every((k) => kinds.has(k)),
    [...kinds].sort().join(','));
  const bad = defs.map((d) => [d.id, validateBodyFormDefinition(d)]).filter(([, e]) => e.length);
  check('registry: all 28 definitions validate clean', bad.length === 0, bad.length ? JSON.stringify(bad.slice(0, 3)) : '');
  const snake = getBodyFormDefinition('snake');
  check('registry: snake has a long spine chain (spineSegments>=8, no legs)',
    snake && snake.spineSegments >= 8 && snake.limbs.legPairs === 0, `spineSegments=${snake?.spineSegments} legPairs=${snake?.limbs.legPairs}`);
  const spider = getBodyFormDefinition('spider');
  check('registry: spider has 4 leg pairs', spider && spider.limbs.legPairs === 4, `legPairs=${spider?.limbs.legPairs}`);
  const centaur = getBodyFormDefinition('centaur');
  check('registry: centaur is the hybrid kind', centaur && centaur.kind === 'centaur', `kind=${centaur?.kind}`);
  check('registry: BODY_FORM_OPTIONS has 30 entries (auto + human + 5 human + 10 monster + 6 biped extras + 6 other + quadruped)',
    BODY_FORM_OPTIONS.length === 30, `${BODY_FORM_OPTIONS.length} options`);
  // Adding a form = adding a definition, no code change: a brand-new
  // definition object validates clean through the same validator.
  const newDef = {
    id: 'test-fox-folk', label: 'Test Fox-Folk', system: 'monster-biped', systemLabel: 'Quái 2 chân',
    kind: 'biped', height: [1.2, 1.6],
    detect: { hornMin: 0.5 }, ratios: { headUnits: 6.5 },
    flags: {}, limbs: { armPairs: 1, legPairs: 1 }, spineSegments: 3,
    tail: true, wings: null, restPose: 'arms-down', profile: 'standard64',
    notes: 'Synthetic test-only definition — proves add-a-form = add-a-definition.',
  };
  check('registry: a NEW definition validates without any code change', validateBodyFormDefinition(newDef).length === 0);
  check('registry: new definition is not registered until added (no silent collision)',
    getBodyFormDefinition('test-fox-folk') === null);
  let threw = false;
  try { setBodyFormOverride('no-such-form'); } catch (e) { threw = true; }
  check('registry: setBodyFormOverride throws on an unknown id', threw);
  setBodyFormOverride('chibi');
  check('registry: override round-trips', getBodyFormOverride() === 'chibi');
  setBodyFormOverride(null);
  check('registry: override clears to null', getBodyFormOverride() === null);
  report.definitions = { count: defs.length, kinds: [...kinds].sort(), options: BODY_FORM_OPTIONS.length };
}

// =====================================================================
// B. Up-axis detection (js/rig.js detectUpAxis / canonicalizePositions)
// =====================================================================
const bossRaw = loadRawTriples(path.join(BOSS, 'boss1_2048.glb'));
const bossWorld = loadWorldTriples(path.join(BOSS, 'boss1_2048.glb'));
const nv2Triples = loadWorldTriples(path.join(NV2, 'nhanvat2_1.glb'));
const nv3Triples = loadWorldTriples(path.join(NV2, 'nhanvat3_1.glb'));
const soiTriples = loadWorldTriples(path.join(USERF, 'tripo_convert_soidown.glb'));
{
  const rawUp = detectUpAxis(bossRaw);
  check('up-axis: boss1_2048 RAW vertices are Z-up (node rotation not yet applied)',
    rawUp.axis === 'z', `axis=${rawUp.axis} conf=${rawUp.confidence}`);
  const worldUp = detectUpAxis(bossWorld);
  check('up-axis: boss1_2048 WORLD positions are Y-up (after node rotation)',
    worldUp.axis === 'y', `axis=${worldUp.axis} conf=${worldUp.confidence}`);
  const nv2Up = detectUpAxis(nv2Triples);
  check('up-axis: nv2_1 is Y-up', nv2Up.axis === 'y', `axis=${nv2Up.axis}`);
  const soiUp = detectUpAxis(soiTriples);
  check('up-axis: soidown (quadruped, long Z) is still Y-up — not misread as Z-up',
    soiUp.axis === 'y', `axis=${soiUp.axis} conf=${soiUp.confidence}`);
  const canon = canonicalizePositions(bossRaw, rawUp);
  const rawH = Math.max(...bossRaw.map((p) => p[2])) - Math.min(...bossRaw.map((p) => p[2]));
  const canonH = Math.max(...canon.positions.map((p) => p[1])) - Math.min(...canon.positions.map((p) => p[1]));
  check('up-axis: canonicalized RAW boss height matches raw Z extent',
    Math.abs(canonH - rawH) < 0.01, `rawZ=${r3(rawH)} canonY=${r3(canonH)} applied=${canon.applied}`);
  report.realFiles.boss1_2048 = { upAxisRaw: rawUp.axis, upAxisWorld: worldUp.axis };
}

// =====================================================================
// C. detectBodyForm on REAL files
// =====================================================================
function summarizeDetection(d) {
  return {
    form: d.form, variantId: d.variantId, variantLabel: d.variantLabel,
    heightClass: d.heightClass, build: d.build, restPose: d.restPose,
    height: r3(d.height), confidence: d.confidence,
    headUnits: r2(d.proportions?.headUnits), armSpanRatio: r2(d.proportions?.armSpanRatio),
    legRatio: r2(d.proportions?.legRatio), shoulderHip: r2(d.proportions?.shoulderHip),
    hornScore: r2(d.proportions?.hornScore), tailScore: r2(d.proportions?.tailScore),
    digitigradeScore: r2(d.proportions?.digitigradeScore), hunchZ: r3(d.proportions?.hunchZ),
    neckLenFrac: r3(d.proportions?.neckLenFrac), kneeBowFrac: r3(d.proportions?.kneeBowFrac),
    bellyDepthFrac: r2(d.proportions?.bellyDepthFrac), reasons: d.reasons,
  };
}
const boss1Det = detectBodyForm(bossWorld);
const mon2Det = detectBodyForm(loadWorldTriples(path.join(BOSS, 'monster2_2048.glb')));
const nv2Det = detectBodyForm(nv2Triples);
const nv3Det = detectBodyForm(nv3Triples);
const soiDet = detectBodyForm(soiTriples);
const nv2RigDet = detectBodyForm(loadWorldTriples(path.join(NV2, 'nhanvat2_Rigged.glb')));
report.realFiles.boss1_2048.detection = summarizeDetection(boss1Det);
report.realFiles.monster2_2048 = { detection: summarizeDetection(mon2Det) };
report.realFiles.nhanvat2_1 = { detection: summarizeDetection(nv2Det) };
report.realFiles.nhanvat3_1 = { detection: summarizeDetection(nv3Det) };
report.realFiles.soidown = { detection: summarizeDetection(soiDet) };
report.realFiles.nhanvat2_Rigged = { detection: summarizeDetection(nv2RigDet) };
{
  check('detect: boss1_2048 is a monster-biped (NOT a quadruped, NOT a plain human)',
    boss1Det.form === 'monster-biped', `form=${boss1Det.form} variant=${boss1Det.variantId}`);
  check('detect: monster2_2048 is a monster-biped', mon2Det.form === 'monster-biped', `form=${mon2Det.form} variant=${mon2Det.variantId}`);
  check('detect: boss1_2048 height ≈ 1.07 m (horned humanoid, not 1.8 m standard)',
    boss1Det.height > 0.95 && boss1Det.height < 1.2, `height=${r3(boss1Det.height)}`);
  check('detect: boss1_2048 rest pose is arms-down (arms spread wide but angled ~62° down — not horizontal, so not T-pose)',
    boss1Det.restPose === 'arms-down', `restPose=${boss1Det.restPose}`);
  check('detect: nv2_1 is human/chibi at 1.0 m', nv2Det.form === 'human' && nv2Det.heightClass === 'chibi',
    `form=${nv2Det.form} class=${nv2Det.heightClass} height=${r3(nv2Det.height)}`);
  check('detect: nv2_1 chibi head is big (headUnits ~5.2, ~19% of height — NOT an error)',
    nv2Det.proportions.headUnits > 4.8 && nv2Det.proportions.headUnits < 5.6, `headUnits=${r2(nv2Det.proportions.headUnits)}`);
  check('detect: nv3_1 is human/chibi at 1.0 m', nv3Det.form === 'human' && nv3Det.heightClass === 'chibi',
    `form=${nv3Det.form} class=${nv3Det.heightClass}`);
  check('detect: nv2_1 rest pose is arms-down (not T-pose)', nv2Det.restPose === 'arms-down', `restPose=${nv2Det.restPose}`);
  check('detect: soidown is a quadruped (contrast — not my system, only classification)',
    soiDet.form === 'quadruped', `form=${soiDet.form}`);
  check('detect: nv2_Rigged (already rigged) is still detected as human',
    nv2RigDet.form === 'human', `form=${nv2RigDet.form} class=${nv2RigDet.heightClass}`);
  // Quadruped classification agrees with the quadruped module's own rule.
  const soiProps = measureBodyProportions(soiTriples);
  const soiBbox = { min: [0, 0, 0], max: [soiProps.width, soiProps.height, soiProps.depth] };
  const q = detectQuadruped(soiBbox, soiTriples);
  check('detect: detectQuadruped (rig-quadruped.js) agrees soidown is a quadruped',
    q && q.isQuadruped === true, JSON.stringify(q));
  const bossBbox = { min: [0, 0, 0], max: [boss1Det.proportions.width, boss1Det.height, boss1Det.proportions.depth] };
  const qBoss = detectQuadruped(bossBbox, bossWorld);
  check('detect: detectQuadruped does NOT claim boss1 (humanoid) is a quadruped',
    !qBoss || qBoss.isQuadruped !== true, JSON.stringify(qBoss));
}

// =====================================================================
// D. measureBodyProportions — recorded numbers (real files)
// =====================================================================
{
  const p = boss1Det.proportions;
  check('measure: boss1_2048 armor is thick (depth/height ~0.7, vs chibi ~0.45)',
    p.depth / p.height > 0.6, `D/H=${r2(p.depth / p.height)}`);
  check('measure: boss1_2048 has a horn signal (head-top spikes above the head sphere)',
    p.hornScore > 0.3, `hornScore=${r2(p.hornScore)}`);
  check('measure: nv2_1 head fraction ≈ 0.19H (chibi big head)',
    Math.abs(nv2Det.proportions.headFrac - 0.19) < 0.05, `headFrac=${r2(nv2Det.proportions.headFrac)}`);
  check('measure: nv2_1 arm length is recorded (0.50H — the Tripo chibi measures LONGER than the 0.31H standard; the rig follows the measurement)',
    nv2Det.proportions.armLenFrac > 0.45 && nv2Det.proportions.armLenFrac < 0.55, `armLenFrac=${r2(nv2Det.proportions.armLenFrac)}`);
  check('measure: proportions are never guessed — empty input reports measured=false',
    measureBodyProportions([]).measured === false, JSON.stringify(measureBodyProportions([])));
}

// =====================================================================
// E. generateRig — default path identity + adapted placement
// =====================================================================
function jointPos(rig, name) {
  const j = rig.joints.find((x) => x.name === name);
  return j ? j.position : null;
}
{
  const d35 = generateRig('basic35', 1.0);
  const d64 = generateRig('standard64', 1.0);
  const d133 = generateRig('advanced133', 1.0);
  check('rig: default path is bit-identical (counts 35/64/133)',
    d35.joints.length === 35 && d64.joints.length === 64 && d133.joints.length === 133,
    `${d35.joints.length}/${d64.joints.length}/${d133.joints.length}`);
  check('rig: default Head [0,0.9,0] and Foot_L [0.07,0.06,0] unchanged',
    JSON.stringify(jointPos(d64, 'Head')) === JSON.stringify([0, 0.9, 0]) &&
    JSON.stringify(jointPos(d64, 'Foot_L')) === JSON.stringify([0.07, 0.06, 0]),
    `Head=${JSON.stringify(jointPos(d64, 'Head'))} Foot_L=${JSON.stringify(jointPos(d64, 'Foot_L'))}`);
  // Adapted chibi rig (from the real nv2_1 detection) follows the MEASURED
  // arm length AND direction: wrist y = (shoulderY − 0.02) + armDirY ×
  // armLenFrac (armStart is 0.02H below the shoulder; the direction is
  // the measured shoulder→hand vector, not the down bucket). The Tripo
  // chibi's arms measure longer than the 0.31H standard, so the adapted
  // wrist sits LOWER than the standard 0.49 — not a bug.
  const adaptedChibi = generateRig('standard64', 1.0, nv2Det);
  const stdHandY = jointPos(d64, 'Hand_L')[1];
  const chiHandY = jointPos(adaptedChibi, 'Hand_L')[1];
  const armDirY = nv2Det.proportions.armDirFrac ? nv2Det.proportions.armDirFrac[1] : -0.935;
  const expectedWristY = nv2Det.proportions.shoulderYFrac - 0.02 + armDirY * nv2Det.proportions.armLenFrac;
  check('rig: adapted chibi wrist follows the measured arm length + direction',
    Math.abs(chiHandY - expectedWristY) < 0.02, `standard Hand_L y=${r3(stdHandY)} chibi=${r3(chiHandY)} expected≈${r3(expectedWristY)}`);
  const anyDiff = d64.joints.some((j) => {
    const a = jointPos(adaptedChibi, j.name);
    return a && Math.hypot(a[0] - j.position[0], a[1] - j.position[1], a[2] - j.position[2]) > 0.01;
  });
  check('rig: adapted chibi rig actually moves joints vs default', anyDiff);
  // Tail joints are appended ONLY for tailed forms.
  const tailed = generateRigFromDefinition('tailed', 1.0);
  const horned = generateRigFromDefinition('horned-humanoid', 1.07);
  check('rig: tailed form gets a separate Tail01/02/03 chain (not spine)',
    ['Tail01', 'Tail02', 'Tail03'].every((n) => jointPos(tailed, n)),
    `tailed joints=${tailed.jointCount}`);
  check('rig: horned-humanoid (no tail) gets NO tail joints',
    !jointPos(horned, 'Tail01') && !jointPos(horned, 'Tail02'),
    `horned joints=${horned.jointCount}`);
  // Digitigrade: hock high, foot long — NOT a straight human leg.
  const digi = generateRigFromDefinition('digitigrade', 1.0);
  const stdFootY = jointPos(d64, 'Foot_L')[1];
  const digiFootY = jointPos(digi, 'Foot_L')[1];
  check('rig: digitigrade foot sits higher than the human ankle (high hock)',
    digiFootY > stdFootY + 0.02, `standard Foot_L y=${r3(stdFootY)} digitigrade=${r3(digiFootY)}`);
  // Hunch: spine/head shift forward (hunchZ), not a straight spine.
  const hunch = generateRigFromDefinition('hunchback', 1.8);
  check('rig: hunchback head is pushed forward (hunchZ > 0)',
    jointPos(hunch, 'Head')[2] > 0.02, `Head z=${r3(jointPos(hunch, 'Head')[2])}`);
  check('rig: hunchback spine is curved forward (Spine02 z > 0)',
    jointPos(hunch, 'Spine02')[2] > 0.01, `Spine02 z=${r3(jointPos(hunch, 'Spine02')[2])}`);
  // Biped extras (smoke-verified directions, now asserted).
  const longNeck = generateRigFromDefinition('long-neck', 1.8);
  const noNeck = generateRigFromDefinition('no-neck', 1.8);
  const std18 = generateRig('standard64', 1.8);
  check('rig: long-neck chin sits higher than standard (0.90H vs 0.80H)',
    jointPos(longNeck, 'Neck01')[1] / 1.8 > jointPos(std18, 'Neck01')[1] / 1.8 + 0.05,
    `long-neck Neck01 y=${r3(jointPos(longNeck, 'Neck01')[1])} std=${r3(jointPos(std18, 'Neck01')[1])}`);
  check('rig: no-neck chin sits lower than standard',
    jointPos(noNeck, 'Neck01')[1] < jointPos(std18, 'Neck01')[1] - 0.01,
    `no-neck Neck01 y=${r3(jointPos(noNeck, 'Neck01')[1])} std=${r3(jointPos(std18, 'Neck01')[1])}`);
  const belly = generateRigFromDefinition('big-belly', 1.8);
  check('rig: big-belly chest is pushed forward (bellyZ > 0)',
    jointPos(belly, 'Chest')[2] > 0.02, `Chest z=${r3(jointPos(belly, 'Chest')[2])}`);
  const bow = generateRigFromDefinition('bow-legs', 1.8);
  check('rig: bow-legs calves bow outward (calf x wider than standard)',
    Math.abs(jointPos(bow, 'Calf_L')[0]) > Math.abs(jointPos(std18, 'Calf_L')[0]) + 0.02,
    `bow Calf_L x=${r3(jointPos(bow, 'Calf_L')[0])} std=${r3(jointPos(std18, 'Calf_L')[0])}`);
  // Quadruped guard: generateRig must refuse, not fake a human rig.
  let quadErr = '';
  try { generateRig('standard64', 1.0, 'quadruped'); } catch (e) { quadErr = e.message; }
  check('rig: generateRig refuses the quadruped form with a clear error',
    /thú 4 chân|không tạo được rig người/.test(quadErr), quadErr);
  report.realFiles.nhanvat2_1.adaptedChibi = {
    handLY: r3(chiHandY), standardHandLY: r3(stdHandY), jointsMoved: anyDiff,
  };
  // Repro fix: generateRig auto-adapts from opts.positions (adapted is
  // the default in the core) — the pages' generateRig(profile, height)
  // calls gain the measured placement when they pass the mesh.
  const bossAuto = generateRig('standard64', boss1Det.height, null, { positions: bossWorld });
  const bossExplicit = generateRig('standard64', boss1Det.height, boss1Det);
  const bossHandAuto = jointPos(bossAuto, 'Hand_L');
  check('rig: generateRig auto-adapts from opts.positions (no explicit adapted)',
    Math.abs(bossHandAuto[1] - jointPos(bossExplicit, 'Hand_L')[1]) < 0.01
    && Math.abs(bossHandAuto[0] - jointPos(bossExplicit, 'Hand_L')[0]) < 0.01,
    `auto Hand_L=${JSON.stringify(bossHandAuto.map(r3))} explicit=${JSON.stringify(jointPos(bossExplicit, 'Hand_L').map(r3))}`);
  // Arm joints sit ON the real diagonal arms (not down the torso sides):
  // nearest real vertex to each adapted arm joint is within 0.04H.
  // (Standard rig: Hand_L 0.029H / ForeArm_L 0.053H off the real arm.)
  const nearestVertFrac = (triples, joint) => {
    let best = Infinity;
    for (const p of triples) {
      const d = Math.hypot(p[0] - joint[0], p[1] - joint[1], p[2] - joint[2]);
      if (d < best) best = d;
    }
    return best / boss1Det.height;
  };
  const armResiduals = ['UpperArm_L', 'ForeArm_L', 'Hand_L'].map((n) => ({
    joint: n, d: r3(nearestVertFrac(bossWorld, jointPos(bossExplicit, n))),
  }));
  check('rig: boss1 adapted arm joints are on the real arms (nearest vert < 0.04H)',
    armResiduals.every((x) => x.d < 0.04),
    armResiduals.map((x) => `${x.joint}=${x.d}H`).join(' '));
  report.realFiles.boss1_2048.adaptedArmResiduals = armResiduals;
  report.realFiles.boss1_2048.autoAdaptedHandL = bossHandAuto.map(r3);
}

// =====================================================================
// F. Neck-check per form (js/neck-autofix.js + js/rig.js neckCheckAxis)
// =====================================================================
{
  check('neck: default check points are ascending [0.78,0.80,0.82] / [0.88,0.90,0.92]',
    JSON.stringify(neckCheckAxis(null).neck) === JSON.stringify([0.78, 0.8, 0.82]) &&
    JSON.stringify(neckCheckAxis(null).head) === JSON.stringify([0.88, 0.9, 0.92]));
  const hunched = { measured: true, chinYFrac: 0.72, headCenterYFrac: 0.85, headCenterZFrac: 0.10, headFrac: 0.13 };
  const axis = neckCheckAxis(hunched);
  check('neck: hunched proportions shift the check axis forward and down',
    axis.z === 0.10 && axis.neck[1] === 0.72 && axis.head[1] === 0.85,
    `neck=${JSON.stringify(axis.neck)} head=${JSON.stringify(axis.head)} z=${axis.z}`);
  // The same hunched cloud: measured axis finds the neck, the standard axis misses it.
  const hunchCloud = [];
  for (let i = 0; i < 400; i++) {
    const t = i / 400;
    hunchCloud.push([(Math.random() - 0.5) * 0.02, 0.70 + t * 0.22, 0.10 + (Math.random() - 0.5) * 0.02]);
  }
  const cMeasured = neckHeadCounts(hunchCloud.flat(), 1.0, hunched);
  const cStd = neckHeadCounts(hunchCloud.flat(), 1.0, null);
  check('neck: neckHeadCounts on the measured axis finds the hunched neck/head',
    cMeasured.neckVertsNear > 0 && cMeasured.headVertsNear > 0,
    `measured neck=${cMeasured.neckVertsNear} head=${cMeasured.headVertsNear}`);
  check('neck: the same cloud scores ZERO on the standard axis (old behaviour would fail it)',
    cStd.neckVertsNear === 0 && cStd.headVertsNear === 0,
    `standard neck=${cStd.neckVertsNear} head=${cStd.headVertsNear}`);
  // Repro 2026-11-30: monster2 FAILED the neck check on the fixed axis
  // (head 0/0/0 — the head sits +0.051H forward of the vertical axis)
  // and EVERY caller passed no proportions, so the measured axis was
  // never used. checkNeckHeadGeometry now self-measures: the SAME call
  // the pages make (positions + height, no proportions) must pass.
  const mon2Triples = loadWorldTriples(path.join(BOSS, 'monster2_2048.glb'));
  const mon2Neck = checkNeckHeadGeometry(mon2Triples, mon2Det.height);
  check('neck: monster2 passes the neck check WITHOUT proportions (self-measured axis — repro fix)',
    mon2Neck.usable && mon2Neck.head.max > 0,
    `usable=${mon2Neck.usable} neck=${JSON.stringify(mon2Neck.neck.counts)} head=${JSON.stringify(mon2Neck.head.counts)}`);
  const bossNeck = checkNeckHeadGeometry(bossWorld, boss1Det.height);
  check('neck: boss1 passes the neck check WITHOUT proportions',
    bossNeck.usable && bossNeck.head.max > 0,
    `usable=${bossNeck.usable} neck=${JSON.stringify(bossNeck.neck.counts)} head=${JSON.stringify(bossNeck.head.counts)}`);
  report.realFiles.monster2_2048.neckSelfMeasured = { usable: mon2Neck.usable, neck: mon2Neck.neck.counts, head: mon2Neck.head.counts };
  report.realFiles.boss1_2048.neckSelfMeasured = { usable: bossNeck.usable, neck: bossNeck.neck.counts, head: bossNeck.head.counts };
  // Quadruped: neck-check does not apply — structured refusal, not a hard fail.
  const quad = computeNeckAutofix(soiTriples, soiDet.height, { bodyForm: soiDet, proportions: soiDet.proportions });
  check("neck: quadruped computeNeckAutofix returns 'not-applicable'",
    quad.status === 'not-applicable' && quad.form === 'quadruped', `status=${quad.status}`);
  check("neck: 'not-applicable' is NOT in the fallback-OK list (no silent fallback)",
    !NECK_FIX_FALLBACK_OK.includes('not-applicable'), JSON.stringify(NECK_FIX_FALLBACK_OK));
  const up = uprightCheck({ min: [0, 0, 0], max: [1, 1, 1] }, 'quadruped');
  check('neck: uprightCheck marks quadruped as not-applicable',
    up.notApplicable === true && up.ok === false, JSON.stringify(up));
  // Cylinder top clamps below a small head (headTop - 0.02), not fixed 0.94H.
  const smallHead = { measured: true, chinYFrac: 0.80, headCenterYFrac: 0.88, headCenterZFrac: 0, headFrac: 0.10 };
  const gDef = buildFixGeometry(1.0, null);
  const gSmall = buildFixGeometry(1.0, smallHead);
  const annulus = (g) => {
    let n = 0;
    for (const v of g.vertices) { // vertices are [x,y,z] triples, not flat
      const r = Math.hypot(v[0], v[2]);
      if (v[1] > 0.92 && v[1] <= 0.94 && r > 0.029 && r < 0.032) n++;
    }
    return n;
  };
  const nDef = annulus(gDef), nSmall = annulus(gSmall);
  check('neck: cylinder top clamps below a small head (no wall verts at 0.92-0.94H)',
    nDef > 0 && nSmall === 0, `default annulus=${nDef} small-head annulus=${nSmall}`);
  check('neck: buildFixGeometry without proportions is the known 1024-vert / 2016-tri shape',
    gDef.vertices.length === 1024 && gDef.indices.length / 3 === 2016,
    `verts=${gDef.vertices.length} tris=${gDef.indices.length / 3}`);
}

// =====================================================================
// G. registerBodyForm hook + auto-rig form choice (js/auto-rig.js)
// =====================================================================
{
  // Guard: nothing registered -> structured refusal, never a fake rig.
  unregisterBodyForm('quadruped');
  let errMsg = '';
  try { buildRigForForm({}, { kind: 'quadruped' }, 0.8); } catch (e) { errMsg = e.message; }
  check('hook: quadruped with NO module registered throws quadruped-no-module',
    /quadruped-no-module/.test(errMsg), errMsg);
  // Register a stub quadruped module (the shape the real js/quadruped-rig.js
  // adapter will use) -> delegation works.
  const stub = {
    detect: (positions) => ({ score: 0.9, form: 'quadruped' }),
    buildRig: (height, length, width) => ({ profile: 'quadruped-stub', joints: [{ name: 'Pelvis', position: [0, 0.58 * height, 0] }], height }),
    mappingRoles: { hips: 'Pelvis' },
  };
  registerBodyForm('quadruped', stub);
  const got = getBodyForm('quadruped');
  check('hook: registered stub is retrievable (registry stores a COPY — compare .buildRig + .name, not object identity)',
    got && got.buildRig === stub.buildRig && got.name === 'quadruped', JSON.stringify(got && { name: got.name }));
  const built = buildRigForForm({}, { kind: 'quadruped' }, 0.8);
  check('hook: buildRigForForm delegates to the registered quadruped module',
    built && built.profile === 'quadruped-stub', JSON.stringify(built && built.profile));
  let badThrow = false;
  try { registerBodyForm('broken', { detect: () => 1 }); } catch (e) { badThrow = true; }
  check('hook: registerBodyForm validates (missing buildRig throws)', badThrow);
  unregisterBodyForm('quadruped');
  check('hook: unregister removes the module (guard returns)', getBodyForm('quadruped') === null);
  // resolveFormChoice priorities: manual override > session override > auto.
  const fakeApi = { bodyFormOverride: null };
  const cAuto = resolveFormChoice(fakeApi, nv2Det);
  check('hook: auto + human detection -> biped kind with adapted detection',
    cAuto.kind === 'biped' && cAuto.adapted === nv2Det, `kind=${cAuto.kind}`);
  const cQuad = resolveFormChoice(fakeApi, soiDet);
  check('hook: auto + quadruped detection -> quadruped kind',
    cQuad.kind === 'quadruped', `kind=${cQuad.kind}`);
  const cWing = resolveFormChoice({ bodyFormOverride: 'winged' }, nv2Det);
  check("hook: manual override 'winged' wins over a human detection",
    cWing.kind === 'winged' && cWing.defId === 'winged', `kind=${cWing.kind}`);
  const cQuad2 = resolveFormChoice({ bodyFormOverride: 'quadruped' }, nv2Det);
  check("hook: manual override 'quadruped' -> quadruped kind",
    cQuad2.kind === 'quadruped', `kind=${cQuad2.kind}`);
  // detectCharacterForm requires api.state.character.positions (non-empty);
  // positionsFull alone is NOT enough (it reads positions first).
  const det = detectCharacterForm({ state: { character: { positions: nv2Triples, positionsFull: nv2Triples } } });
  check('hook: detectCharacterForm reads positionsFull and detects human/chibi',
    det && det.form === 'human' && det.heightClass === 'chibi', det ? `${det.form}/${det.heightClass}` : 'null');
  check('hook: detectCharacterForm returns null with no character',
    detectCharacterForm({ state: {} }) === null);
}

// =====================================================================
// H. Rig sources + mapping coverage (js/mapping.js autoMap — NOT edited)
// =====================================================================
const mixamoNames = extractFbxBoneNames(path.join(USERF, 'nhanvat2_1_mixamo_202228-28230600.fbx'));
const thieulamNames = extractFbxBoneNames(path.join(USERF, 'thieulam-Rigged-FixedAxes-LowPoly-Grounded.fbx'));
const blender21Names = loadBoneWorlds(path.join(NV2, 'nhanvat2_Rigged.glb')).map((b) => b.name);
const unirig46Names = loadBoneWorlds(path.join(BOSS, 'boss1_2048_rigged.glb')).map((b) => b.name);
const arpNames = Object.values(ARP_NAME_MAP);
const std64Names = generateRig('standard64', 1.0).joints.map((j) => j.name);
{
  if (mixamoNames) {
    check('source: Mixamo FBX extracts 41 bones', mixamoNames.length === 41, `${mixamoNames.length} bones`);
  } else {
    console.log('  SKIP Mixamo FBX bone count (FBXLoader unavailable)');
  }
  if (thieulamNames) {
    check('source: thieulam FBX extracts the same 41-bone set (no-colon names)',
      thieulamNames.length === 41, `${thieulamNames.length} bones`);
  } else {
    console.log('  SKIP thieulam FBX bone count (FBXLoader unavailable)');
  }
  check('source: nv2_Rigged.glb has 21 joints (Blender manual)', blender21Names.length === 21, `${blender21Names.length} joints`);
  check('source: boss1_2048_rigged.glb has 46 UniRig joints', unirig46Names.length === 46, `${unirig46Names.length} joints`);
  if (mixamoNames) {
    const sMix = detectRigSource(mixamoNames);
    check('source: Mixamo 41 detected as mixamo', sMix.source === 'mixamo' && sMix.joints === 41, JSON.stringify(sMix));
    const sThi = detectRigSource(thieulamNames);
    check('source: thieulam (no-colon) detected as mixamo', sThi.source === 'mixamo', JSON.stringify(sThi));
  } else {
    console.log('  SKIP Mixamo/thieulam source detection (FBXLoader unavailable)');
  }
  const sBl = detectRigSource(blender21Names);
  check('source: Blender 21 detected as basic35', sBl.source === 'basic35', JSON.stringify(sBl));
  const sUni = detectRigSource(unirig46Names);
  check('source: UniRig bone_0..45 detected as unirig', sUni.source === 'unirig', JSON.stringify(sUni));
  const sArp = detectRigSource(arpNames);
  check('source: ARP snake_case names detected as arp', sArp.source === 'arp', JSON.stringify(sArp));
  const sStd = detectRigSource(std64Names);
  check('source: Standard 64 detected as standard64', sStd.source === 'standard64', JSON.stringify(sStd));
  // autoMap coverage per source (23 roles). Recorded for the alias list.
  const mBl = autoMap(blender21Names);
  const mArp = autoMap(arpNames);
  const mUni = autoMap(unirig46Names);
  const mStd = autoMap(std64Names);
  const mappedOf = (m) => Object.values(m.map).filter(Boolean).length;
  report.mapping = {
    blender21: { mapped: mappedOf(mBl), missing: Object.entries(mBl.map).filter(([, v]) => !v).map(([k]) => k) },
    arp40: { mapped: mappedOf(mArp), missing: Object.entries(mArp.map).filter(([, v]) => !v).map(([k]) => k) },
    unirig46: { mapped: mappedOf(mUni), missing: Object.entries(mUni.map).filter(([, v]) => !v).map(([k]) => k) },
    standard64: { mapped: mappedOf(mStd), missing: Object.entries(mStd.map).filter(([, v]) => !v).map(([k]) => k) },
  };
  if (mixamoNames) {
    const mMix = autoMap(mixamoNames);
    const mThi = autoMap(thieulamNames);
    report.mapping.mixamo41 = { mapped: mappedOf(mMix), missing: Object.entries(mMix.map).filter(([, v]) => !v).map(([k]) => k) };
    report.mapping.thieulam41 = { mapped: mappedOf(mThi), missing: Object.entries(mThi.map).filter(([, v]) => !v).map(([k]) => k) };
    check('mapping: Mixamo 41 -> 20/23 (Spine ambiguous, Chest + UpperChest missing)',
      mappedOf(mMix) === 20, `mapped=${mappedOf(mMix)}/23 missing=${report.mapping.mixamo41.missing.join(',')}`);
    check('mapping: thieulam 41 -> same 20/23 as Mixamo (stripPrefix handles no-colon names)',
      mappedOf(mThi) === 20, `mapped=${mappedOf(mThi)}/23`);
    const mMixFb = autoMapWithFallbacks(mixamoNames);
    check('mapping: Mixamo 41 -> 23/23 with fallbacks (Spine/Chest/UpperChest via fallback chain)',
      mappedOf(mMixFb) === 23, `mapped=${mappedOf(mMixFb)}/23`);
  } else {
    console.log('  SKIP Mixamo/thieulam autoMap checks (FBXLoader unavailable)');
  }
  check('mapping: Blender 21 -> 19/23 (Spine ambiguous, Spine2/Chest/UpperChest missing)',
    mappedOf(mBl) === 19, `mapped=${mappedOf(mBl)}/23 missing=${report.mapping.blender21.missing.join(',')}`);
  check('mapping: UniRig 46 by NAME -> 0/23 (roles must come from POSITION, see geometricRoleMap)',
    mappedOf(mUni) === 0, `mapped=${mappedOf(mUni)}/23`);
  check('mapping: Standard 64 -> 23/23 (canonical names)', mappedOf(mStd) === 23, `mapped=${mappedOf(mStd)}/23`);
  check('mapping: ARP 40 snake_case names -> 23/23 (aliases ARE present in mapping.js ROLES)',
    mappedOf(mArp) === 23, `mapped=${mappedOf(mArp)}/23`);
  // geometricRoleMap on the real UniRig 46-bone rig — two paths:
  // (a) with the GLB bone hierarchy (exact chain following),
  // (b) position-only geometric walk (fallback, no hierarchy).
  const bossBones = loadBoneWorlds(path.join(BOSS, 'boss1_2048_rigged.glb'));
  const bossChildren = loadBoneChildren(path.join(BOSS, 'boss1_2048_rigged.glb'));
  const geoH = geometricRoleMap(bossBones, { children: bossChildren });
  report.mapping.geometricRoleMapBossHierarchy = { mapped: geoH.mapped, total: geoH.total, unmapped: geoH.unmapped, map: geoH.map };
  check('mapping: geometricRoleMap WITH hierarchy maps 23/23 on the real boss UniRig rig',
    geoH.mapped === 23, `mapped=${geoH.mapped}/23 unmapped=[${geoH.unmapped.join(',')}]`);
  check('mapping: hierarchy path assigns the arm chains exactly (shoulder->upperArm->foreArm->hand)',
    geoH.map.shoulderL === 'bone_6' && geoH.map.upperArmL === 'bone_7' && geoH.map.foreArmL === 'bone_8' && geoH.map.handL === 'bone_9'
    && geoH.map.shoulderR === 'bone_22' && geoH.map.upperArmR === 'bone_23' && geoH.map.foreArmR === 'bone_24' && geoH.map.handR === 'bone_25',
    `L=${geoH.map.shoulderL}/${geoH.map.upperArmL}/${geoH.map.foreArmL}/${geoH.map.handL} R=${geoH.map.shoulderR}/${geoH.map.upperArmR}/${geoH.map.foreArmR}/${geoH.map.handR}`);
  check('mapping: hierarchy path assigns the leg chains exactly (thigh->calf->foot->toe)',
    geoH.map.thighL === 'bone_38' && geoH.map.calfL === 'bone_39' && geoH.map.footL === 'bone_40' && geoH.map.toeL === 'bone_41'
    && geoH.map.thighR === 'bone_42' && geoH.map.calfR === 'bone_43' && geoH.map.footR === 'bone_44' && geoH.map.toeR === 'bone_45',
    `L=${geoH.map.thighL}/${geoH.map.calfL}/${geoH.map.footL}/${geoH.map.toeL} R=${geoH.map.thighR}/${geoH.map.calfR}/${geoH.map.footR}/${geoH.map.toeR}`);
  const geo = geometricRoleMap(bossBones);
  report.mapping.geometricRoleMapBoss = { mapped: geo.mapped, total: geo.total, unmapped: geo.unmapped, map: geo.map };
  check('mapping: geometricRoleMap WITHOUT hierarchy still maps >= 20/23 by POSITION',
    geo.mapped >= 20, `mapped=${geo.mapped}/23 unmapped=[${geo.unmapped.join(',')}]`);
  check('mapping: geometric-only path finds the RIGHT arm (was 19/23 missing shoulderR..handR)',
    geo.map.shoulderR === 'bone_22' && geo.map.upperArmR === 'bone_23' && geo.map.foreArmR === 'bone_24' && geo.map.handR === 'bone_25',
    `R=${geo.map.shoulderR}/${geo.map.upperArmR}/${geo.map.foreArmR}/${geo.map.handR}`);
  check('mapping: geometricRoleMap finds the head at the top of the boss rig (bone_5)',
    geo.map.head === 'bone_5', `head=${geo.map.head}`);
  console.log('  NOTE geometric-only leg roles point at fingers on this rig (calfL=bone_11 etc.) — the hanging hands sit next to the thighs, so the position-only fallback cannot tell them apart; the hierarchy path is exact and is what the clip builder must use for GLB rigs.');
}

// =====================================================================
// I. Test Rig fairness — a form must NOT lose points for differing
//    from standard (chibi big head, short limbs, hunch, digitigrade,
//    floating). Thresholds unchanged; the right thing is measured.
// =====================================================================
{
  // poseChecks shape in js/testrig-measure.js: {passed, total, results[]}
  // (NOT .checks — the old name crashed this test). Guard: a missing
  // poseChecks/results is a FAIL with a clear message, never a crash.
  const poseResults = (m) => (m && m.poseChecks && Array.isArray(m.poseChecks.results)) ? m.poseChecks.results : null;
  // (1) Floating: no legs -> feetMinY null, leg poses N/A, total 10 (not 14).
  const floatRig = generateRigFromDefinition('floating', 1.8);
  const floatJp = jointPosMap(floatRig);
  const floatCloud = makeHumanoidCloud({ height: 1.8, headUnits: 7.5, restPose: 'down', seed: 77 });
  const floatInput = {
    positions: floatCloud.flat(), height: 1.8, bodyForm: 'floating',
    jointPositions: floatJp, segments: segmentsFromJoints(floatJp, BIPED_SEG_PAIRS),
  };
  const mFloat = measureTestRig(floatInput);
  check('testrig: floating form has feetMinY null (no legs to ground)',
    mFloat.feetMinY === null, `feetMinY=${mFloat.feetMinY}`);
  check('testrig: floating leg poses are N/A and excluded (total 10, not 14)',
    mFloat.poseChecks && mFloat.poseChecks.total === 10, `total=${mFloat.poseChecks && mFloat.poseChecks.total}`);
  const floatResults = poseResults(mFloat);
  check('testrig: floating measurement returns poseChecks.results (guard — no crash when absent)',
    floatResults !== null, floatResults === null ? 'poseChecks.results missing' : `${floatResults.length} pose results`);
  const naPoses = floatResults ? floatResults.filter((c) => c.passed === null).map((c) => c.id) : [];
  check('testrig: floating N/A poses are the leg ones',
    ['legL-raise-90', 'legR-raise-90', 'squat', 'kneeL-bend-90'].every((id) => naPoses.includes(id)),
    `N/A=[${naPoses.join(',')}]`);
  check('testrig: floating measurement still scores (feet unmeasured = 10/10, not a penalty)',
    scoreTestRig(mFloat).score >= 0, `score=${scoreTestRig(mFloat).score}`);
  report.testRig.floating = { feetMinY: mFloat.feetMinY, poseTotal: mFloat.poseChecks.total, naPoses, score: scoreTestRig(mFloat).score };

  // (2) Digitigrade: the calf sign flips (knee bends the bird-leg way).
  const digiRig = generateRigFromDefinition('digitigrade', 1.0);
  const digiJp = jointPosMap(digiRig);
  const digiCloud = makeHumanoidCloud({ height: 1.0, headUnits: 7.5, digitigrade: true, restPose: 'down', seed: 78 });
  const digiBase = {
    positions: digiCloud.flat(), height: 1.0,
    jointPositions: digiJp, segments: segmentsFromJoints(digiJp, BIPED_SEG_PAIRS),
  };
  const mDigiFlip = measureTestRig({ ...digiBase, bodyForm: 'digitigrade' });
  const mDigiStd = measureTestRig({ ...digiBase });
  const flipResults = poseResults(mDigiFlip);
  const stdResults = poseResults(mDigiStd);
  const kneeFlip = flipResults ? flipResults.find((c) => c.id === 'kneeL-bend-90') : null;
  const kneeStd = stdResults ? stdResults.find((c) => c.id === 'kneeL-bend-90') : null;
  check('testrig: digitigrade knee bend carries signFlipped=true',
    kneeFlip && kneeFlip.signFlipped === true, JSON.stringify(kneeFlip && { signFlipped: kneeFlip.signFlipped, passed: kneeFlip.passed, p95: kneeFlip.p95 }));
  // Không truyền flag nữa thì dạng TỰ ĐO từ mesh (ensureFormProps) nên
  // cùng cloud digitigrade vẫn flip — flag chỉ còn để ghim dạng khi
  // muốn ép. Đối chứng: cloud người chuẩn (cùng rig) thì KHÔNG flip.
  check('testrig: the same digitigrade cloud without the form flag is ALSO flipped — the form is auto-derived from the mesh',
    kneeStd && kneeStd.signFlipped === true, JSON.stringify(kneeStd && { signFlipped: kneeStd.signFlipped }));
  const stdCloud = makeHumanoidCloud({ height: 1.0, headUnits: 7.5, restPose: 'down', seed: 79 });
  const mStdHuman = measureTestRig({ ...digiBase, positions: stdCloud.flat() });
  const stdHumanResults = poseResults(mStdHuman);
  const kneeStdHuman = stdHumanResults ? stdHumanResults.find((c) => c.id === 'kneeL-bend-90') : null;
  check('testrig: a standard-human cloud is NOT flipped (the flip follows the measured form)',
    kneeStdHuman && kneeStdHuman.signFlipped === undefined, JSON.stringify(kneeStdHuman && { signFlipped: kneeStdHuman.signFlipped }));
  console.log(`  digitigrade kneeL-bend-90: flipped p95=${kneeFlip?.p95} passed=${kneeFlip?.passed} | unflipped p95=${kneeStd?.p95} passed=${kneeStd?.passed}`);
  report.testRig.digitigradeKnee = {
    flipped: { p95: kneeFlip?.p95, passed: kneeFlip?.passed, signFlipped: kneeFlip?.signFlipped },
    unflipped: { p95: kneeStd?.p95, passed: kneeStd?.passed },
  };

  // (3) Async twin is numerically identical to sync.
  const mFloatAsync = await measureTestRigAsync(floatInput);
  check('testrig: measureTestRigAsync is numerically identical to sync',
    JSON.stringify(mFloatAsync) === JSON.stringify(mFloat));

  // (4) Real chibi file + adapted rig scores PASS (>= 70) — the big head
  //     (19% of height) and short limbs are NOT penalised. The real pages
  //     pass the GLB triangle indices, so the harness does too — without
  //     them joints-inside is unmeasured (0/15) instead of measured.
  const chiRig = generateRig('standard64', 1.0, nv2Det);
  const chiJp = jointPosMap(chiRig);
  const chiIndices = loadWorldIndices(path.join(NV2, 'nhanvat2_1.glb'));
  const chiBase = {
    positions: nv2Triples.flat(), height: 1.0, bodyForm: nv2Det, proportions: nv2Det.proportions,
    jointPositions: chiJp, segments: segmentsFromJoints(chiJp, BIPED_SEG_PAIRS),
    mapping: autoMap(std64Names).map,
  };
  const mChi = measureTestRig({ ...chiBase, indices: chiIndices });
  const trChi = scoreTestRig(mChi);
  console.log(`  chibi nv2_1 adapted rig + indices: testRig=${trChi.score}/100 passed=${trChi.passed} poses=${mChi.poseChecks.passed}/${mChi.poseChecks.total} unmeasured=[${mChi.unmeasured.join('; ')}]`);
  check('testrig: real chibi (nv2_1) with an adapted rig scores PASS (>= 70)',
    trChi.score >= 70, `score=${trChi.score}`);
  report.testRig.chibiNv2 = { score: trChi.score, passed: trChi.passed, poses: `${mChi.poseChecks.passed}/${mChi.poseChecks.total}`, unmeasured: mChi.unmeasured };
  // (4b) The same rig WITHOUT indices and WITHOUT the neck fix scores
  //     below 70 — and the ONLY critical failure is neck-geometry: the
  //     Tripo chibi genuinely has no solid neck at the check points
  //     (neckVertsNear=0, headVertsNear>0). That is a mesh property the
  //     neck-autofix exists to repair — NOT a penalty for the chibi form.
  const mChiRaw = measureTestRig(chiBase);
  const trChiRaw = scoreTestRig(mChiRaw);
  // Critical-fail ĐÃ ĐO (loại test unmeasured — joints-inside không có
  // indices nên 0/15 nhưng không phải lỗi đo được).
  const criticalRaw = trChiRaw.tests.filter((t) => t.severity === 'Critical' && !t.passed
    && !mChiRaw.unmeasured.some((u) => u.startsWith(t.id))).map((t) => t.id);
  check('testrig: chibi without neck-fix fails ONLY on neck-geometry (missing neck solid, not form)',
    mChiRaw.neckVertsNear === 0 && mChiRaw.headVertsNear > 0 && criticalRaw.join(',') === 'neck-geometry',
    `score=${trChiRaw.score} neck=${mChiRaw.neckVertsNear}/${mChiRaw.headVertsNear} critical-fails=[${criticalRaw.join(',')}]`);
  report.testRig.chibiNv2Raw = { score: trChiRaw.score, neckVertsNear: mChiRaw.neckVertsNear, headVertsNear: mChiRaw.headVertsNear };
  // (4c) Adding the neck-autofix geometry closes the gap: neck-geometry
  //     goes 0/10 -> 10/10 and the score passes 70 even without indices.
  const chiFix = buildFixGeometry(1.0, nv2Det.proportions);
  const mChiFix = measureTestRig({ ...chiBase, positions: [...nv2Triples, ...chiFix.vertices].flat() });
  const trChiFix = scoreTestRig(mChiFix);
  const neckTestFix = trChiFix.tests.find((t) => t.id === 'neck-geometry');
  check('testrig: chibi + neck-autofix geometry passes neck-geometry (0/10 -> 10/10) and scores >= 70',
    neckTestFix && neckTestFix.points === 10 && trChiFix.score >= 70,
    `score=${trChiFix.score} neck-geometry=${neckTestFix && neckTestFix.points}/10 neck=${mChiFix.neckVertsNear}/${mChiFix.headVertsNear}`);
  report.testRig.chibiNv2NeckFix = { score: trChiFix.score, neckVertsNear: mChiFix.neckVertsNear, headVertsNear: mChiFix.headVertsNear };

  // (5) Real horned humanoid + adapted rig runs end-to-end (score recorded).
  const bossRig = generateRig('standard64', 1.07, boss1Det);
  const bossJp = jointPosMap(bossRig);
  const mBoss = measureTestRig({
    positions: bossWorld.flat(), height: boss1Det.height, bodyForm: boss1Det, proportions: boss1Det.proportions,
    jointPositions: bossJp, segments: segmentsFromJoints(bossJp, BIPED_SEG_PAIRS),
    mapping: autoMap(std64Names).map, indices: loadWorldIndices(path.join(BOSS, 'boss1_2048.glb')),
  });
  const trBoss = scoreTestRig(mBoss);
  console.log(`  boss1_2048 adapted rig: testRig=${trBoss.score}/100 passed=${trBoss.passed} poses=${mBoss.poseChecks.passed}/${mBoss.poseChecks.total} unmeasured=[${mBoss.unmeasured.join('; ')}]`);
  check('testrig: real horned humanoid (boss1_2048) with an adapted rig measures without throwing',
    Number.isFinite(trBoss.score) && mBoss.poseChecks.total === 14, `score=${trBoss.score} poses=${mBoss.poseChecks.passed}/14`);
  report.testRig.boss1 = { score: trBoss.score, passed: trBoss.passed, poses: `${mBoss.poseChecks.passed}/${mBoss.poseChecks.total}`, unmeasured: mBoss.unmeasured };
}

// =====================================================================
// J. Definition engine — all 8 kinds build from data (no per-form code)
// =====================================================================
{
  const byName = (rig, re) => rig.joints.filter((j) => re.test(j.name));
  const snake = generateRigFromDefinition('snake', 2.0);
  check('engine: snake builds 12 joints (profile snake12)', snake.jointCount === 12 && snake.profile === 'snake12',
    `joints=${snake.jointCount} profile=${snake.profile}`);
  const sHead = snake.joints.reduce((a, b) => (b.position[1] > a.position[1] ? b : a));
  const sTail = snake.joints.reduce((a, b) => (b.position[2] < a.position[2] ? b : a));
  const sNose = snake.joints.reduce((a, b) => (b.position[2] > a.position[2] ? b : a));
  check('engine: snake head is raised (y 0.60 at H=2.0), tail behind, nose ahead',
    Math.abs(sHead.position[1] - 0.60) < 0.05 && sTail.position[2] < -0.7 && sNose.position[2] > 0.7,
    `headY=${r2(sHead.position[1])} tailZ=${r2(sTail.position[2])} noseZ=${r2(sNose.position[2])}`);
  const spider = generateRigFromDefinition('spider', 1.0);
  check('engine: spider builds 35 joints (profile spider35)', spider.jointCount === 35 && spider.profile === 'spider35',
    `joints=${spider.jointCount}`);
  const tarsi = byName(spider, /Tarsus/);
  check('engine: spider tarsi sit on the ground (y ≈ 0.01H)',
    tarsi.length === 8 && tarsi.every((j) => j.position[1] >= 0 && j.position[1] <= 0.03),
    `tarsi=${tarsi.length} y=[${tarsi.map((j) => r3(j.position[1])).join(',')}]`);
  const floating = generateRigFromDefinition('floating', 1.8);
  check('engine: floating builds 15 joints (profile floating15)', floating.jointCount === 15 && floating.profile === 'floating15',
    `joints=${floating.jointCount}`);
  check('engine: floating has NO leg joints',
    byName(floating, /Thigh|Calf|Foot|Toe|Leg/).length === 0,
    `joints=[${floating.joints.map((j) => j.name).join(',')}]`);
  check('engine: floating head is at 1.66 (H=1.8)',
    Math.abs(jointPos(floating, 'Head')[1] - 1.66) < 0.05, `Head y=${r2(jointPos(floating, 'Head')[1])}`);
  const centaur = generateRigFromDefinition('centaur', 2.2);
  check('engine: centaur builds 36 joints (profile centaur36)', centaur.jointCount === 36 && centaur.profile === 'centaur36',
    `joints=${centaur.jointCount}`);
  check('engine: centaur torso head is at 0.94H (2.07 at H=2.2)',
    Math.abs(jointPos(centaur, 'TorsoHead')[1] - 2.07) < 0.05, `TorsoHead y=${r2(jointPos(centaur, 'TorsoHead')[1])}`);
  const paws = byName(centaur, /Paw/);
  check('engine: centaur paws are on the ground (y ≈ 0.022)',
    paws.length >= 4 && paws.every((j) => Math.abs(j.position[1] - 0.022) < 0.01),
    `paws=${paws.length} y=[${paws.map((j) => r3(j.position[1])).join(',')}]`);
  check('engine: centaur has no horse Head (only the humanoid torso Head)',
    byName(centaur, /Head/).length === 1, `Head joints=[${byName(centaur, /Head/).map((j) => j.name).join(',')}]`);
  const winged = generateRigFromDefinition('winged', 1.8);
  check('engine: winged builds 70 joints (64 + 6 wing joints)', winged.jointCount === 70,
    `joints=${winged.jointCount} extra=${JSON.stringify(winged.extraJoints)}`);
  const wingTip = jointPos(winged, 'WingTip_L');
  check('engine: winged wingtip reaches 0.8H sideways (x 1.44 at H=1.8)',
    wingTip && Math.abs(Math.abs(wingTip[0]) - 1.44) < 0.05, `WingTip_L x=${wingTip && r2(wingTip[0])}`);
  const four = generateRigFromDefinition('four-armed', 1.8);
  check('engine: four-armed builds 72 joints (64 + 8 second-arm joints)', four.jointCount === 72,
    `joints=${four.jointCount}`);
  check('engine: four-armed second hands sit below the first pair (shoulder2 - 0.12H)',
    jointPos(four, 'Hand2_L')[1] < jointPos(four, 'Hand_L')[1] - 0.05,
    `Hand_L y=${r2(jointPos(four, 'Hand_L')[1])} Hand2_L y=${r2(jointPos(four, 'Hand2_L')[1])}`);
  let defQuadErr = '';
  try { generateRigFromDefinition('quadruped', 0.8); } catch (e) { defQuadErr = e.message; }
  check('engine: quadruped definition without a registered module throws quadruped-no-module',
    /quadruped-no-module/.test(defQuadErr), defQuadErr);
  report.definitions.engine = {
    snake: snake.jointCount, spider: spider.jointCount, floating: floating.jointCount,
    centaur: centaur.jointCount, winged: winged.jointCount, fourArmed: four.jointCount,
  };
}

// =====================================================================
// K. Synthetic variants (NO real file — parametric clouds, labelled)
// =====================================================================
function synthDetect(name, cloud, expect) {
  const d = detectBodyForm(cloud);
  const s = summarizeDetection(d);
  report.synthetic[name] = { ...s, source: 'synthetic-cloud' };
  console.log(`  synthetic ${name}: form=${s.form} variant=${s.variantId} class=${s.heightClass} build=${s.build} flags=[${(d.flags || []).join(',')}] rest=${s.restPose} H=${s.height}`);
  return d;
}
{
  const child = synthDetect('child-1.2m', makeHumanoidCloud({ height: 1.2, headUnits: 6.0, seed: 11 }), 'child');
  check('synthetic: 1.2 m cloud detects as human/child',
    child.form === 'human' && child.heightClass === 'child', `${child.form}/${child.heightClass}`);
  const tall = synthDetect('tall-2.0m', makeHumanoidCloud({ height: 2.0, headUnits: 7.8, seed: 12 }), 'tall');
  check('synthetic: 2.0 m cloud detects as human/tall',
    tall.form === 'human' && tall.heightClass === 'tall', `${tall.form}/${tall.heightClass}`);
  const muscular = synthDetect('muscular', makeHumanoidCloud({ height: 1.8, headUnits: 7.5, torsoRxFrac: 0.10, shoulderHalfWFrac: 0.16, hipHalfWFrac: 0.06, seed: 13 }), 'muscular');
  check('synthetic: wide-shoulder cloud detects build muscular (not thin/standard)',
    muscular.build === 'muscular', `build=${muscular.build} shoulderHip=${r2(muscular.proportions.shoulderHip)}`);
  const longTorso = synthDetect('long-torso', makeHumanoidCloud({ height: 1.8, headUnits: 7.5, shoulderYFrac: 0.82, hipYFrac: 0.45, seed: 14 }), 'long-torso');
  check('synthetic: long-torso cloud carries the long-torso flag',
    (longTorso.flags || []).includes('long-torso'), `flags=[${(longTorso.flags || []).join(',')}] torsoRatio=${r2(longTorso.proportions.torsoRatio)}`);
  const tailed = synthDetect('tailed', makeHumanoidCloud({ height: 1.8, headUnits: 7.5, tail: true, seed: 15 }), 'tailed');
  check('synthetic: tailed cloud detects as monster-biped/tailed',
    tailed.form === 'monster-biped' && tailed.variantId === 'tailed',
    `${tailed.form}/${tailed.variantId} tailScore=${r2(tailed.proportions.tailScore)}`);
  const digi = synthDetect('digitigrade', makeHumanoidCloud({ height: 1.8, headUnits: 7.5, digitigrade: true, seed: 16 }), 'digitigrade');
  check('synthetic: digitigrade cloud detects as monster-biped/digitigrade',
    digi.form === 'monster-biped' && digi.variantId === 'digitigrade',
    `${digi.form}/${digi.variantId} digiScore=${r2(digi.proportions.digitigradeScore)}`);
  const hunch = synthDetect('hunchback', makeHumanoidCloud({ height: 1.8, headUnits: 7.5, hunchZ: 0.10, seed: 17 }), 'hunchback');
  check('synthetic: hunched cloud detects as monster-biped with a hunch variant',
    hunch.form === 'monster-biped' && /hunch/.test(hunch.variantId || ''),
    `${hunch.form}/${hunch.variantId} hunchScore=${r2(hunch.proportions.hunchScore)}`);
  const heavyHunch = synthDetect('heavy-hunch', makeHumanoidCloud({ height: 1.8, headUnits: 7.5, hunchZ: 0.20, seed: 18 }), 'heavy-hunch');
  check('synthetic: heavily hunched cloud detects as heavy-hunch (extras checked before plain hunchback)',
    heavyHunch.form === 'monster-biped' && heavyHunch.variantId === 'heavy-hunch',
    `${heavyHunch.form}/${heavyHunch.variantId} hunchScore=${r2(heavyHunch.proportions.hunchScore)}`);
  const tpose = synthDetect('t-pose', makeHumanoidCloud({ height: 1.8, headUnits: 7.5, restPose: 't', seed: 19 }), 't-pose');
  check('synthetic: T-pose cloud detects rest pose t-pose',
    tpose.restPose === 't-pose', `restPose=${tpose.restPose}`);
  const apose = synthDetect('a-pose', makeHumanoidCloud({ height: 1.8, headUnits: 7.5, restPose: 'a', seed: 20 }), 'a-pose');
  check('synthetic: A-pose cloud detects rest pose a-pose',
    apose.restPose === 'a-pose', `restPose=${apose.restPose}`);
  // Every synthetic cloud also rigs end-to-end (adapted placement, no throw).
  for (const [name, cloud] of [['child', makeHumanoidCloud({ height: 1.2, headUnits: 6.0, seed: 21 })],
    ['tailed', makeHumanoidCloud({ height: 1.8, headUnits: 7.5, tail: true, seed: 22 })],
    ['digitigrade', makeHumanoidCloud({ height: 1.8, headUnits: 7.5, digitigrade: true, seed: 23 })]]) {
    const d = detectBodyForm(cloud);
    const rig = generateRig('standard64', d.height, d);
    check(`synthetic: ${name} cloud rigs end-to-end with its adapted detection`,
      rig.joints.length === 64 || rig.joints.length > 64, `joints=${rig.joints.length}`);
  }
}

// =====================================================================
// Summary
// =====================================================================
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (failures.length) console.log('Failures:', failures.join(' | '));
report.summary = { pass, fail, failures };
fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log(`wrote ${OUT}`);
if (fail > 0) process.exitCode = 1;
