// test-fbx-optimizer.js — test js/fbx-optimizer-app.js (pure helpers, Node-safe).
// 1) Synthetic unit tests (tiers, keep solver, texture resize, dedupe
//    material, bone usage/remap, clip selection, before/after table,
//    cancel token, step progress, .fbx validation).
// 2) REAL FBX files (READ-ONLY, never copied into the repo): minimal
//    binary-FBX node walker (inline, test-only) counts Geometry /
//    Material / Texture / Video (+ embedded bytes) / Deformer /
//    AnimationStack / LimbNode bones, extracts the largest geometry's
//    Vertices + PolygonVertexIndex, and runs the real decimate() on it
//    at the tier-solved keep ratio.
// Writes test/test-fbx-optimizer.json. Run: node test/test-fbx-optimizer.js
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  FBX_SIZE_TIERS, tierById, suggestTier,
  TEXTURE_MAX_OPTIONS, textureMaxById, downscaleDims, estimateTextureBytes,
  FBX_OPTIMIZER_RIGGED_WARNING, MAX_BYTES,
  validateFbxFile, solveKeepRatio,
  dedupeMaterialKeys, computeBoneUsage, findUnusedBones, remapSkinIndices,
  selectClips, buildCompareRows,
  OPTIMIZE_STEPS, createCancelToken, stepProgress,
  decimate, estimateGLBSize, dedupePositions, formatBytes, estimateImageBytes,
  parseFBXHeader, isFBX,
} from '../js/fbx-optimizer-app.js';

const HOME = process.env.HOME;
const NV23 = path.resolve(HOME, 'workspace/nhanvat23');
const USER_FILES = path.resolve(HOME, 'workspace/user/files');
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-fbx-optimizer.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}

// ---------- tiers ----------
console.log('=== size tiers ===');
check('4 tiers: <1MB / 700K / 500K / 300K, descending bytes',
  FBX_SIZE_TIERS.map((t) => t.id).join(',') === '1mb,700k,500k,300k' &&
  FBX_SIZE_TIERS[0].bytes === 1048576 && FBX_SIZE_TIERS[1].bytes === 700 * 1024 &&
  FBX_SIZE_TIERS[2].bytes === 500 * 1024 && FBX_SIZE_TIERS[3].bytes === 300 * 1024);
check('tierById 700k -> 716800 bytes', tierById('700k').bytes === 716800);
check('tierById unknown -> 1mb default', tierById('nope').id === '1mb');
check('suggestTier(4.7MB) -> 1mb (largest tier below file)',
  suggestTier(4727888).tier.id === '1mb' && suggestTier(4727888).alreadyMet === false);
check('suggestTier(800KB) -> 700k', suggestTier(800 * 1024).tier.id === '700k');
check('suggestTier(400KB) -> 300k', suggestTier(400 * 1024).tier.id === '300k');
check('suggestTier(200KB) -> 300k alreadyMet', suggestTier(200 * 1024).tier.id === '300k' && suggestTier(200 * 1024).alreadyMet === true);
check('MAX_BYTES = 100 MB', MAX_BYTES === 100 * 1024 * 1024);

// ---------- validate ----------
console.log('=== validate .fbx only ===');
check('validate: model.fbx 4MB ok', validateFbxFile('model.fbx', 4_000_000).ok === true);
check('validate: MODEL.FBX uppercase ok', validateFbxFile('MODEL.FBX', 1000).ok === true);
check('validate: model.glb REJECTED (FBX-only page)', validateFbxFile('model.glb', 1000).ok === false);
check('validate: model.obj REJECTED', validateFbxFile('model.obj', 1000).ok === false);
check('validate: model.stl REJECTED', validateFbxFile('model.stl', 1000).ok === false);
check('validate: model.fbx 101MB REJECTED', validateFbxFile('model.fbx', 101 * 1024 * 1024).ok === false);
check('validate: empty file REJECTED', validateFbxFile('model.fbx', 0).ok === false);

