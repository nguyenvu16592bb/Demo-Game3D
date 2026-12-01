// basicrig-units.js — pure unit helpers for the Basic Rig page
// (tools/basicrig.html, js/basicrig.js). NO DOM, NO three.js: Node-testable.
//
// Background (measured 2026-12-01, do not "fix" by guessing):
// * Mixamo FBX files on this machine ALL carry GlobalSettings
//   UnitScaleFactor = 100 and OriginalUnitScaleFactor = 1.0, yet their
//   vertex data is in METRES for the 1.8 m files (raw Y range 0.0–1.8) and
//   in CENTIMETRES for the user's live file (bbox 100 units, ~1.0 m tall).
//   The header contradicts the geometry in both directions, so a naive
//   "meters = raw x Original/100" gives 0.018 m for a 1.8 m character.
//   The headers are therefore PARSED (real binary node walk, not a regex
//   over the file) and RECORDED for diagnostics, but the metre conversion
//   follows the measured bbox-range rule already established in this repo
//   (js/fbx-viewer-app.js bboxMetersHint, js/fbx-auto-gen-ai-app.js
//   planScaleFix): raw height in [50, 300] -> cm, divide by 100;
//   raw height in [0.5, 3] -> already metres. Anything else -> unknown,
//   shown as raw units, never guessed.
// * GLB/glTF units are metres by spec, so no conversion there.

// ---------- FBX GlobalSettings parsing (real node walk) ----------
// Binary FBX node layout: endOffset + numProperties + propertyListLen
// (uint32 each for version < 7500, uint64 each for >= 7500), nameLen uint8,
// name, properties, nested nodes, null record terminator. Property types:
// C bool, Y int16, I int32, F float32, D double, L int64, S/R string/raw,
// b/f/i/d/l arrays (count, encoding, compressedLen, bytes — skipped, never
// decompressed: only scalar P-node values are needed).
const FBX_MAGIC = 'Kaydara FBX Binary';

function readString(view, off, len) {
  let s = '';
  for (let i = 0; i < len; i++) s += String.fromCharCode(view.getUint8(off + i));
  return s;
}

// Returns { unitScaleFactor, originalUnitScaleFactor, format } or null when
// the buffer is not an FBX file or the settings cannot be read. NEVER throws.
export function parseFbxUnitScale(buf) {
  try {
    if (!buf || buf.byteLength < 27) return null;
    const view = new DataView(buf);
    if (readString(view, 0, 18) !== FBX_MAGIC.slice(0, 18)) {
      return parseFbxUnitScaleAscii(buf);
    }
    const version = view.getUint32(23, true);
    const is64 = version >= 7500;
    const u32 = (o) => view.getUint32(o, true);
    const u64 = (o) => Number(view.getBigUint64(o, true));
    // Skip one property value; returns the offset just past it.
    const skipProp = (off) => {
      const t = String.fromCharCode(view.getUint8(off));
      let p = off + 1;
      switch (t) {
        case 'C': return p + 1;
        case 'Y': return p + 2;
        case 'I': case 'F': return p + 4;
        case 'D': case 'L': return p + 8;
        case 'S': case 'R': {
          const ln = u32(p);
          return p + 4 + ln;
        }
        case 'b': case 'f': case 'i': case 'd': case 'l': {
          const compLen = u32(p + 8);
          return p + 12 + compLen;
        }
        default: return -1;
      }
    };
    // Read one property value (scalars only; arrays -> null, skipped).
    const readProp = (off) => {
      const t = String.fromCharCode(view.getUint8(off));
      let p = off + 1;
      switch (t) {
        case 'C': return { value: view.getUint8(p) !== 0, next: p + 1 };
        case 'Y': return { value: view.getInt16(p, true), next: p + 2 };
        case 'I': return { value: view.getInt32(p, true), next: p + 4 };
        case 'F': return { value: view.getFloat32(p, true), next: p + 4 };
        case 'D': return { value: view.getFloat64(p, true), next: p + 8 };
        case 'L': return { value: Number(view.getBigInt64(p, true)), next: p + 8 };
        case 'S': case 'R': {
          const ln = u32(p);
          return { value: readString(view, p + 4, ln), next: p + 4 + ln };
        }
        default: return { value: null, next: skipProp(off) };
      }
    };
    // Walk one node at `off`; returns { name, props, children, end }.
    const readNode = (off) => {
      const hdr = is64 ? 24 : 12;
      if (off + hdr + 1 > buf.byteLength) return null;
      const end = is64 ? u64(off) : u32(off);
      const numProps = is64 ? u64(off + 8) : u32(off + 4);
      const plistLen = is64 ? u64(off + 16) : u32(off + 8);
      if (end <= off || end > buf.byteLength || numProps > 10000) return null;
      const nameLen = view.getUint8(off + hdr);
      const name = readString(view, off + hdr + 1, nameLen);
      let p = off + hdr + 1 + nameLen;
      const props = [];
      for (let i = 0; i < numProps; i++) {
        if (p >= buf.byteLength) return null;
        const r = readProp(p);
        if (r.next < 0 || r.next > buf.byteLength) return null;
        props.push(r.value);
        p = r.next;
      }
      if (p !== off + hdr + 1 + nameLen + plistLen) return null;
      const children = [];
      const nullLen = is64 ? 25 : 13;
      while (p < end) {
        if (p + nullLen <= end && view.getBigUint64(p, true) === 0n) break;
        const child = readNode(p);
        if (!child) return null;
        children.push(child);
        p = child.end;
      }
      return { name, props, children, end };
    };
    let off = 27;
    let guard = 0;
    while (off < buf.byteLength && guard++ < 512) {
      if (off + 13 <= buf.byteLength && view.getBigUint64(off, true) === 0n) break;
      const node = readNode(off);
      if (!node) return null;
      if (node.name === 'GlobalSettings') {
        let unit = null, orig = null;
        for (const ch of node.children) {
          if (ch.name !== 'Properties70') continue;
          for (const pr of ch.children) {
            if (pr.name !== 'P' || !pr.props.length) continue;
            const key = pr.props[0];
            const val = pr.props.length >= 5 ? pr.props[4] : null;
            if (typeof val !== 'number' || !Number.isFinite(val)) continue;
            if (key === 'UnitScaleFactor') unit = val;
            if (key === 'OriginalUnitScaleFactor') orig = val;
          }
        }
        return { unitScaleFactor: unit, originalUnitScaleFactor: orig, format: 'binary' };
      }
      off = node.end;
    }
    return { unitScaleFactor: null, originalUnitScaleFactor: null, format: 'binary' };
  } catch {
    return null;
  }
}