// ---------- keep solver ----------
console.log('=== solveKeepRatio ===');
{
  // nv2-like: geo ~1.9MB est, tex ~0.4MB, target 700K -> keep ~0.16.
  const s = solveKeepRatio({ estGeoBytes: 1_900_000, estTexBytes: 400_000, targetBytes: 700 * 1024 });
  check('solveKeepRatio: 700K target -> keep in (0.05, 1), willMeet',
    s.keep > 0.05 && s.keep < 1 && s.willMeet === true, `keep=${s.keep.toFixed(3)} expected=${formatBytes(s.expectedBytes)}`);
  check('solveKeepRatio: expectedBytes ≈ target (±2%)',
    Math.abs(s.expectedBytes - 700 * 1024) / (700 * 1024) < 0.02, formatBytes(s.expectedBytes));
  const already = solveKeepRatio({ estGeoBytes: 200_000, estTexBytes: 50_000, targetBytes: 1024 * 1024 });
  check('solveKeepRatio: file already under target -> keep 1', already.keep === 1 && already.willMeet === true);
  const impossible = solveKeepRatio({ estGeoBytes: 5_000_000, estTexBytes: 400_000, targetBytes: 300 * 1024 });
  check('solveKeepRatio: 300K impossible -> keep floored 0.05, willMeet=false + reason',
    impossible.keep === 0.05 && impossible.willMeet === false && impossible.reason.length > 0, impossible.reason.slice(0, 60));
  const noGeo = solveKeepRatio({ estGeoBytes: 0, estTexBytes: 1000, targetBytes: 700 * 1024 });
  check('solveKeepRatio: no geo bytes -> keep 1, no crash', noGeo.keep === 1);
  // Mixamo 4.7MB file, texture gốc 2.1MB: không resize thì mốc 700K
  // không đạt (keep chạm sàn 0.05); resize texture về 512 (2.1MB ->
  // ~130KB, tỉ lệ diện tích 1/16) thì keep ~0.24 và đạt mốc.
  const noResize = solveKeepRatio({ estGeoBytes: 2400000, estTexBytes: 2118890, targetBytes: 700 * 1024 });
  check('solveKeepRatio (real Mixamo file, no resize): keep floors 0.05, willMeet=false',
    noResize.keep === 0.05 && noResize.willMeet === false);
  const resized = solveKeepRatio({ estGeoBytes: 2400000, estTexBytes: 132000, targetBytes: 700 * 1024 });
  check('solveKeepRatio (same file, texture resized to 512): keep ~0.24, willMeet=true',
    resized.keep > 0.05 && resized.keep < 1 && resized.willMeet === true, `keep=${resized.keep.toFixed(3)}`);
}

// ---------- texture resize ----------
console.log('=== texture resize ===');
check('TEXTURE_MAX_OPTIONS: orig/2048/1024/512',
  TEXTURE_MAX_OPTIONS.map((o) => o.id).join(',') === 'orig,2048,1024,512');
check('textureMaxById 1024 -> 1024', textureMaxById('1024').maxPx === 1024);
{
  const d = downscaleDims(4096, 2048, 2048);
  check('downscaleDims 4096x2048 -> 2048x1024', d.w === 2048 && d.h === 1024 && d.needsResize === true, `${d.w}x${d.h}`);
  const d2 = downscaleDims(4096, 4096, 512);
  check('downscaleDims 4096x4096 -> 512x512', d2.w === 512 && d2.h === 512);
  const d3 = downscaleDims(1024, 1024, 2048);
  check('downscaleDims: small image NOT upscaled', d3.w === 1024 && d3.h === 1024 && d3.needsResize === false);
  const d4 = downscaleDims(2048, 1024, 0);
  check('downscaleDims: maxPx 0 (giữ nguyên) -> unchanged', d4.w === 2048 && d4.h === 1024 && d4.needsResize === false);
  check('estimateTextureBytes 1024x1024 = 4,194,304', estimateTextureBytes(1024, 1024) === 4194304);
  check('estimateTextureBytes 512x512 is 1/4 of 1024x1024',
    estimateTextureBytes(512, 512) === estimateTextureBytes(1024, 1024) / 4);
  // estimateImageBytes: đo thật từ data-URL base64, fallback w*h/2.
  const b64 = 'data:image/png;base64,' + 'A'.repeat(4000);
  check('estimateImageBytes: data-URL 4000 ký tự base64 -> 3000 bytes', estimateImageBytes({ src: b64, width: 64, height: 64 }) === 3000);
  check('estimateImageBytes: no src -> fallback w*h/2 (1024x1024 -> 524288)',
    estimateImageBytes({ width: 1024, height: 1024 }) === 524288);
  check('estimateImageBytes: empty -> 0', estimateImageBytes({}) === 0);
}

// ---------- dedupe material / bones / clips ----------
console.log('=== dedupe + bones + clips ===');
{
  const mats = [
    { name: 'skin', color: '#c8a080', map: 'tex1' },
    { name: 'skin', color: '#c8a080', map: 'tex1' },
    { name: 'cloth', color: '#334455', map: '' },
    { name: 'skin', color: '#c8a080', map: 'tex2' },
  ];
  const dd = dedupeMaterialKeys(mats);
  check('dedupeMaterialKeys: 4 -> 3 kept, 1 removed (same name+color+map only)',
    dd.kept.length === 3 && dd.removed === 1, `remap=${dd.remap.join(',')}`);
  check('dedupeMaterialKeys: same name but different map NOT merged',
    dd.remap[3] !== dd.remap[0]);
  const dd2 = dedupeMaterialKeys([]);
  check('dedupeMaterialKeys: empty -> 0 kept', dd2.kept.length === 0 && dd2.removed === 0);
}
{
  // 4 bones; bone 0/1 used, bone 2 unused (weight 0), bone 3 unused.
  const skinIndex = new Uint16Array([0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2]);
  const skinWeight = new Float32Array([1, 0, 0, 0, 0.6, 0.4, 0, 0, 0, 0, 0, 0]);
  const usage = computeBoneUsage([skinIndex], [skinWeight], 4);
  check('computeBoneUsage: bone 0/1 used, bone 2/3 unused (weight 0)',
    usage.used.join(',') === 'true,true,false,false', usage.totalWeight.map((w) => w.toFixed(1)).join(','));
  const unused = findUnusedBones(['hips', 'spine', 'finger_L', 'toe_R'], usage.used, () => []);
  check('findUnusedBones: finger_L + toe_R unused', unused.map((u) => u.name).join(',') === 'finger_L,toe_R');
  // Bone 1 is ancestor of used bone 2 -> kept even though unused itself.
  const usage2 = { used: [false, false, true] };
  const unused2 = findUnusedBones(['root', 'hips', 'spine'], usage2.used, (i) => (i === 2 ? [1, 0] : i === 1 ? [0] : []));
  check('findUnusedBones: ancestor of a used bone is KEPT',
    unused2.length === 0, unused2.map((u) => u.name).join(','));
  const remapped = remapSkinIndices(new Uint16Array([0, 1, 2, 3]), [0, -1, 1, 2]);
  check('remapSkinIndices: [0,1,2,3] with map [0,-1,1,2] -> [0,1,1,2] (removed bone keeps stale index, weight 0)',
    [...remapped].join(',') === '0,1,1,2');
  check('remapSkinIndices: null -> null', remapSkinIndices(null, [0]) === null);
}
{
  const clips = [{ name: 'Idle' }, { name: 'Walk' }, { name: 'Run' }];
  check('selectClips null -> keep all 3', selectClips(clips, null).kept.length === 3);
  const sel = selectClips(clips, ['Idle', 'Run']);
  check('selectClips [Idle,Run] -> kept 2, dropped Walk',
    sel.kept.map((c) => c.name).join(',') === 'Idle,Run' && sel.dropped.map((c) => c.name).join(',') === 'Walk');
  check('selectClips [] -> drop all', selectClips(clips, []).kept.length === 0);
}