// ASCII FBX fallback: parse the P-records, not a bare number.
// Lines look like:  P: "UnitScaleFactor", "double", "Number", "", 100
function parseFbxUnitScaleAscii(buf) {
  try {
    const bytes = new Uint8Array(buf);
    const head = bytes.slice(0, Math.min(bytes.length, 1 << 20));
    const text = new TextDecoder('latin1').decode(head);
    if (!text.includes('GlobalSettings')) return null;
    const pick = (key) => {
      const m = text.match(new RegExp(`P:\\s*"${key}",\\s*"double",\\s*"Number",\\s*"",\\s*(-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)`));
      return m ? Number(m[1]) : null;
    };
    const unit = pick('UnitScaleFactor');
    const orig = pick('OriginalUnitScaleFactor');
    if (unit == null && orig == null) return null;
    return { unitScaleFactor: unit, originalUnitScaleFactor: orig, format: 'ascii' };
  } catch {
    return null;
  }
}

// ---------- raw bbox height -> metres ----------
// Returns { meters: number|null, basis } where basis is one of:
// 'glb-m' (glTF metres), 'fbx-cm' (raw 50..300 -> cm), 'fbx-m' (raw 0.5..3),
// 'unknown' (meters null — caller must show raw units, never guess).
export function metersFromRawHeight(rawHeight, kind, unit) {
  if (!Number.isFinite(rawHeight) || rawHeight <= 0) return { meters: null, basis: 'unknown' };
  if (kind === 'glb' || kind === 'gltf') return { meters: rawHeight, basis: 'glb-m' };
  if (kind === 'fbx') {
    if (rawHeight >= 50 && rawHeight <= 300) return { meters: rawHeight / 100, basis: 'fbx-cm' };
    if (rawHeight >= 0.5 && rawHeight <= 3) return { meters: rawHeight, basis: 'fbx-m' };
    return { meters: null, basis: 'unknown' };
  }
  return { meters: null, basis: 'unknown' };
}

// Short Vietnamese note explaining the basis, for the Step-1 result line.
// `unit` is the parseFbxUnitScale() result (may be null).
export function describeUnitBasis(basis, rawHeight, unit) {
  const hdr = unit && (unit.unitScaleFactor != null || unit.originalUnitScaleFactor != null)
    ? ` (FBX UnitScaleFactor ${unit.unitScaleFactor ?? '?'}, gốc ${unit.originalUnitScaleFactor ?? '?'})`
    : '';
  switch (basis) {
    case 'fbx-cm':
      return `đơn vị file là cm (cao thô ${rawHeight.toFixed(1)} → ${(rawHeight / 100).toFixed(2)} m)${hdr}`;
    case 'fbx-m':
      return `đơn vị file đã là m${hdr}`;
    case 'glb-m':
      return 'GLB dùng đơn vị m';
    default:
      return `không rõ đơn vị (cao thô ${rawHeight.toFixed(2)})${hdr}`;
  }
}