// ---------- before/after table ----------
console.log('=== before/after table ===');
{
  const rows = buildCompareRows(
    { tris: 50000, verts: 37613, textures: 3, textureBytes: 4194304, bytes: 4727888, bones: 41, bonesKept: 41, clips: 3, clipsKept: 3, materials: 5, morphs: 2 },
    { tris: 25000, verts: 20000, textures: 3, textureBytes: 1048576, bytes: 716800, bones: 41, bonesKept: 39, clips: 3, clipsKept: 2, materials: 4, morphs: 0 },
  );
  const byLabel = Object.fromEntries(rows.map((r) => [r.label, r]));
  check('buildCompareRows: 9 rows (tris/verts/textures/texBytes/bytes/bones/clips/materials/morphs)', rows.length === 9);
  check('buildCompareRows: tris 50000 -> 25000 = -50.0%',
    byLabel['Tam giác (tris)'].deltaPct === 50 && byLabel['Tam giác (tris)'].before === '50,000');
  check('buildCompareRows: bytes 4.51 MB -> 700.0 KB',
    byLabel['Dung lượng file'].before === '4.51 MB' && byLabel['Dung lượng file'].after === '700.0 KB');
  check('buildCompareRows: bones kept 39/41 shown as after=39',
    byLabel['Xương (giữ lại / tổng)'].after === '39');
  check('buildCompareRows: clips kept 2/3 shown as after=2',
    byLabel['Clip hoạt ảnh (giữ lại / tổng)'].after === '2');
  const empty = buildCompareRows({}, {});
  check('buildCompareRows: missing numbers -> —, delta null',
    empty.every((r) => r.before === '—' && r.after === '—' && r.deltaPct === null));
}

// ---------- cancel + progress ----------
console.log('=== cancel token + progress ===');
{
  const tok = createCancelToken();
  check('createCancelToken: not cancelled initially', tok.cancelled === false);
  let threw = false;
  try { tok.throwIfCancelled(); } catch { threw = true; }
  check('createCancelToken: throwIfCancelled passes when not cancelled', threw === false);
  tok.cancel();
  check('createCancelToken: cancel() sets cancelled', tok.cancelled === true);
  threw = false;
  try { tok.throwIfCancelled(); } catch (e) { threw = e.message === 'cancelled'; }
  check('createCancelToken: throwIfCancelled throws "cancelled" after cancel()', threw === true);
  check('OPTIMIZE_STEPS: 6 steps with weights summing to 100',
    OPTIMIZE_STEPS.length === 6 && OPTIMIZE_STEPS.reduce((s, st) => s + st.weight, 0) === 100,
    OPTIMIZE_STEPS.map((s) => s.label).join(' > '));
  check('stepProgress: start 0%, end 100%', stepProgress(0, 0) === 0 && stepProgress(5, 1) === 100);
  check('stepProgress: after measure (5%) + half dedupe = 13% (5 + 7.5, rounded)',
    stepProgress(1, 0.5) === 13, `${stepProgress(1, 0.5)}%`);
  check('FBX_OPTIMIZER_RIGGED_WARNING: mentions rig accepted + GLB export, no refusal',
    FBX_OPTIMIZER_RIGGED_WARNING.includes('chấp nhận') && FBX_OPTIMIZER_RIGGED_WARNING.includes('GLB') &&
    !FBX_OPTIMIZER_RIGGED_WARNING.includes('không hỗ trợ'));
}

// ---------- decimate + dedupe on synthetic geometry ----------
console.log('=== synthetic decimate/dedupe ===');
function makeGrid(n = 20) {
  const verts = (n + 1) * (n + 1);
  const positions = new Float32Array(verts * 3);
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const v = j * (n + 1) + i;
    positions[v * 3] = i / n; positions[v * 3 + 1] = j / n;
  }
  const indices = new Uint32Array(n * n * 6);
  let k = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
    indices[k++] = a; indices[k++] = b; indices[k++] = d;
    indices[k++] = a; indices[k++] = d; indices[k++] = c;
  }
  return { positions, indices };
}
{
  const g = makeGrid(20); // 800 tris
  const d = decimate(g.positions, g.indices, 400);
  check('decimate grid 800 -> ~400 tris (±5pp)', Math.abs(d.triangles / 800 - 0.5) <= 0.05, `${d.triangles} tris`);
  // Dedupe: duplicate every vertex once (non-indexed soup with dupes).
  const dupPos = new Float32Array(g.positions.length * 2);
  dupPos.set(g.positions, 0); dupPos.set(g.positions, g.positions.length);
  const dd = dedupePositions(dupPos, null);
  check('dedupePositions: duplicated verts welded (882 -> 441)',
    dd.vertices === 441 && dd.removedVertices === 441, `${dd.vertices} verts, removed ${dd.removedVertices}`);
}

// ---------- minimal binary FBX walker (test-only) ----------
// Parses the FBX binary node tree. FBX >= 7500 uses 64-bit offsets.
// Property types: Y/C/I/F/D/L scalars, S/R length-prefixed, f/d/l/i/b
// arrays (encoding 0 = raw, 1 = zlib-deflate). Returns root children.
const ELEM_SIZE = { f: 4, d: 8, l: 8, i: 4, b: 1 };
function readArray(buf, off, type) {
  const count = buf.readUInt32LE(off); const enc = buf.readUInt32LE(off + 4); const len = buf.readUInt32LE(off + 8);
  let raw = buf.subarray(off + 12, off + 12 + len);
  if (enc === 1) raw = zlib.inflateSync(raw);
  const size = ELEM_SIZE[type];
  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    if (type === 'f') out[i] = raw.readFloatLE(i * size);
    else if (type === 'd') out[i] = raw.readDoubleLE(i * size);
    else if (type === 'l') out[i] = Number(raw.readBigInt64LE(i * size));
    else if (type === 'i') out[i] = raw.readInt32LE(i * size);
    else out[i] = raw[i];
  }
  return { values: out, next: off + 12 + len };
}
function readProperty(buf, off) {
  const type = String.fromCharCode(buf[off]);
  let o = off + 1, value;
  switch (type) {
    case 'Y': value = buf.readInt16LE(o); o += 2; break;
    case 'C': value = buf[o] !== 0; o += 1; break;
    case 'I': value = buf.readInt32LE(o); o += 4; break;
    case 'F': value = buf.readFloatLE(o); o += 4; break;
    case 'D': value = buf.readDoubleLE(o); o += 8; break;
    case 'L': value = Number(buf.readBigInt64LE(o)); o += 8; break;
    case 'S': case 'R': {
      const len = buf.readUInt32LE(o); o += 4;
      value = type === 'S' ? buf.toString('utf8', o, o + len) : buf.subarray(o, o + len);
      o += len; break;
    }
    case 'f': case 'd': case 'l': case 'i': case 'b': {
      const r = readArray(buf, o, type); value = r.values; o = r.next; break;
    }
    default: throw new Error(`FBX property type lạ: ${type} @${off}`);
  }
  return { value, next: o };
}
function parseNode(buf, off, is64) {
  const endOff = is64 ? Number(buf.readBigUInt64LE(off)) : buf.readUInt32LE(off);
  if (endOff === 0) return { node: null, next: off + (is64 ? 25 : 13) };
  const numProps = is64 ? Number(buf.readBigUInt64LE(off + 8)) : buf.readUInt32LE(off + 4);
  const propLen = is64 ? Number(buf.readBigUInt64LE(off + 16)) : buf.readUInt32LE(off + 8);
  const nameLen = buf[off + (is64 ? 24 : 12)];
  const nameStart = off + (is64 ? 25 : 13);
  const name = buf.toString('utf8', nameStart, nameStart + nameLen);
  let p = nameStart + nameLen;
  const props = [];
  for (let i = 0; i < numProps; i++) { const r = readProperty(buf, p); props.push(r.value); p = r.next; }
  const children = [];
  const propEnd = nameStart + nameLen + propLen;
  let c = propEnd;
  while (c < endOff) {
    const r = parseNode(buf, c, is64);
    if (r.node) children.push(r.node);
    c = r.next;
  }
  return { node: { name, props, children }, next: endOff };
}
function parseFBXTree(buf) {
  const header = parseFBXHeader(new Uint8Array(buf));
  const is64 = header.version >= 7500;
  const roots = [];
  let off = 27;
  while (off < buf.length) {
    const r = parseNode(buf, off, is64);
    if (!r.node) break;
    roots.push(r.node);
    off = r.next;
  }
  return { header, roots };
}
function findChild(node, name) { return (node.children || []).find((c) => c.name === name); }
function triangulate(polyIndex) {
  const tris = [];
  let poly = [];
  for (const v of polyIndex) {
    if (v < 0) { poly.push(-v - 1); for (let i = 1; i < poly.length - 1; i++) tris.push(poly[0], poly[i], poly[i + 1]); poly = []; }
    else poly.push(v);
  }
  return Uint32Array.from(tris);
}

// ---------- real FBX files ----------
console.log('\n=== real FBX files (read-only) ===');
const REAL_FILES = [
  // Task-named file: lives in ~/workspace/user/files, NOT nhanvat23.
  { path: path.join(USER_FILES, 'nhanvat2_1_mixamo_202228-28230600.fbx'), expectBonesMin: 40, decimate: true },
  { path: path.join(NV23, 'nhanvat2_Rigged_Anims.fbx'), expectBonesMin: 20, decimate: true },
  { path: path.join(NV23, 'nhanvat2_Rigged.fbx'), expectBonesMin: 20, decimate: false },
  { path: path.join(NV23, 'nhanvat3_Rigged.fbx'), expectBonesMin: 20, decimate: false },
  { path: path.join(USER_FILES, 'thieulam-Mixamo.fbx'), expectBonesMin: 30, decimate: false },
];
const results = {};
for (const spec of REAL_FILES) {
  const name = path.basename(spec.path);
  const size = fs.statSync(spec.path).size;
  const buf = fs.readFileSync(spec.path);
  check(`${name}: isFBX header OK`, isFBX(new Uint8Array(buf)) === true);
  const { header, roots } = parseFBXTree(buf);
  check(`${name}: binary FBX v${header.version} (format=${header.format})`,
    header.format === 'binary' && header.version >= 7000 && header.version <= 9000, `${formatBytes(size)}`);
  const objects = roots.find((r) => r.name === 'Objects');
  check(`${name}: Objects node present`, !!objects);
  const counts = { Geometry: 0, Material: 0, Texture: 0, Video: 0, Deformer: 0, AnimationStack: 0, Model: 0, LimbNode: 0 };
  let embeddedBytes = 0;
  let largestGeo = null; // { tris, verts, positions, indices }
  for (const child of objects?.children || []) {
    if (counts[child.name] !== undefined) counts[child.name]++;
    if (child.name === 'Model' && child.props[2] === 'LimbNode') counts.LimbNode++;
    if (child.name === 'Video') {
      const content = findChild(child, 'Content');
      if (content?.props?.[0]) embeddedBytes += content.props[0].length;
    }
    if (child.name === 'Geometry') {
      const vertsNode = findChild(child, 'Vertices');
      const polyNode = findChild(child, 'PolygonVertexIndex');
      if (vertsNode?.props?.[0] && polyNode?.props?.[0]) {
        const verts = vertsNode.props[0];
        const indices = triangulate(polyNode.props[0]);
        const tris = indices.length / 3;
        if (!largestGeo || tris > largestGeo.tris) {
          largestGeo = { tris, verts: verts.length / 3, positions: Float32Array.from(verts), indices };
        }
      }
    }
  }
  check(`${name}: ≥1 Geometry with Vertices+PolygonVertexIndex`, !!largestGeo,
    largestGeo ? `${largestGeo.tris.toLocaleString('en-US')} tris, ${largestGeo.verts.toLocaleString('en-US')} verts` : '');
  check(`${name}: LimbNode bones ≥ ${spec.expectBonesMin} (rigged)`,
    counts.LimbNode >= spec.expectBonesMin, `${counts.LimbNode} LimbNode`);
  check(`${name}: has Material + Texture nodes`,
    counts.Material >= 1 && counts.Texture >= 1, `mat=${counts.Material} tex=${counts.Texture} video=${counts.Video}`);
  const entry = {
    file: name, sizeBytes: size, size: formatBytes(size), fbxVersion: header.version,
    counts, embeddedTextureBytes: embeddedBytes,
    largestGeometry: largestGeo ? { tris: largestGeo.tris, verts: largestGeo.verts } : null,
  };
  if (largestGeo && spec.decimate) {
    // Tier-solved keep for this file: geo est from real tris/verts,
    // tex est from embedded bytes, target 700K.
    const estGeo = estimateGLBSize({ triangles: largestGeo.tris, vertices: largestGeo.verts, hasNormals: true, hasUVs: true, hasSkin: counts.LimbNode > 0 });
    const solved = solveKeepRatio({ estGeoBytes: estGeo, estTexBytes: embeddedBytes, targetBytes: 700 * 1024 });
    const t0 = Date.now();
    const d = decimate(largestGeo.positions, largestGeo.indices, Math.max(4, Math.round(largestGeo.tris * solved.keep)));
    const ms = Date.now() - t0;
    const pct = 100 * (d.triangles / largestGeo.tris);
    check(`${name}: decimate real geo to tier-solved keep ${solved.keep.toFixed(3)} -> ${pct.toFixed(1)}% tris (±5pp)`,
      Math.abs(pct - solved.keep * 100) <= 5, `${largestGeo.tris} -> ${d.triangles} tris in ${ms}ms`);
    check(`${name}: decimated output clean (no degenerate, indices in range)`,
      (() => {
        for (let t = 0; t < d.indices.length; t += 3) {
          if (d.indices[t] === d.indices[t + 1] || d.indices[t + 1] === d.indices[t + 2] || d.indices[t + 2] === d.indices[t]) return false;
          if (d.indices[t] >= d.vertices || d.indices[t + 1] >= d.vertices || d.indices[t + 2] >= d.vertices) return false;
        }
        return true;
      })());
    entry.tier700k = { keep: +solved.keep.toFixed(3), willMeet: solved.willMeet, trisAfter: d.triangles, ms };
  }
  results[name] = entry;
}

// ---------- HTML page checks (static) ----------
console.log('\n=== tools/fbx-optimizer.html (static) ===');
{
  const htmlPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'fbx-optimizer.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  check('html: import map three@0.160.0 via cdn.jsdelivr.net (three + three/addons/)',
    html.includes('https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js') &&
    html.includes('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/'));
  check('html: file input accept=".fbx" only (FBX-only page)',
    /accept="\.fbx"/.test(html) && !html.includes('accept=".glb'));
  check('html: loads ../js/fbx-optimizer-app.js as module',
    html.includes('src="../js/fbx-optimizer-app.js"'));
  check('html: tier radios 1mb/700k/500k/300k present',
    ['value="1mb"', 'value="700k"', 'value="500k"', 'value="300k"'].every((s) => html.includes(s)));
  check('html: states browser cannot export FBX directly (GLB export)',
    html.includes('không xuất FBX trực tiếp'));
  check('html: distinct buttons — optimize / cancel / export / verify (no duplicate upload button)',
    html.includes('id="btn-optimize"') && html.includes('id="btn-cancel"') &&
    html.includes('id="btn-export"') && html.includes('id="btn-verify"') && !html.includes('id="btn-upload"'));
  check('html: progress bar + clip list + rig warning placeholders present',
    html.includes('id="opt-progress"') && html.includes('id="clip-list"') && html.includes('id="rig-warning"'));
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Read-only test on real FBX files (never copied into the repo). Binary FBX node tree is walked inline (test-only walker): Geometry Vertices/PolygonVertexIndex are read raw and decimated with the real js/lod.js decimate() at the tier-solved keep ratio. The task-named file nhanvat2_1_mixamo_202228-28230600.fbx lives in ~/workspace/user/files, not ~/workspace/nhanvat23.',
  results,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
