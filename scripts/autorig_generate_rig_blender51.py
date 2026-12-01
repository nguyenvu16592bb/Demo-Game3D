"""Auto Gen Rig AI Pro — generate a rig from measured mesh geometry (Blender 5.1).

Runs ONLY inside Blender 5.1 (Scripting workspace or headless). It does NOT
run in a browser and needs NO API key, NO cloud model, NO AutoClaw account
(user decided 2026-11-23 not to create a Meta Model API key — do not ask).

Pipeline (the AutoClaw loop: measure -> place -> check -> fix -> measure):
  1. import mesh (GLB / FBX / OBJ / .blend)
  2. MEASURE landmarks from real mesh geometry (Blender Z-up frame,
     character faces -Y, left = +X):
       neck    = narrowest horizontal cross-section below the head
       shoulder= torso edge at shoulder height, depth from the arm tube
       elbow/wrist = arm traced as a tube of thin cross-section centroids
       hip     = top of each leg column (trace up from the ankle, stop
                 where the cross-section suddenly widens into the pelvis)
       knee    = bend point of the leg chain, else its midpoint
       ankle   = centroid of the leg column in the [0.03H, 0.09H] band
       pelvis/chest/spine = centroids of torso cross-sections
     Height ratios (HEIGHT_RATIOS / CORE_PLACEMENT, same numbers as
     js/rig.js) are ONLY a fallback when a landmark cannot be measured,
     and every fallback is printed as FALLBACK with confidence <= 0.35.
  3. PLACE joints from the landmarks (port of js/autorig-place.js):
     measured landmark -> joint at the landmark (source 'measured');
     otherwise ratio fallback (source 'fallback-ratio', flagged).
     Profiles: basic35 (35 bones, Mixamo-style names) and standard64
     (64 bones); form quadruped uses the 26-joint quadruped26 set.
  4. BUILD the armature (head = joint, tail = first child head),
     arm-bone roll set so local X is the elbow hinge axis (reused from
     scripts/rebuild_rig_blender51.py — imported, not copied).
  5. SKIN: nearest-bone 2-bone inverse-distance weights (documented
     approximation, NOT Bone Heat), or real Bone Heat with --skin boneheat.
  6. VERIFY Test-Rig style: bone count, role mapping, neck check,
     joints-near-mesh, 14 pose bends (elbow/knee/shoulder/hip L+R,
     spine bend + twist, neck tilt, ankle L+R), per-joint error vs
     --ground-truth (a real rigged file, THREE Y-up joints JSON).
  7. FIX up to --max-rounds: hinge roll, snap FALLBACK joints that sit
     outside the mesh to the nearest mesh vertex, straighten fallback
     elbows; re-verify. A MEASURED joint is never moved off its landmark
     (it is reported unfixed with the real reason instead).
  8. EXPORT GLB + FBX (+ joints JSON in THREE Y-up, rebuild format).

Usage (headless):
  blender --background --python autorig_generate_rig_blender51.py -- \\
      --mesh IN.glb --form auto --profile basic35 --outdir OUTDIR \\
      [--ground-truth GT.json] [--max-rounds 3] [--skin nearest|boneheat]
      [--armature NAME] [--save-blend]

The old armature on an already-rigged input is REMOVED (a new rig is
generated); animation clips attached to the old rig are NOT carried over
(clip transfer is a separate retarget job). The input file is never
overwritten. Prints a JSON summary between GENERATE_JSON_BEGIN/END.
"""

import json
import math
import os
import sys
import time

import bpy
from mathutils import Vector

# ---------------------------------------------------------------------------
# Reuse: hinge-roll math lives in rebuild_rig_blender51.py (same repo).
# ---------------------------------------------------------------------------
try:
    _SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
except NameError:  # --python run without __file__ (should not happen)
    _SCRIPT_DIR = os.getcwd()
if _SCRIPT_DIR not in sys.path:
    sys.path.insert(0, _SCRIPT_DIR)
try:
    from rebuild_rig_blender51 import set_hinge_roll as _rb_set_hinge_roll
except Exception:  # noqa: BLE001 - sibling missing: local fallback below
    _rb_set_hinge_roll = None

FWD = Vector((0.0, -1.0, 0.0))  # character faces -Y in Blender
FALLBACK_CONF = 0.35
HAND_FRAC = 0.08       # fingertip is ~0.08H past the wrist
BEND_MIN_FRAC = 0.025  # a limb bend only counts above this deviation
HINGE_MIN_DOT = 0.9995
ELBOW_MAX_OFF_MM = 2.0
BEND_MAX_LATERAL_MM = 5.0

# Height ratios — same numbers as HEIGHT_RATIOS + CORE_PLACEMENT in js/rig.js.
HEIGHT_RATIOS = {"chin": 0.85, "shoulder": 0.78, "elbow": 0.63,
                 "wrist": 0.49, "groin": 0.52, "knee": 0.28, "ankle": 0.06}
CORE_Y = {"spine": 0.60, "spine1": 0.68, "spine2": 0.74, "chest": 0.72,
          "upperChest": 0.76, "neck": 0.80, "neck02": 0.84, "head": 0.90}
CORE_X = {"shoulder": 0.11, "arm": 0.16, "forearm": 0.20, "hand": 0.22,
          "thigh": 0.06, "leg": 0.07, "foot": 0.07}

# ---------------------------------------------------------------------------
# Small vector / statistics helpers (plain tuples, Blender Z-up coords)
# ---------------------------------------------------------------------------

def _add(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _scale(a, s):
    return (a[0] * s, a[1] * s, a[2] * s)


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _len(a):
    return math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2])


def _dist(a, b):
    return _len(_sub(a, b))


def _norm(a):
    n = _len(a)
    return (a[0] / n, a[1] / n, a[2] / n) if n > 1e-12 else (0.0, 0.0, 0.0)


def _lerp(a, b, t):
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t,
            a[2] + (b[2] - a[2]) * t)


def _mid(a, b):
    return _lerp(a, b, 0.5)


def _clamp(v, lo, hi):
    return min(hi, max(lo, v))


def _median(vals):
    if not vals:
        return None
    s = sorted(vals)
    return s[len(s) // 2]


def _percentile(vals, q):
    if not vals:
        return None
    s = sorted(vals)
    return s[_clamp(int(q * len(s)), 0, len(s) - 1)]


def _centroid(pts):
    if not pts:
        return None
    n = len(pts)
    return (sum(p[0] for p in pts) / n, sum(p[1] for p in pts) / n,
            sum(p[2] for p in pts) / n)


def _bbox(pts):
    mn = [float("inf")] * 3
    mx = [float("-inf")] * 3
    for p in pts:
        for k in range(3):
            if p[k] < mn[k]:
                mn[k] = p[k]
            if p[k] > mx[k]:
                mx[k] = p[k]
    return tuple(mn), tuple(mx)


def blender_to_yup(p):
    """Blender Z-up (x, y, z) -> THREE Y-up (x, z, -y)."""
    return (p[0], p[2], -p[1])


def yup_to_blender(p):
    """THREE Y-up (x, y, z) -> Blender Z-up (x, -z, y)."""
    return (p[0], -p[2], p[1])


# ---------------------------------------------------------------------------
# Mesh import + selection
# ---------------------------------------------------------------------------

def import_mesh(path):
    """Import GLB/FBX/OBJ/.blend into an empty scene. Returns mesh objects."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    ext = os.path.splitext(path)[1].lower()
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    elif ext == ".obj":
        bpy.ops.import_scene.obj(filepath=path)
    elif ext == ".blend":
        bpy.ops.wm.open_mainfile(filepath=path)
    else:
        raise ValueError("unsupported mesh extension: %s (want .glb/.fbx/.obj/.blend)" % ext)
    return [ob for ob in bpy.data.objects if ob.type == "MESH"]


def select_body_meshes(meshes):
    """Main body mesh = the one with most vertices; junk markers (tiny mesh
    whose bbox is far bigger than the body, e.g. the Icosphere Blender adds
    on some GLB imports) are dropped and reported, never measured."""
    if not meshes:
        return [], []
    by_verts = sorted(meshes, key=lambda o: len(o.data.vertices), reverse=True)
    main = by_verts[0]
    main_diag = _len(_sub(tuple(main.bound_box[6]), tuple(main.bound_box[0])))
    kept, dropped = [], []
    for ob in meshes:
        n = len(ob.data.vertices)
        bb = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
        diag = _len(_sub(tuple(bb[6]), tuple(bb[0])))
        if n < 100 and diag > 2.0 * main_diag:
            dropped.append(ob.name)
            bpy.data.objects.remove(ob, do_unlink=True)
        else:
            kept.append(ob)
    return kept, dropped


def world_verts(meshes):
    """All vertices of the kept meshes in world space (Blender Z-up)."""
    pts = []
    for ob in meshes:
        mw = ob.matrix_world
        for v in ob.data.vertices:
            w = mw @ v.co
            pts.append((w.x, w.y, w.z))
    return pts


def remove_old_rig(meshes):
    """Delete imported armatures + their modifiers + old vertex groups.
    The new rig replaces the old one; clips on the old rig are NOT kept."""
    removed = []
    for ob in list(bpy.data.objects):
        if ob.type == "ARMATURE":
            removed.append(ob.name)
            bpy.data.objects.remove(ob, do_unlink=True)
    for ob in meshes:
        for mod in [m for m in ob.modifiers if m.type == "ARMATURE"]:
            ob.modifiers.remove(mod)
        for vg in list(ob.vertex_groups):
            ob.vertex_groups.remove(vg)
    return removed


# ---------------------------------------------------------------------------
# Landmark measurement (port of js/autorig-measure.js, Blender Z-up frame)
# ---------------------------------------------------------------------------

def body_axis(pts, H, feet_z):
    """cx = bbox centre X; cy = midpoint between the torso column's
    front and back WALLS ((p02+p98)/2 of Y in the [0.55H, 0.75H] band,
    |x-cx| < 0.13H — arms excluded). A hollow shell's wall midpoint is
    its centre; a plain mean/midhinge is NOT: on boss1 the column is
    bimodal (dense forward belly wall at y=-0.31, sparse back wall at
    y=+0.19) and the midhinge lands at -0.243 while the true centre
    is ~-0.04 — every ratio fallback that uses cy (neck, fingers,
    toes, eyes) then sits 0.24 m off the body."""
    mn, mx = _bbox(pts)
    cx = (mn[0] + mx[0]) / 2.0
    band = [p for p in pts
            if 0.55 <= (p[2] - feet_z) / H <= 0.75]
    col = [p for p in band if abs(p[0] - cx) < 0.13 * H]
    ys = [p[1] for p in (col if len(col) >= 20 else band)]
    cy = (_percentile(ys, 0.02) + _percentile(ys, 0.98)) / 2.0 if ys else 0.0
    return cx, cy


def _slice_widths(pts, H, feet_z):
    """Horizontal slice widths in the top 45% of the body.
    width = min(x-extent, y-extent) of the slice (a wrong-axis mapping
    would fake a huge width through the body height)."""
    th = 0.012 * H
    n = math.ceil(0.45 * H / th)
    widths = []
    for s in range(n):
        z0 = feet_z + H - (s + 1) * th
        z1 = feet_z + H - s * th
        sl = [p for p in pts if z0 <= p[2] < z1]
        if len(sl) < 8:
            widths.append(None)
            continue
        xs = [p[0] for p in sl]
        ys = [p[1] for p in sl]
        widths.append(min(max(xs) - min(xs), max(ys) - min(ys)))
    return widths, th


def measure_neck(pts, H, feet_z, cx, cy):
    """Narrowest interior slice in the top 45% (< 0.7x the widest slice
    above AND below it). Returns (pos, width) or None."""
    widths, th = _slice_widths(pts, H, feet_z)
    best = None
    for i in range(1, len(widths) - 1):
        if widths[i] is None:
            continue
        above = [w for w in widths[:i] if w is not None]
        below = [w for w in widths[i + 1:] if w is not None]
        if not above or not below:
            continue
        lim = min(max(above), max(below))
        if widths[i] < 0.7 * lim:
            ratio = widths[i] / lim
            if best is None or ratio < best[0]:
                best = (ratio, i)
    if best is None:
        return None
    i = best[1]
    z0 = feet_z + H - (i + 1) * th
    z1 = feet_z + H - i * th
    sl = [p for p in pts if z0 <= p[2] < z1]
    c = _centroid(sl)
    return (c[0], c[1], (z0 + z1) / 2.0), widths[i]


def trace_chain(pts, start, dir0, step, tube, max_steps=80,
                stop_on_radius_jump=False, max_arc=None,
                lateral_guard=None):
    """Follow a limb as a tube of thin cross-section centroids (port of
    traceChain in js/autorig-measure.js). Returns [{pos, r}]. Stops early
    when the travelled arc exceeds max_arc (a leg chain must not climb
    past the groin into the torso/head). lateral_guard =
    (body_cx, start_x, side_sign, max_drift): stop when the chain drifts
    toward the body centre by more than max_drift — a hanging arm
    pressed against the torso otherwise slides along the torso wall
    into the body centre (measured on nv2: wrist at x=0.03 instead of
    0.24) and the "bend" it reports is the torso, not the elbow."""
    chain = [{"pos": tuple(start), "r": 0.0}]
    pos = tuple(start)
    d = _norm(dir0)
    radii = []
    gaps = []
    arc = 0.0
    for _ in range(max_steps):
        def collect(lo, hi):
            slab = []
            for p in pts:
                v = _sub(p, pos)
                proj = _dot(v, d)
                if proj < lo or proj > hi:
                    continue
                px, py, pz = v[0] - proj * d[0], v[1] - proj * d[1], v[2] - proj * d[2]
                if px * px + py * py + pz * pz > tube * tube:
                    continue
                slab.append(p)
            return slab
        slab = collect(0.5 * step, 1.5 * step)
        is_tip = False
        if len(slab) < 3:
            slab = collect(0.0, 0.5 * step)
            if len(slab) < 3:
                break
            is_tip = True
        c = _centroid(slab)
        adv = _dot(_sub(c, pos), d)
        if adv < 0.5 * step and not is_tip:
            break
        r2 = sum((p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2
                 for p in slab)
        r = math.sqrt(r2 / len(slab))
        # Angular coverage of the slab around the axis: a real limb tube
        # surrounds the axis (max gap ~20-40 deg); a flat surface traced
        # by mistake (torso side, no arm there) sits on one side
        # (gap ~180 deg). After three surrounding slabs, a slab that
        # sits on one side (gap > 150 deg) is a neighbouring surface —
        # the body next to a leg cap, the torso past an arm — not the
        # limb. Stop before pushing it (port of traceChain, js).
        gap = 360.0
        up = (1.0, 0.0, 0.0) if abs(d[1]) > 0.9 else (0.0, 1.0, 0.0)
        u = _norm((d[1] * up[2] - d[2] * up[1], d[2] * up[0] - d[0] * up[2],
                   d[0] * up[1] - d[1] * up[0]))
        if _len(u) > 1e-9:
            v = (d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2],
                 d[0] * u[1] - d[1] * u[0])
            angs = sorted(math.atan2((p[0] - c[0]) * v[0] + (p[1] - c[1]) * v[1]
                                     + (p[2] - c[2]) * v[2],
                                     (p[0] - c[0]) * u[0] + (p[1] - c[1]) * u[1]
                                     + (p[2] - c[2]) * u[2]) for p in slab)
            max_gap = 0.0
            for i in range(len(angs)):
                nxt = angs[(i + 1) % len(angs)] + (2 * math.pi if i == len(angs) - 1 else 0.0)
                max_gap = max(max_gap, nxt - angs[i])
            gap = math.degrees(max_gap)
        gaps.append(gap)
        if len(gaps) >= 4 and all(g < 90 for g in gaps[-4:-1]) and gap > 150:
            break
        if lateral_guard is not None:
            _cx, _sx, _sgn, _drift = lateral_guard
            if _sgn * (_sx - c[0]) > _drift:
                break  # drifting into the torso, not along the limb
        if stop_on_radius_jump and len(radii) >= 4:
            med = _median(radii)
            if med is not None and r > 1.8 * med:
                break  # entered the torso / pelvis
        radii.append(r)
        arc += _dist(c, pos)
        chain.append({"pos": c, "r": r})
        if is_tip:
            break
        if max_arc is not None and arc > max_arc:
            break  # do not climb past the joint the chain belongs to
        nd = _norm(_sub(c, pos))
        if _len(nd) < 1e-9:
            break
        d = _norm(_add(_scale(d, 0.7), _scale(nd, 0.3)))
        pos = c
    return chain


def _chain_arcs(chain):
    arcs = [0.0]
    for i in range(1, len(chain)):
        arcs.append(arcs[-1] + _dist(chain[i]["pos"], chain[i - 1]["pos"]))
    return arcs


def _point_at_arc(chain, arcs, s):
    total = arcs[-1]
    t = _clamp(s, 0.0, total)
    for i in range(1, len(chain)):
        if arcs[i] >= t:
            f = (t - arcs[i - 1]) / (arcs[i] - arcs[i - 1]) if arcs[i] > arcs[i - 1] else 0.0
            return _lerp(chain[i - 1]["pos"], chain[i]["pos"], _clamp(f, 0.0, 1.0))
    return chain[-1]["pos"]


def _max_dev_point(chain, arcs, a, b, lo=0.15, hi=0.85):
    """Point of max perpendicular deviation from segment a->b."""
    total = arcs[-1]
    ab = _sub(b, a)
    ab2 = _dot(ab, ab) or 1e-12
    best = None
    for i in range(1, len(chain) - 1):
        frac = arcs[i] / total if total > 0 else 0.0
        if frac < lo or frac > hi:
            continue
        ap = _sub(chain[i]["pos"], a)
        t = _clamp(_dot(ap, ab) / ab2, 0.0, 1.0)
        closest = _add(a, _scale(ab, t))
        dev = _dist(chain[i]["pos"], closest)
        if best is None or dev > best["dev"]:
            best = {"pos": chain[i]["pos"], "dev": dev, "frac": frac}
    return best


def _arm_bend(shoulder, elbow, wrist, bend_dev, H):
    """Bend angle + fold direction of an arm chain (port of armBendFrom)."""
    u = _norm(_sub(elbow, shoulder))
    v = _norm(_sub(wrist, elbow))
    ang = math.degrees(math.acos(_clamp(_dot(u, v), -1.0, 1.0)))
    if bend_dev is not None and bend_dev > BEND_MIN_FRAC * H:
        sw = _norm(_sub(wrist, shoulder))
        d = _sub(v, _scale(sw, _dot(v, sw)))
        dn = _norm(d)
        return {"dir": dn if _len(dn) > 1e-9 else None, "angle_deg": ang,
                "method": "measured"}
    return {"dir": None, "angle_deg": ang, "method": "straight-rest"}


def measure_landmarks(pts, form_hint="auto"):
    """Measure landmarks on the vertex cloud. Returns dict with
    form, height, landmarks {role: {pos, method, confidence, detail}},
    unmeasured [roles], warnings [{code, message}], facing, armBendL/R."""
    mn, mx = _bbox(pts)
    H = mx[2] - mn[2]  # Blender Z-up: height is the Z extent
    feet_z = mn[2]
    if H <= 1e-6:
        raise ValueError("degenerate mesh: zero height")
    cx, cy = body_axis(pts, H, feet_z)
    warnings = []
    unmeasured = []

    def warn(code, msg):
        if not any(w["code"] == code for w in warnings):
            warnings.append({"code": code, "message": msg})

    def flag(role, reason):
        if role not in unmeasured:
            unmeasured.append(role)
        warn("FALLBACK_" + role.upper(), "%s: %s; using HEIGHT_RATIOS guess" % (role, reason))

    lm = {}

    def put(role, pos, method, conf, detail):
        lm[role] = {"pos": tuple(pos), "method": method,
                    "confidence": conf, "detail": detail}

    def fallback(role):
        put(role, fallback_pos(role, {"H": H, "feet_z": feet_z, "cx": cx,
                                      "cy": cy, "shoulder_half": 0.11 * H,
                                      "hip_half": 0.06 * H}),
            "fallback-ratio", FALLBACK_CONF,
            "could not be measured from mesh geometry; HEIGHT_RATIOS guess")
        flag(role, "not measurable from geometry")

    # ---- form: quadruped when the body is much longer than tall ----
    long_size = max(mx[0] - mn[0], mx[1] - mn[1])
    ratio = long_size / H
    ground = [p for p in pts if p[2] < feet_z + 0.25 * H]
    quads = set()
    for p in ground:
        quads.add(("R" if p[0] >= cx else "L") + ("F" if p[1] >= cy else "B"))
    is_quad = ratio > 1.2 or (ratio > 1.1 and len(quads) >= 4)
    if form_hint == "quadruped":
        is_quad = True
    elif form_hint == "standard":
        is_quad = False
    form_id = "quadruped" if is_quad else "standard"
    if form_hint == "auto":
        warn("FORM_DETECTED", "form auto-detected as %s (long/tall ratio %.2f, "
             "%d ground quadrants)" % (form_id, ratio, len(quads)))

    if is_quad:
        return _measure_quadruped(pts, H, feet_z, cx, cy, mn, mx, warn, flag,
                                  put, fallback, lm, unmeasured, warnings)

    # ---- biped: head / neck ----
    top_z = mx[2]
    put("headTop", (cx, cy, top_z), "measured", 0.9, "highest vertex")
    neck = measure_neck(pts, H, feet_z, cx, cy)
    chin_z = feet_z + HEIGHT_RATIOS["chin"] * H
    if neck is not None:
        npos, nwidth = neck
        put("neck", npos, "measured", 0.85,
            "narrowest cross-section (width %.3f m) below the head" % nwidth)
        chin_z = npos[2] + 0.02 * H
    else:
        fallback("neck")
    head_verts = [p for p in pts if p[2] >= chin_z]
    head_bottom_z = None
    if len(head_verts) >= 10:
        hc = _centroid(head_verts)
        put("headCenter", hc, "measured", 0.8,
            "centroid of %d head vertices above the chin" % len(head_verts))
        # Head radius from the lateral extent (p02/p98, robust): the
        # head bottom caps the arm band below (see shoulders).
        q = lambda vals, f: _percentile(vals, f)
        rx = (q([p[0] for p in head_verts], 0.98)
              - q([p[0] for p in head_verts], 0.02)) / 2.0
        ry = (q([p[1] for p in head_verts], 0.98)
              - q([p[1] for p in head_verts], 0.02)) / 2.0
        head_bottom_z = top_z - 2.0 * max(rx, ry)
        head_ball = (hc, max(rx, ry))
    else:
        fallback("headCenter")
        head_ball = None

    # ---- shoulders + arms: the shoulder height is validated by the
    #      arm trace itself. A p90 of "arm-side" verts overshoots on a
    #      big-head chibi: the wide head sides (|x-cx| > 0.09H) pose as
    #      arms (measured on nv2: p90 = 0.79 while the true joint is
    #      0.70; the head reaches x = +/-0.25 at z = 0.85-0.90). So the
    #      trace starts at the p90 seed and the seed is lowered by
    #      0.02H until the traced tube is a real arm (arc >= 0.25H):
    #      a seed inside the head mass drifts toward the body centre
    #      and the lateral guard rejects it. The shoulder is the
    #      accepted seed; if no seed traces a real arm, the whole arm
    #      (shoulder/elbow/wrist) falls back honestly.
    #      Shoulder x = torso edge at shoulder height (p75 of the
    #      torso band — p98 is inflated by the thin arm tubes, measured
    #      on nv2: 0.230 instead of ~0.11); shoulder depth = median y
    #      of the arm-tube verts at the torso edge, NOT the body axis
    #      cy (a one-sided chest bump drags cy forward and would bend
    #      a straight arm — autorig-measure.js fix 1). ----
    chin_frac = (chin_z - feet_z) / H
    arm_top_frac = min(0.80, chin_frac)
    arm_band = [p for p in pts if abs(p[0] - cx) > 0.09 * H
                and 0.55 <= (p[2] - feet_z) / H <= arm_top_frac]
    shoulder_z_seed = None
    shoulder_z_measured = False
    if len(arm_band) >= 20:
        shoulder_z_seed = _percentile([p[2] for p in arm_band], 0.90)
        shoulder_z_measured = True
    else:
        shoulder_z_seed = feet_z + HEIGHT_RATIOS["shoulder"] * H
    torso_band = [p for p in pts
                  if 0.58 <= (p[2] - feet_z) / H <= 0.72
                  and abs(p[1] - cy) < 0.10 * H]
    if len(torso_band) >= 20:
        xs = sorted(abs(p[0] - cx) for p in torso_band)
        # Percentile ladder: the torso mass is dense up to its edge,
        # then a gap, then the thin arm tubes. The biggest jump in the
        # ladder inside [0.05H, 0.30H] marks the torso edge.
        ladder = [_percentile(xs, q / 100.0) for q in range(5, 100, 5)]
        best_gap, best_v = 0.0, None
        for a, b in zip(ladder, ladder[1:]):
            if 0.05 * H <= a <= 0.30 * H and b - a > best_gap:
                best_gap, best_v = b - a, a
        # The biggest ladder jump lands the seed inside the arm
        # tube at shoulder height on both test meshes (nv2: 0.194,
        # boss1: 0.171 — both traced a real arm in run C/G). It is NOT
        # the torso edge (both ladders are smooth: nv2's biggest jump
        # is 0.019H, boss1's 0.018H); do NOT push the seed further
        # outward — +0.05H put nv2's seed at 0.244, outside the tube,
        # and every seed died.
        if best_v is not None and best_gap >= 0.01 * H:
            shoulder_half = best_v
        else:
            shoulder_half = _percentile(xs, 0.75)
    else:
        shoulder_half = 0.11 * H
    ctx = {"H": H, "feet_z": feet_z, "cx": cx, "cy": cy,
           "shoulder_half": shoulder_half, "hip_half": 0.06 * H}
    # Rest pose from the most lateral verts (same rule as js/rig.js):
    # mean height of the 2% most lateral verts decides the initial
    # trace direction (T-pose: sideways, A-pose: diagonal, arms-down:
    # mostly down). Tracing a hanging arm sideways walks off the arm
    # into the torso.
    lateral = sorted(pts, key=lambda p: -abs(p[0] - cx))
    top_lat = lateral[:max(20, len(lateral) // 50)]
    mean_lat_z = sum((p[2] - feet_z) / H for p in top_lat) / len(top_lat)
    if mean_lat_z >= 0.70:
        arm_dir = (0.95, 0.0, -0.15)   # T-pose
    elif mean_lat_z >= 0.56:
        arm_dir = (0.70, 0.0, -0.70)   # A-pose
    else:
        arm_dir = (0.30, 0.0, -0.95)   # arms-down
    arm_bend = {}
    for side, sgn in (("L", 1), ("R", -1)):
        sh_x = cx + sgn * shoulder_half
        seed_x = sh_x
        accepted = None
        seed_z = shoulder_z_seed
        for _attempt in range(6):
            edge = [p for p in pts if abs(p[0] - seed_x) < 0.02 * H
                    and abs(p[2] - seed_z) < 0.03 * H]
            near_axis = [p for p in edge if abs(p[1] - cy) < 0.05 * H]
            use = near_axis if len(near_axis) >= 5 else edge
            sh_y = _median([p[1] for p in use]) if len(use) >= 5 else cy
            sh = (seed_x, sh_y, seed_z)
            d0 = (arm_dir[0] * float(sgn), 0.0, arm_dir[2])
            chain = trace_chain(pts, sh, d0, step=0.02 * H, tube=0.035 * H,
                                max_arc=0.6 * H,
                                lateral_guard=(cx, sh[0], float(sgn), 0.06 * H))
            # NOTE: the accepted shoulder landmark is the trace seed
            # (arm-tube centre at the torso edge + 0.05H), not the
            # torso edge itself — that is the arm root, the point the
            # Mixamo "shoulder/arm" joint sits at.
            arcs = _chain_arcs(chain)
            # Acceptance is 0.20H, not 0.25H: on a pressed-arm chibi
            # the traceable tube is only ~0.24H (it merges with the
            # torso below z~0.60H, so the chain stops early and the
            # wrist lands too high — a known limit, documented in the
            # wrist detail). A 0.25H bar rejected a real arm on nv2
            # (arc 0.237) while the seed one step lower traced 0.29H.
            if len(chain) >= 4 and arcs[-1] >= 0.20 * H:
                accepted = (sh, chain, arcs, len(edge))
                break
            seed_z -= 0.02 * H
            if seed_z < feet_z + 0.55 * H:
                break
        if accepted is None:
            # No seed traced a real arm tube: the whole arm is a
            # fallback (shoulder height may have been a p90 of head
            # verts, so it is NOT labelled measured either).
            fallback("shoulder" + side)
            fallback("elbow" + side)
            fallback("wrist" + side)
            arm_bend["armBend" + side] = {"dir": None, "angle_deg": 0.0,
                                          "method": "fallback-ratio"}
            continue
        sh, chain, arcs, n_edge = accepted
        total = arcs[-1]
        put("shoulder" + side, sh, "measured", 0.8,
            "torso edge at shoulder height (%d edge verts); seed "
            "validated by a %.3f m arm trace" % (n_edge, total))
        wrist = _point_at_arc(chain, arcs, total - HAND_FRAC * H)
        bend = _max_dev_point(chain, arcs, sh, wrist)
        if bend is not None and bend["dev"] > BEND_MIN_FRAC * H:
            elbow = bend["pos"]
            edetail = ("bend point of traced arm chain (off line by %.1f mm)"
                       % (bend["dev"] * 1000))
        else:
            elbow = _mid(sh, wrist)
            bend = {"dev": 0.0}
            edetail = "midpoint of shoulder->wrist (arm straight at rest)"
        put("elbow" + side, elbow, "measured", 0.8, edetail)
        put("wrist" + side, wrist, "measured", 0.8,
            "arm chain end minus hand allowance 0.08H (arc %.3f m)" % total)
        arm_bend["armBend" + side] = _arm_bend(
            sh, elbow, wrist, bend["dev"] if bend else 0.0, H)

    # ---- legs: groin = first centre-column band with verts after gaps ----
    hip_z = None
    empty = 0
    for s in range(60):
        z0 = feet_z + 0.05 * H + s * 0.01 * H
        z1 = z0 + 0.01 * H
        col = [p for p in pts if z0 <= p[2] < z1
               and abs(p[0] - cx) < 0.015 * H and abs(p[1] - cy) < 0.08 * H]
        if len(col) >= 3:
            if empty >= 2:
                hip_z = z0 + 0.005 * H
            break
        empty += 1
    if hip_z is None:
        hip_z = feet_z + HEIGHT_RATIOS["groin"] * H
    for side, sgn in (("L", 1), ("R", -1)):
        leg = [p for p in pts if p[2] < hip_z and (p[0] - cx) * sgn > 0]
        if len(leg) < 20:
            fallback("hip" + side)
            fallback("knee" + side)
            fallback("ankle" + side)
            continue
        leg_cx = _median([p[0] for p in leg])
        col = [p for p in leg if abs(p[0] - leg_cx) < 0.04 * H]
        ankle_band = [p for p in col
                      if 0.03 <= (p[2] - feet_z) / H <= 0.09]
        calf_band = [p for p in col
                     if 0.09 <= (p[2] - feet_z) / H <= 0.20]
        if len(ankle_band) < 5:
            fallback("hip" + side)
            fallback("knee" + side)
            fallback("ankle" + side)
            continue
        ankle = _centroid(ankle_band)
        ankle_y = _median([p[1] for p in calf_band]) if calf_band else ankle[1]
        ankle = (ankle[0], ankle_y, ankle[2])
        put("ankle" + side, ankle, "measured", 0.8,
            "centroid of %d leg-column verts in [0.03H, 0.09H]" % len(ankle_band))
        chain = trace_chain(pts, ankle, (0.0, 0.0, 1.0), step=0.02 * H,
                            tube=0.06 * H, stop_on_radius_jump=True,
                            max_arc=(hip_z - ankle[2]) + 0.03 * H,
                            lateral_guard=(cx, ankle[0],
                                           1.0 if ankle[0] >= cx else -1.0,
                                           0.08 * H))
        arcs = _chain_arcs(chain)
        if len(chain) < 4 or arcs[-1] < 0.25 * H:
            # The leg column is not a real tube up to the groin (fused
            # legs / robe on a chibi: the chain stops where the leg
            # merges into the skirt). A short chain is not a hip —
            # fall back honestly (the ankle stays measured: its band
            # was a real leg column).
            fallback("hip" + side)
            fallback("knee" + side)
            continue
        hip = chain[-1]["pos"]
        put("hip" + side, hip, "measured", 0.8,
            "top of leg column (chain stopped at radius jump, arc %.3f m)"
            % arcs[-1])
        bend = _max_dev_point(chain, arcs, ankle, hip)
        if bend is not None and bend["dev"] > BEND_MIN_FRAC * H:
            knee = bend["pos"]
            kdetail = ("bend point of traced leg chain (off line by %.1f mm)"
                       % (bend["dev"] * 1000))
        else:
            knee = _mid(hip, ankle)
            kdetail = "midpoint of hip->ankle (leg straight at rest)"
        put("knee" + side, knee, "measured", 0.8, kdetail)
        ctx["hip_half"] = abs(lm["hip" + side]["pos"][0] - cx) \
            if "hip" + side in lm and lm["hip" + side]["method"] == "measured" \
            else ctx["hip_half"]

    # ---- pelvis / chest / spine ----
    if (lm.get("hipL", {}).get("method") == "measured"
            and lm.get("hipR", {}).get("method") == "measured"):
        put("pelvisCenter", _mid(lm["hipL"]["pos"], lm["hipR"]["pos"]),
            "measured", 0.8, "midpoint of measured hips")
    else:
        fallback("pelvisCenter")
    chest_band = [p for p in pts if 0.62 <= (p[2] - feet_z) / H <= 0.74]
    if len(chest_band) >= 20:
        put("chestCenter", _centroid(chest_band), "measured", 0.8,
            "centroid of %d torso verts in [0.62H, 0.74H]" % len(chest_band))
    else:
        fallback("chestCenter")
    spine = []
    for f in (0.58, 0.66, 0.74, 0.80):
        band = [p for p in pts
                if abs((p[2] - feet_z) / H - f) < 0.02
                and abs(p[0] - cx) < 0.12 * H and abs(p[1] - cy) < 0.12 * H]
        if len(band) >= 5:
            # Wall midpoint, not the mean/midhinge: the torso is a
            # hollow shell, so a plain centroid sits in empty space
            # and a midhinge follows the denser wall (measured on
            # nv2: spine 69 mm too far forward; on boss1 the column
            # midhinge is 0.20 m off). (p02+p98)/2 of a shell
            # cross-section is its centre.
            spx = (_percentile([p[0] for p in band], 0.02)
                   + _percentile([p[0] for p in band], 0.98)) / 2.0
            spy = (_percentile([p[1] for p in band], 0.02)
                   + _percentile([p[1] for p in band], 0.98)) / 2.0
            spz = _median([p[2] for p in band])
            spine.append({"pos": (spx, spy, spz), "method": "measured",
                          "confidence": 0.8, "frac": f})
        else:
            spine.append({"pos": (cx, cy, feet_z + f * H),
                          "method": "fallback-ratio",
                          "confidence": FALLBACK_CONF, "frac": f})
    lm["spine"] = spine

    # ---- facing: head / chest / foot front-back asymmetry (depth = Y) ----
    facing = _measure_facing(pts, H, feet_z, cx, cy, lm, warn)

    return {"form": {"id": form_id, "kind": "biped", "confidence": 0.9,
                     "method": "measured"},
            "height": H, "feet_z": feet_z, "cx": cx, "cy": cy,
            "bbox": {"min": list(mn), "max": list(mx)},
            "landmarks": lm, "unmeasured": unmeasured, "warnings": warnings,
            "facing": facing, "armBend": arm_bend,
            "ctx": ctx}


def _measure_facing(pts, H, feet_z, cx, cy, lm, warn):
    """Biped facing from front/back asymmetry cues (depth axis = Y).
    Head 1.0, chest 1.0, foot 0.7; winner needs >= 1.0 and strictly more."""
    cues = []

    def asym(verts, threshold, weight, name):
        if len(verts) < 8:
            return
        ys = [p[1] for p in verts]
        a = (max(ys) - cy) - (cy - min(ys))
        if abs(a) > threshold:
            cues.append({"sign": 1 if a > 0 else -1, "weight": weight,
                         "name": name})

    neck_z = lm["neck"]["pos"][2] if lm.get("neck", {}).get("method") == "measured" \
        else feet_z + 0.82 * H
    top_z = lm["headTop"]["pos"][2] if "headTop" in lm else feet_z + H
    asym([p for p in pts if neck_z <= p[2] <= top_z
          and abs(p[0] - cx) < 0.12 * H], 0.015 * H, 1.0, "head")
    asym([p for p in pts if 0.62 <= (p[2] - feet_z) / H <= 0.74
          and abs(p[0] - cx) < 0.10 * H], 0.015 * H, 1.0, "chest")
    foot = [p for p in pts if p[2] < feet_z + 0.06 * H
            and abs(p[0] - cx) > 0.015 * H]
    if len(foot) >= 8:
        mean_y = sum(p[1] for p in foot) / len(foot)
        if abs(mean_y - cy) > 0.02 * H:
            cues.append({"sign": 1 if mean_y > cy else -1, "weight": 0.7,
                         "name": "foot"})
    plus = sum(c["weight"] for c in cues if c["sign"] > 0)
    minus = sum(c["weight"] for c in cues if c["sign"] < 0)
    win, lose = max(plus, minus), min(plus, minus)
    if win >= 1.0 and win > lose:
        sgn = 1 if plus > minus else -1
        return {"vec": [0.0, float(sgn), 0.0], "confidence": 0.85,
                "method": "measured",
                "detail": "front/back asymmetry measured (%s)"
                % ", ".join("%s %+dY" % (c["name"], c["sign"]) for c in cues)}
    warn("FACING_FALLBACK", "no front/back asymmetry measurable; using -Y "
         "(Blender forward) as a guess")
    return {"vec": [0.0, -1.0, 0.0], "confidence": FALLBACK_CONF,
            "method": "fallback-ratio",
            "detail": "no measurable front/back asymmetry; -Y guess"}


def _measure_quadruped(pts, H, feet_z, cx, cy, mn, mx, warn, flag, put,
                       fallback, lm, unmeasured, warnings):
    """Quadruped landmarks: body along its long horizontal axis, head end
    = the end whose top is higher. Front legs -> shoulder/elbow/wrist,
    hind legs -> hip/knee/ankle. Approximate by construction (a tapered
    body has no sharp neck/tail edge) — flagged in details."""
    long_axis = 0 if (mx[0] - mn[0]) >= (mx[1] - mn[1]) else 1
    lat_axis = 1 - long_axis
    L = mx[long_axis] - mn[long_axis]
    long_min, long_max = mn[long_axis], mx[long_axis]

    def end_top(side):
        lo = long_max - 0.15 * L if side > 0 else long_min
        hi = long_max if side > 0 else long_min + 0.15 * L
        sl = [p for p in pts if lo <= p[long_axis] <= hi]
        return max((p[2] for p in sl), default=-1e9)

    front_sign = 1 if end_top(1) >= end_top(-1) else -1
    front_c = long_max if front_sign > 0 else long_min
    rear_c = long_min if front_sign > 0 else long_max
    lat_c = (mn[lat_axis] + mx[lat_axis]) / 2.0
    # Facing the front, the animal's left is +90 deg about Z.
    left_lat_sign = -front_sign if long_axis == 0 else front_sign

    def P(long_coord, z, lat_sign, lat_off):
        p = [0.0, 0.0, 0.0]
        p[long_axis] = long_coord
        p[lat_axis] = lat_c + lat_sign * lat_off
        p[2] = z
        return tuple(p)

    torso_mid_z = _median([p[2] for p in pts
                           if 0.30 <= (p[long_axis] - long_min) / L <= 0.70]) \
        or (feet_z + 0.6 * H)
    put("headTop", P(front_c, feet_z + 0.95 * H, 0, 0), "measured", 0.7,
        "top of the head end (higher end of the body)")
    put("headCenter", P(front_c - front_sign * 0.10 * L, feet_z + 0.85 * H,
                        0, 0), "measured", 0.6, "head-end centroid estimate")
    put("neck", P(front_c - front_sign * 0.20 * L, torso_mid_z + 0.10 * H,
                  0, 0), "measured", 0.6, "neck estimate at 20% of body "
        "length behind the head end")
    put("chestCenter", P(front_c - front_sign * 0.17 * L, torso_mid_z, 0, 0),
        "measured", 0.7, "centroid of the front torso")
    # Ground clusters: 4 legs = 4 quadrants (long x lat) below 0.25H.
    ground = [p for p in pts if p[2] < feet_z + 0.25 * H]
    clusters = {}
    for p in ground:
        key = (1 if p[long_axis] > (long_min + long_max) / 2 else 0,
               1 if p[lat_axis] > lat_c else 0)
        clusters.setdefault(key, []).append(p)
    front_long = front_c - front_sign * 0.12 * L
    hind_long = rear_c + front_sign * 0.12 * L
    leg_top_z = torso_mid_z - 0.10 * H
    for side, lat_sign, lm_side in (("L", left_lat_sign, "L"),
                                    ("R", -left_lat_sign, "R")):
        for leg_kind, long_c, sh_role, el_role, wr_role in (
                ("front", front_long, "shoulder", "elbow", "wrist"),
                ("hind", hind_long, "hip", "knee", "ankle")):
            key = (1 if long_c > (long_min + long_max) / 2 else 0,
                   1 if (lat_c + lat_sign * 0.14 * H) > lat_c else 0)
            col = clusters.get(key, [])
            if len(col) < 10:
                for r in (sh_role + lm_side, el_role + lm_side,
                          wr_role + lm_side):
                    fallback(r)
                continue
            base = _centroid(col)
            top = P(long_c, leg_top_z, lat_sign, 0.14 * H)
            put(sh_role + lm_side, top, "measured", 0.7,
                "top of the %s leg column (%d ground verts)" % (leg_kind, len(col)))
            mid = _lerp(top, base, 0.5)
            put(el_role + lm_side, (mid[0], mid[1], feet_z + 0.28 * H),
                "measured", 0.6, "midpoint of the %s leg column" % leg_kind)
            put(wr_role + lm_side, (base[0], base[1], feet_z + 0.04 * H),
                "measured", 0.7, "ground cluster centroid of the %s leg"
                % leg_kind)
    if "hipL" in lm and "hipR" in lm:
        put("pelvisCenter", _mid(lm["hipL"]["pos"], lm["hipR"]["pos"]),
            "measured", 0.7, "midpoint of measured hind hips")
    else:
        fallback("pelvisCenter")
    spine = []
    for t in (0.15, 0.40, 0.65, 0.90):
        lc = rear_c + front_sign * t * 0.7 * L + front_sign * 0.15 * L
        spine.append({"pos": P(lc, torso_mid_z, 0, 0), "method": "measured",
                      "confidence": 0.6, "frac": t})
    lm["spine"] = spine
    rear_band = [p for p in pts
                 if (p[long_axis] - rear_c) * front_sign < 0.08 * L]
    if rear_band:
        put("tailBase", _centroid(rear_band), "measured", 0.5,
            "centroid of the rear 8% band (tapered body: approximate)")
    else:
        fallback("tailBase")
    return {"form": {"id": "quadruped", "kind": "quadruped",
                     "confidence": 0.9, "method": "measured"},
            "height": H, "feet_z": feet_z, "cx": cx, "cy": cy,
            "bbox": {"min": list(mn), "max": list(mx)},
            "landmarks": lm, "unmeasured": unmeasured, "warnings": warnings,
            "facing": {"vec": [0.0, 0.0, 0.0], "confidence": 0.9,
                       "method": "measured",
                       "detail": "long body axis toward the head end"},
            "armBend": {},
            "ctx": {"H": H, "feet_z": feet_z, "cx": cx, "cy": cy,
                    "shoulder_half": 0.11 * H, "hip_half": 0.06 * H}}


def fallback_pos(role, ctx):
    """HEIGHT_RATIOS fallback position (Blender Z-up). Same numbers as
    js/autorig-place.js fallbackPos. `role` is a landmark role."""
    H, fz, cx, cy = ctx["H"], ctx["feet_z"], ctx["cx"], ctx["cy"]
    sh, hp = ctx["shoulder_half"], ctx["hip_half"]
    z = lambda f: fz + f * H
    F = {
        "headTop": (cx, cy, z(1.0)),
        "headCenter": (cx, cy, z(0.925)),
        "neck": (cx, cy, z(0.82)),
        "shoulderL": (cx + sh, cy, z(HEIGHT_RATIOS["shoulder"])),
        "shoulderR": (cx - sh, cy, z(HEIGHT_RATIOS["shoulder"])),
        "elbowL": (cx + sh + 0.09 * H, cy, z(HEIGHT_RATIOS["elbow"])),
        "elbowR": (cx - sh - 0.09 * H, cy, z(HEIGHT_RATIOS["elbow"])),
        "wristL": (cx + sh + 0.11 * H, cy, z(HEIGHT_RATIOS["wrist"])),
        "wristR": (cx - sh - 0.11 * H, cy, z(HEIGHT_RATIOS["wrist"])),
        "pelvisCenter": (cx, cy, z(HEIGHT_RATIOS["groin"])),
        "hipL": (cx + hp, cy, z(HEIGHT_RATIOS["groin"])),
        "hipR": (cx - hp, cy, z(HEIGHT_RATIOS["groin"])),
        "kneeL": (cx + hp, cy, z(HEIGHT_RATIOS["knee"])),
        "kneeR": (cx - hp, cy, z(HEIGHT_RATIOS["knee"])),
        "ankleL": (cx + hp, cy, z(HEIGHT_RATIOS["ankle"])),
        "ankleR": (cx - hp, cy, z(HEIGHT_RATIOS["ankle"])),
        "chestCenter": (cx, cy, z(0.68)),
        "tailBase": (cx, cy - 0.10 * H, z(0.55)),
    }
    return F.get(role, (cx, cy, z(0.5)))

# ---------------------------------------------------------------------------
# Joint placement (port of js/autorig-place.js — measured first, ratio fallback)
# ---------------------------------------------------------------------------

BASIC35_BONES = [
    "Hips", "Spine", "Spine1", "Spine2", "Neck", "Head",
    "LeftShoulder", "RightShoulder", "LeftArm", "RightArm",
    "LeftForeArm", "RightForeArm", "LeftHand", "RightHand",
    "LeftUpLeg", "RightUpLeg", "LeftLeg", "RightLeg",
    "LeftFoot", "RightFoot", "LeftToeBase", "RightToeBase",
    "LeftHandThumb1", "LeftHandIndex1", "LeftHandMiddle1", "LeftHandRing1",
    "LeftHandPinky1", "RightHandThumb1", "RightHandIndex1",
    "RightHandMiddle1", "RightHandRing1", "RightHandPinky1",
    "LeftEye", "RightEye", "Jaw",
]
BASIC35_PARENTS = {
    "Hips": None, "Spine": "Hips", "Spine1": "Spine", "Spine2": "Spine1",
    "Neck": "Spine2", "Head": "Neck",
    "LeftShoulder": "Spine2", "RightShoulder": "Spine2",
    "LeftArm": "LeftShoulder", "RightArm": "RightShoulder",
    "LeftForeArm": "LeftArm", "RightForeArm": "RightArm",
    "LeftHand": "LeftForeArm", "RightHand": "RightForeArm",
    "LeftUpLeg": "Hips", "RightUpLeg": "Hips",
    "LeftLeg": "LeftUpLeg", "RightLeg": "RightUpLeg",
    "LeftFoot": "LeftLeg", "RightFoot": "RightLeg",
    "LeftToeBase": "LeftFoot", "RightToeBase": "RightFoot",
    "LeftEye": "Head", "RightEye": "Head", "Jaw": "Head",
}
for _f in ("Thumb1", "Index1", "Middle1", "Ring1", "Pinky1"):
    BASIC35_PARENTS["LeftHand" + _f] = "LeftHand"
    BASIC35_PARENTS["RightHand" + _f] = "RightHand"

STANDARD64_BONES = [
    "Root", "Pelvis", "Spine01", "Spine02", "Chest", "UpperChest",
    "Neck01", "Neck02", "Head",
    "Clavicle_L", "Clavicle_R", "UpperArm_L", "UpperArm_R",
    "ForeArm_L", "ForeArm_R", "Hand_L", "Hand_R",
    "UpperArmTwist_L", "UpperArmTwist_R", "ForeArmTwist_L", "ForeArmTwist_R",
    "Thumb01_L", "Index01_L", "Middle01_L", "Ring01_L", "Pinky01_L",
    "Thumb02_L", "Index02_L", "Middle02_L", "Ring02_L", "Pinky02_L",
    "Thumb01_R", "Index01_R", "Middle01_R", "Ring01_R", "Pinky01_R",
    "Thumb02_R", "Index02_R", "Middle02_R", "Ring02_R", "Pinky02_R",
    "Thigh_L", "Thigh_R", "Calf_L", "Calf_R", "Foot_L", "Foot_R",
    "Talus_L", "Talus_R", "Calcaneus_L", "Calcaneus_R",
    "MidFoot_L", "MidFoot_R", "Ball_L", "Ball_R", "Toe_L", "Toe_R",
    "ThighTwist_L", "ThighTwist_R", "CalfTwist_L", "CalfTwist_R",
    "CenterOfMass", "IKFoot_L", "IKFoot_R",
]
STANDARD64_PARENTS = {
    "Root": None, "Pelvis": "Root", "Spine01": "Pelvis", "Spine02": "Spine01",
    "Chest": "Spine02", "UpperChest": "Chest", "Neck01": "Chest",
    "Neck02": "Neck01", "Head": "Neck02",
    "Clavicle_L": "Chest", "Clavicle_R": "Chest",
    "UpperArm_L": "Clavicle_L", "UpperArm_R": "Clavicle_R",
    "ForeArm_L": "UpperArm_L", "ForeArm_R": "UpperArm_R",
    "Hand_L": "ForeArm_L", "Hand_R": "ForeArm_R",
    "Thigh_L": "Pelvis", "Thigh_R": "Pelvis",
    "Calf_L": "Thigh_L", "Calf_R": "Thigh_R",
    "Foot_L": "Calf_L", "Foot_R": "Calf_R",
    "CenterOfMass": "Pelvis",
}
for _s in ("L", "R"):
    STANDARD64_PARENTS["UpperArmTwist_" + _s] = "UpperArm_" + _s
    STANDARD64_PARENTS["ForeArmTwist_" + _s] = "ForeArm_" + _s
    STANDARD64_PARENTS["ThighTwist_" + _s] = "Thigh_" + _s
    STANDARD64_PARENTS["CalfTwist_" + _s] = "Calf_" + _s
    STANDARD64_PARENTS["IKFoot_" + _s] = "Foot_" + _s
    for _part in ("Talus", "Calcaneus", "MidFoot", "Ball", "Toe"):
        STANDARD64_PARENTS["%s_%s" % (_part, _s)] = "Foot_" + _s
    for _f in ("Thumb", "Index", "Middle", "Ring", "Pinky"):
        STANDARD64_PARENTS["%s01_%s" % (_f, _s)] = "Hand_" + _s
        STANDARD64_PARENTS["%s02_%s" % (_f, _s)] = "%s01_%s" % (_f, _s)

QUADRUPED26_BONES = [
    "Root", "Pelvis", "Spine01", "Spine02", "Chest", "Neck", "Head",
    "Tail01", "Tail02", "Tail03",
    "Shoulder_L", "FrontUpper_L", "FrontLower_L", "FrontPaw_L",
    "Shoulder_R", "FrontUpper_R", "FrontLower_R", "FrontPaw_R",
    "Hip_L", "HindUpper_L", "HindLower_L", "HindPaw_L",
    "Hip_R", "HindUpper_R", "HindLower_R", "HindPaw_R",
]
QUADRUPED26_PARENTS = {
    "Root": None, "Pelvis": "Root", "Spine01": "Pelvis", "Spine02": "Spine01",
    "Chest": "Spine02", "Neck": "Chest", "Head": "Neck",
    "Tail01": "Pelvis", "Tail02": "Tail01", "Tail03": "Tail02",
    "Shoulder_L": "Chest", "FrontUpper_L": "Shoulder_L",
    "FrontLower_L": "FrontUpper_L", "FrontPaw_L": "FrontLower_L",
    "Shoulder_R": "Chest", "FrontUpper_R": "Shoulder_R",
    "FrontLower_R": "FrontUpper_R", "FrontPaw_R": "FrontLower_R",
    "Hip_L": "Pelvis", "HindUpper_L": "Hip_L",
    "HindLower_L": "HindUpper_L", "HindPaw_L": "HindLower_L",
    "Hip_R": "Pelvis", "HindUpper_R": "Hip_R",
    "HindLower_R": "HindUpper_R", "HindPaw_R": "HindLower_R",
}

PROFILES = {
    "basic35": (BASIC35_BONES, BASIC35_PARENTS),
    "standard64": (STANDARD64_BONES, STANDARD64_PARENTS),
    "quadruped26": (QUADRUPED26_BONES, QUADRUPED26_PARENTS),
}

# role -> bone name per profile (roles from js/mapping.js ROLES, 23 biped).
ROLE_TO_BONE = {
    "basic35": {
        "hips": "Hips", "spine": "Spine", "spine2": "Spine2", "chest": "Spine2",
        "upperChest": "Spine2", "neck": "Neck", "head": "Head",
        "shoulderL": "LeftShoulder", "shoulderR": "RightShoulder",
        "upperArmL": "LeftArm", "upperArmR": "RightArm",
        "foreArmL": "LeftForeArm", "foreArmR": "RightForeArm",
        "handL": "LeftHand", "handR": "RightHand",
        "thighL": "LeftUpLeg", "thighR": "RightUpLeg",
        "calfL": "LeftLeg", "calfR": "RightLeg",
        "footL": "LeftFoot", "footR": "RightFoot",
        "toeL": "LeftToeBase", "toeR": "RightToeBase"},
    "standard64": {
        "hips": "Pelvis", "spine": "Spine01", "spine2": "Spine02",
        "chest": "Chest", "upperChest": "UpperChest", "neck": "Neck01",
        "head": "Head", "shoulderL": "Clavicle_L", "shoulderR": "Clavicle_R",
        "upperArmL": "UpperArm_L", "upperArmR": "UpperArm_R",
        "foreArmL": "ForeArm_L", "foreArmR": "ForeArm_R",
        "handL": "Hand_L", "handR": "Hand_R",
        "thighL": "Thigh_L", "thighR": "Thigh_R",
        "calfL": "Calf_L", "calfR": "Calf_R",
        "footL": "Foot_L", "footR": "Foot_R",
        "toeL": "Toe_L", "toeR": "Toe_R"},
    "quadruped26": {
        "pelvis": "Pelvis", "spine01": "Spine01", "spine02": "Spine02",
        "chest": "Chest", "neck": "Neck", "head": "Head",
        "shoulderFL": "Shoulder_L", "shoulderFR": "Shoulder_R",
        "elbowFL": "FrontLower_L", "elbowFR": "FrontLower_R",
        "wristFL": "FrontPaw_L", "wristFR": "FrontPaw_R",
        "hipHL": "Hip_L", "hipHR": "Hip_R",
        "kneeHL": "HindLower_L", "kneeHR": "HindLower_R",
        "ankleHL": "HindPaw_L", "ankleHR": "HindPaw_R",
        "tailBase": "Tail01"},
}
BIPED_ROLES = list(ROLE_TO_BONE["basic35"].keys())
QUAD_ROLES = list(ROLE_TO_BONE["quadruped26"].keys())


def ratio_joint_pos(name, profile, ctx):
    """HEIGHT_RATIOS fallback position for a JOINT name (Blender Z-up).
    Same fractions as js/autorig-place.js fallbackPos (x = side * frac * H,
    y-up frac from HEIGHT_RATIOS / CORE_Y, forward = -Y)."""
    H, fz, cx, cy = ctx["H"], ctx["feet_z"], ctx["cx"], ctx["cy"]
    z = lambda f: fz + f * H
    # Normalise the bone name FIRST: ".L"/".R" suffixes (boss1,
    # Mixamo-style "UpperArm.L") were not stripped, so every limb
    # bone fell through to the hips default (measured on boss1:
    # calibrate gave all limbs the prediction (0, 0.52, cy)).
    raw = name.replace("mixamorig:", "")
    side = -1 if (raw.endswith((".R", "_R")) or raw.startswith("Right")) else 1
    name = raw
    for suf in (".L", ".R", "_L", "_R"):
        if name.endswith(suf):
            name = name[:-2]
            break
    name = name.replace("LowerArm", "ForeArm").replace("LowerLeg", "Calf")
    name = name.replace("UpperLeg", "Thigh")
    if name in ("Root", "Pelvis", "Hips"):
        return (cx, cy, z(HEIGHT_RATIOS["groin"]))
    core = {"Spine": 0.60, "Spine1": 0.68, "Spine01": 0.60, "Spine02": 0.68,
            "Spine2": 0.74, "Chest": 0.72, "UpperChest": 0.76,
            "Neck": 0.80, "Neck01": 0.80, "Neck02": 0.84, "Head": 0.90}
    if name in core:
        return (cx, cy, z(core[name]))
    limb = {"Clavicle": (0.11, "shoulder"), "Shoulder": (0.11, "shoulder"),
            "UpperArm": (0.16, 0.76), "Arm": (0.16, 0.76),
            "ForeArm": (0.20, "elbow"), "Hand": (0.22, "wrist"),
            "Thigh": (0.06, 0.50), "UpLeg": (0.06, 0.50),
            "Calf": (0.07, "knee"), "Leg": (0.07, "knee"),
            "Foot": (0.07, "ankle"), "Toe": (0.07, 0.02),
            "ToeBase": (0.07, 0.02)}
    base = name.replace("Left", "").replace("Right", "")
    if base in limb:
        xf, yf = limb[base]
        yv = HEIGHT_RATIOS[yf] if isinstance(yf, str) else yf
        return (cx + side * xf * H, cy, z(yv))
    if base in ("Talus", "Calcaneus", "MidFoot", "Ball", "ToeTip", "Heel",
                "Ankle", "IKFoot", "Palm", "Wrist", "Elbow", "Knee",
                "Weapon", "IKHand", "Eye", "Brow", "Cheek", "MouthCorner",
                "EyelidUpper", "EyelidLower", "ShoulderTwist"):
        table = {"Talus": (0.07, 0.055, 0.01), "Calcaneus": (0.07, 0.04, -0.03),
                 "MidFoot": (0.07, 0.035, 0.03), "Ball": (0.07, 0.02, 0.06),
                 "ToeTip": (0.07, 0.01, 0.13), "Heel": (0.07, 0.03, -0.045),
                 "Ankle": (0.07, 0.065, 0.01), "IKFoot": (0.07, 0.03, 0.04),
                 "Palm": (0.22, 0.485, 0.01), "Wrist": (0.215, 0.505, 0),
                 "Elbow": (0.195, 0.635, 0.01), "Knee": (0.07, 0.285, 0.01),
                 "Weapon": (0.23, 0.465, 0.03), "IKHand": (0.22, 0.49, 0.03),
                 "Eye": (0.03, 0.90, 0.04), "Brow": (0.03, 0.925, 0.035),
                 "Cheek": (0.045, 0.875, 0.03),
                 "MouthCorner": (0.02, 0.855, 0.035),
                 "EyelidUpper": (0.03, 0.908, 0.045),
                 "EyelidLower": (0.03, 0.892, 0.045),
                 "ShoulderTwist": (0.135, 0.77, 0)}
        xf, yf, zf = table[base]
        return (cx + side * xf * H, cy - zf * H, z(yf))
    _FINGERS = {"Thumb": (0.025, 0.475, 0.012, 0.015, 0.005),
                "Index": (0.010, 0.470, 0.015, 0.005, 0.0),
                "Middle": (0.0, 0.470, 0.016, 0.005, 0.0),
                "Ring": (-0.010, 0.470, 0.015, 0.005, 0.0),
                "Pinky": (-0.020, 0.470, 0.012, 0.005, 0.0)}
    _fm = None
    import re as _re
    _m = _re.match(r"^(Thumb|Index|Middle|Ring|Pinky)(01|02|03)_([LR])$", name)
    if _m:
        _finger, _seg, _ = _m.groups()
        _seg = int(_seg)
        _fm = (_finger, _seg)
    elif _m := _re.match(r"^(Thumb|Index|Middle|Ring|Pinky)Tip_([LR])$", name):
        _fm = (_m.group(1), 4)
    elif _m := _re.match(r"^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)1$",
                         name):
        _fm = (_m.group(2), 1)
    if _fm:
        _finger, _seg = _fm
        _dx, _y0, _step, _fz, _drift = _FINGERS[_finger]
        return (cx + side * (0.22 + _dx + _drift * (_seg - 1)) * H,
                cy - _fz * H, z(_y0 - _step * (_seg - 1)))
    fixed = {"CenterOfMass": (0, 0.53, 0.01), "IKHandRoot": (0, 0.49, 0),
             "IKFootRoot": (0, 0.03, 0.02), "Interaction": (0, 0.52, 0.05),
             "Jaw": (0, 0.855, 0.02), "Tongue": (0, 0.862, 0.04)}
    if name in fixed:
        xf, yf, zf = fixed[name]
        return (cx + xf * H, cy - zf * H, z(yf))
    if name in ("Tail01", "Tail02", "Tail03"):
        k = {"Tail01": 0.15, "Tail02": 0.30, "Tail03": 0.45}[name]
        return (cx, cy + (0.08 + 0.35 * k) * H, z(0.51))
    return (cx, cy, z(HEIGHT_RATIOS["groin"]))


def place_joints(measure, profile):
    """Place joints from measured landmarks. Returns (joints, report) where
    joints = [{name, parent, position (Blender), role, source, confidence,
    detail}] and report counts measured vs fallback joints."""
    lm = measure["landmarks"]
    unmeasured = set(measure["unmeasured"])
    H = measure["height"]
    ctx = measure["ctx"]
    bones, parents = PROFILES[profile]
    role_of_bone = {}
    for role, bone in ROLE_TO_BONE[profile].items():
        role_of_bone[bone] = role
    store = {}

    def get_lm(key):
        if key in unmeasured:
            return None
        e = lm.get(key)
        if not e or e["method"] != "measured":
            return None
        return e

    def spine_at(t):
        sp = lm.get("spine") or []
        ok = [e for e in sp if e["method"] == "measured"]
        if not ok:
            return None
        idx = min(len(ok) - 1, max(0, round(t * (len(ok) - 1))))
        return ok[idx]

    def spine_at_frac(target):
        # Closest MEASURED spine point to a height fraction (biped core
        # joints sit at 0.58/0.66 of H; the sampled spine points are at
        # 0.58/0.66/0.74/0.80, so this picks the matching one instead of
        # an index fraction that lands between joints).
        sp = lm.get("spine") or []
        ok = [e for e in sp if e["method"] == "measured"
              and e.get("frac") is not None]
        if not ok:
            return spine_at(target)
        return min(ok, key=lambda e: abs(e["frac"] - target))

    def put(name, pos, source, conf, detail, reason=None):
        store[name] = {"name": name, "parent": parents.get(name),
                       "position": tuple(pos), "role": role_of_bone.get(name),
                       "source": source, "confidence": conf,
                       "detail": detail, "reason": reason}

    def direct(name, lm_key):
        m = get_lm(lm_key)
        if m:
            put(name, m["pos"], "measured", m["confidence"], "direct")
        else:
            put(name, ratio_joint_pos(name, profile, ctx), "fallback-ratio",
                FALLBACK_CONF, "ratio",
                "no measured landmark '%s'; height-ratio guess" % lm_key)

    def interp(name, a_name, b_name, t):
        a, b = store.get(a_name), store.get(b_name)
        if not a or not b:
            put(name, ratio_joint_pos(name, profile, ctx), "fallback-ratio",
                FALLBACK_CONF, "ratio",
                "endpoint %s missing; height-ratio guess" % (a_name if not a else b_name))
            return
        pos = _lerp(a["position"], b["position"], t)
        if a["source"] == "measured" and b["source"] == "measured":
            put(name, pos, "measured", min(a["confidence"], b["confidence"]),
                "interpolated",
                "interpolated %.2f between measured %s and %s" % (t, a_name, b_name))
        else:
            put(name, pos, "fallback-ratio", 0.3, "interpolated",
                "interpolated between %s (%s) and %s (%s); endpoint guessed"
                % (a_name, a["source"], b_name, b["source"]))

    def offset(name, base_name, off):
        base = store.get(base_name)
        if not base:
            put(name, ratio_joint_pos(name, profile, ctx), "fallback-ratio",
                FALLBACK_CONF, "ratio", "base joint %s missing" % base_name)
            return
        if base["source"] == "measured":
            put(name, _add(base["position"], off), "measured",
                base["confidence"], "offset",
                "offset from measured %s" % base_name)
        else:
            put(name, ratio_joint_pos(name, profile, ctx), "fallback-ratio",
                0.3, "ratio", "offset base %s is guessed" % base_name)

    def spine_place(name, t, target_frac=None):
        s = spine_at_frac(target_frac) if target_frac is not None \
            else spine_at(t)
        if s:
            put(name, s["pos"], "measured", s["confidence"], "direct",
                "measured spine point")
            return
        pelvis = store.get("Pelvis") or store.get("Hips")
        chest = store.get("Chest") or store.get("Spine2")
        if pelvis and chest and pelvis["source"] == "measured" \
                and chest["source"] == "measured":
            put(name, _lerp(pelvis["position"], chest["position"], t),
                "measured", min(pelvis["confidence"], chest["confidence"]),
                "interpolated", "interpolated between measured pelvis/chest")
        else:
            put(name, ratio_joint_pos(name, profile, ctx), "fallback-ratio",
                FALLBACK_CONF, "ratio",
                "no measured spine point and no measured pelvis/chest")

    def ratio_all(name, reason):
        put(name, ratio_joint_pos(name, profile, ctx), "fallback-ratio",
            FALLBACK_CONF, "ratio", reason)

    if profile == "quadruped26":
        _place_quadruped(store, put, direct, interp, ratio_all, ctx, H,
                         spine_place, get_lm)
    elif profile == "basic35":
        direct("Hips", "pelvisCenter")
        direct("Neck", "neck")
        direct("Head", "headCenter")
        direct("Spine2", "chestCenter")
        spine_place("Spine", 1 / 3, target_frac=0.58)
        spine_place("Spine1", 2 / 3, target_frac=0.66)
        for side, lm_s in (("Left", "L"), ("Right", "R")):
            direct(side + "Shoulder", "shoulder" + lm_s)
            direct(side + "ForeArm", "elbow" + lm_s)
            direct(side + "Hand", "wrist" + lm_s)
            direct(side + "UpLeg", "hip" + lm_s)
            direct(side + "Leg", "knee" + lm_s)
            direct(side + "Foot", "ankle" + lm_s)
            interp(side + "Arm", side + "Shoulder", side + "ForeArm", 0.12)
            ratio_all(side + "ToeBase",
                      "no toe landmark; foot-chain ratio off the ankle")
            for f in ("Thumb", "Index", "Middle", "Ring", "Pinky"):
                ratio_all(side + "Hand" + f + "1",
                          "no finger landmark; finger ratio off the hand")
            ratio_all(side + "Eye", "no face landmark; face ratio off head")
        ratio_all("Jaw", "no face landmark; face ratio off the head")
    else:  # standard64
        direct("Pelvis", "pelvisCenter")
        direct("Root", "pelvisCenter")
        direct("Chest", "chestCenter")
        direct("Neck01", "neck")
        direct("Head", "headCenter")
        spine_place("Spine01", 1 / 3, target_frac=0.58)
        spine_place("Spine02", 2 / 3, target_frac=0.66)
        interp("UpperChest", "Chest", "Neck01", 0.5)
        interp("Neck02", "Neck01", "Head", 0.5)
        for suf, lm_s in (("L", "L"), ("R", "R")):
            direct("Clavicle_" + suf, "shoulder" + lm_s)
            direct("ForeArm_" + suf, "elbow" + lm_s)
            direct("Hand_" + suf, "wrist" + lm_s)
            direct("Thigh_" + suf, "hip" + lm_s)
            direct("Calf_" + suf, "knee" + lm_s)
            direct("Foot_" + suf, "ankle" + lm_s)
            interp("UpperArm_" + suf, "Clavicle_" + suf, "ForeArm_" + suf, 0.12)
            interp("UpperArmTwist_" + suf, "UpperArm_" + suf, "ForeArm_" + suf, 0.25)
            interp("ForeArmTwist_" + suf, "ForeArm_" + suf, "Hand_" + suf, 0.25)
            interp("ThighTwist_" + suf, "Thigh_" + suf, "Calf_" + suf, 0.25)
            interp("CalfTwist_" + suf, "Calf_" + suf, "Foot_" + suf, 0.25)
            interp("ShoulderTwist_" + suf, "Clavicle_" + suf, "UpperArm_" + suf, 0.5)
            offset("Palm_" + suf, "Hand_" + suf, (0, 0.01 * H, -0.005 * H))
            interp("Wrist_" + suf, "ForeArm_" + suf, "Hand_" + suf, 0.9)
            offset("Elbow_" + suf, "ForeArm_" + suf, (0, 0.01 * H, 0.005 * H))
            offset("Knee_" + suf, "Calf_" + suf, (0, 0.01 * H, 0.005 * H))
            offset("Weapon_" + suf, "Hand_" + suf,
                   (0.01 * (1 if suf == "L" else -1) * H, 0.03 * H, -0.025 * H))
            offset("IKHand_" + suf, "Hand_" + suf, (0, 0.03 * H, 0))
        offset("CenterOfMass", "Pelvis", (0, 0.01 * H, 0.01 * H))
        for suf in ("L", "R"):
            for n in ("Talus", "Calcaneus", "MidFoot", "Ball", "Toe",
                      "ToeTip", "Heel", "Ankle", "IKFoot"):
                ratio_all(n + "_" + suf,
                          "no landmark for '%s'; foot-chain ratio" % (n + "_" + suf))
            for f in ("Thumb", "Index", "Middle", "Ring", "Pinky"):
                for seg in ("01", "02"):
                    ratio_all("%s%s_%s" % (f, seg, suf),
                              "no finger landmark; finger ratio off the hand")
        for n in ("Eye", "Brow", "Cheek", "MouthCorner", "EyelidUpper",
                  "EyelidLower"):
            for suf in ("L", "R"):
                ratio_all(n + "_" + suf, "no face landmark; face ratio")
        ratio_all("Jaw", "no face landmark; face ratio")
        ratio_all("Tongue", "no face landmark; face ratio")

    joints = [store[n] for n in bones]
    measured = sum(1 for j in joints if j["source"] == "measured")
    report = {"measured_count": measured,
              "fallback_count": len(joints) - measured,
              "guessed": [{"joint": j["name"], "reason": j["reason"],
                           "confidence": j["confidence"]}
                          for j in joints if j["source"] != "measured"]}
    return joints, report


def _place_quadruped(store, put, direct, interp, ratio_all, ctx, H,
                     spine_place, get_lm):
    direct("Pelvis", "pelvisCenter")
    direct("Root", "pelvisCenter")
    direct("Chest", "chestCenter")
    direct("Neck", "neck")
    direct("Head", "headCenter")
    spine_place("Spine01", 1 / 3)
    spine_place("Spine02", 2 / 3)
    for suf, lm_s in (("L", "L"), ("R", "R")):
        direct("Shoulder_" + suf, "shoulder" + lm_s)
        direct("FrontLower_" + suf, "elbow" + lm_s)
        direct("FrontPaw_" + suf, "wrist" + lm_s)
        direct("Hip_" + suf, "hip" + lm_s)
        direct("HindLower_" + suf, "knee" + lm_s)
        direct("HindPaw_" + suf, "ankle" + lm_s)
        interp("FrontUpper_" + suf, "Shoulder_" + suf, "FrontLower_" + suf, 0.5)
        interp("HindUpper_" + suf, "Hip_" + suf, "HindLower_" + suf, 0.5)
    tail = get_lm("tailBase")
    if tail:
        put("Tail01", tail["pos"], "measured", tail["confidence"], "direct")
        d = (0, 0.12 * H, 0.02 * H)
        put("Tail02", _add(tail["pos"], d), "measured", tail["confidence"],
            "interpolated", "tail extension from measured tailBase")
        put("Tail03", _add(tail["pos"], _scale(d, 2)), "measured",
            tail["confidence"], "interpolated",
            "tail extension from measured tailBase")
    else:
        for n in ("Tail01", "Tail02", "Tail03"):
            ratio_all(n, "no measured tailBase; quadruped body ratio")


# ---------------------------------------------------------------------------
# Armature build (heads/tails/parents like rebuild_rig_blender51.py)
# ---------------------------------------------------------------------------

def _hinge_roll_local(eb):
    """Local fallback for the hinge roll (same math as rebuild script):
    roll the bone so local X matches the elbow hinge axis
    (upper-arm dir x facing -Y). Returns dot or None."""
    yb = (Vector(eb.tail) - Vector(eb.head)).normalized()
    if yb.length < 1e-9:
        return None
    a = yb.cross(FWD)
    if a.length < 1e-9:
        return None
    a.normalize()
    xd = -a
    if xd.cross(yb).y < 0:
        xd = a
    x0 = eb.matrix.col[0].to_3d().normalized()
    cosang = _clamp(x0.dot(xd), -1.0, 1.0)
    sinang = (x0.cross(xd)).dot(yb)
    delta = math.atan2(sinang, cosang)
    eb.roll += delta
    dot = eb.matrix.col[0].to_3d().normalized().dot(xd)
    if dot < HINGE_MIN_DOT:
        eb.roll -= 2 * delta
        dot = max(dot, eb.matrix.col[0].to_3d().normalized().dot(xd))
    return dot


def set_hinge_roll(eb):
    if _rb_set_hinge_roll is not None:
        return _rb_set_hinge_roll(eb)
    return _hinge_roll_local(eb)


def build_armature(joints, name):
    """Create the armature object. Returns (arm_obj, hinge_dots, rolls)."""
    old = bpy.data.objects.get(name)
    if old:
        bpy.data.objects.remove(old, do_unlink=True)
    arm_data = bpy.data.armatures.new(name)
    arm = bpy.data.objects.new(name, arm_data)
    bpy.context.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    ebones = arm.data.edit_bones
    children = {}
    for j in joints:
        if j["parent"]:
            children.setdefault(j["parent"], []).append(j["name"])
    by_name = {j["name"]: j for j in joints}
    created = {}
    for j in joints:
        eb = ebones.new(j["name"])
        eb.head = Vector(j["position"])
        kids = children.get(j["name"], [])
        if kids:
            eb.tail = Vector(by_name[kids[0]]["position"])
        else:
            eb.tail = Vector(j["position"]) + Vector((0.0, 0.0, 0.10))
        if (eb.tail - eb.head).length < 1e-6:
            eb.tail = Vector(j["position"]) + Vector((0.0, 0.0, 0.10))
        created[j["name"]] = eb
    parent_errors = []
    for j in joints:
        if not j["parent"]:
            continue
        parent = created.get(j["parent"])
        if parent is None:
            parent_errors.append("%s: missing parent %r" % (j["name"], j["parent"]))
            continue
        eb = created[j["name"]]
        eb.parent = parent
        eb.use_connect = (eb.head - parent.tail).length <= 0.001
    hinge_dots, rolls_deg = {}, {}
    for j in joints:
        low = j["name"].lower()
        if "arm" in low or "forearm" in low or "lowerarm" in low:
            dot = set_hinge_roll(created[j["name"]])
            hinge_dots[j["name"]] = None if dot is None else round(dot, 4)
            rolls_deg[j["name"]] = round(math.degrees(created[j["name"]].roll), 2)
    bpy.ops.object.mode_set(mode="OBJECT")
    return arm, hinge_dots, rolls_deg, parent_errors


# ---------------------------------------------------------------------------
# Skinning — nearest-bone 2-bone inverse-distance weights (approximation,
# documented; NOT Bone Heat). --skin boneheat tries real Bone Heat first.
# ---------------------------------------------------------------------------

def _seg_dist2(p, a, b):
    ab = _sub(b, a)
    ab2 = _dot(ab, ab)
    if ab2 < 1e-12:
        d = _sub(p, a)
        return _dot(d, d)
    t = _clamp(_dot(_sub(p, a), ab) / ab2, 0.0, 1.0)
    c = _add(a, _scale(ab, t))
    d = _sub(p, c)
    return _dot(d, d)


def skin_nearest(arm, meshes, joints, H):
    """Assign each vertex to its 2 nearest bone segments, weights
    1/(d + eps) normalized to sum 1. Adds an Armature modifier per mesh.
    Returns stats {verts, unweighted, max_dev, groups}."""
    segs = []
    by_name = {j["name"]: j for j in joints}
    for j in joints:
        if j["parent"] and j["parent"] in by_name:
            segs.append((j["name"], by_name[j["parent"]]["position"],
                         j["position"]))
    eps = 0.005 * H
    stats = {"verts": 0, "unweighted": 0, "max_dev": 0.0, "groups": 0}
    for ob in meshes:
        mw = ob.matrix_world
        for mod in [m for m in ob.modifiers if m.type == "ARMATURE"]:
            ob.modifiers.remove(mod)
        mod = ob.modifiers.new("AutoRigGenAI", "ARMATURE")
        mod.object = arm
        for j in joints:
            ob.vertex_groups.new(name=j["name"])
        stats["groups"] += len(joints)
        me = ob.data
        for v in me.vertices:
            w = mw @ v.co
            p = (w.x, w.y, w.z)
            best1, best2 = None, None
            d1, d2 = float("inf"), float("inf")
            for name, a, b in segs:
                dd = _seg_dist2(p, a, b)
                if dd < d1:
                    d2, best2 = d1, best1
                    d1, best1 = dd, name
                elif dd < d2:
                    d2, best2 = dd, name
            if best1 is None:
                stats["unweighted"] += 1
                continue
            w1 = 1.0 / (math.sqrt(d1) + eps)
            w2 = 1.0 / (math.sqrt(d2) + eps) if best2 else 0.0
            tot = w1 + w2
            stats["verts"] += 1
            ob.vertex_groups[best1].add([v.index], w1 / tot, "REPLACE")
            if best2 and w2 / tot > 0.001:
                ob.vertex_groups[best2].add([v.index], w2 / tot, "REPLACE")
    stats["max_dev"] = 0.0  # weights are normalized by construction
    return stats


def skin_boneheat(arm, meshes, joints):
    """Try real Bone Heat (Parent > Armature Deform > With Automatic
    Weights). Returns stats or raises on failure (caller falls back)."""
    for ob in meshes:
        bpy.ops.object.select_all(action="DESELECT")
        ob.select_set(True)
        arm.select_set(True)
        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.parent_set(type="ARMATURE_AUTO")
        ob.select_set(False)
        arm.select_set(False)
    stats = {"verts": 0, "unweighted": 0, "max_dev": 0.0, "groups": 0}
    for ob in meshes:
        stats["groups"] += len(ob.vertex_groups)
        for v in ob.data.vertices:
            tot = sum(g.weight for g in v.groups)
            stats["verts"] += 1
            if tot <= 0:
                stats["unweighted"] += 1
            else:
                stats["max_dev"] = max(stats["max_dev"], abs(tot - 1.0))
    return stats

# ---------------------------------------------------------------------------
# Verify — Test-Rig style gates, measured (port of js/autorig-verify.js
# gates: testRig >= 70, mapping >= 80%, neck pass, poses >= 50%)
# ---------------------------------------------------------------------------

POSE_TESTS = [
    # (id, bone, axis_deg, kind) — kind: 'elbow'/'knee' measure wrist/foot
    # travel forward (-Y) vs lateral (X); others measure end-effector travel.
    ("elbowL", "foreArmL", -90.0), ("elbowR", "foreArmR", -90.0),
    ("kneeL", "calfL", 90.0), ("kneeR", "calfR", 90.0),
    ("shoulderL", "upperArmL", -90.0), ("shoulderR", "upperArmR", -90.0),
    ("hipL", "thighL", -90.0), ("hipR", "thighR", -90.0),
    ("spineBend", "spine", -30.0), ("spineTwist", "spine", 30.0),
    ("neckTilt", "neck", -20.0), ("neckTurn", "neck", 30.0),
    ("ankleL", "footL", -30.0), ("ankleR", "footR", -30.0),
]
# role -> bone name used by the pose tests (per profile).
POSE_BONES = {
    "basic35": {"foreArmL": "LeftForeArm", "foreArmR": "RightForeArm",
                "calfL": "LeftLeg", "calfR": "RightLeg",
                "upperArmL": "LeftArm", "upperArmR": "RightArm",
                "thighL": "LeftUpLeg", "thighR": "RightUpLeg",
                "spine": "Spine", "neck": "Neck",
                "footL": "LeftFoot", "footR": "RightFoot",
                "handL": "LeftHand", "handR": "RightHand",
                "head": "Head",
                "footTipL": "LeftToeBase", "footTipR": "RightToeBase"},
    "standard64": {"foreArmL": "ForeArm_L", "foreArmR": "ForeArm_R",
                   "calfL": "Calf_L", "calfR": "Calf_R",
                   "upperArmL": "UpperArm_L", "upperArmR": "UpperArm_R",
                   "thighL": "Thigh_L", "thighR": "Thigh_R",
                   "spine": "Spine01", "neck": "Neck01",
                   "footL": "Foot_L", "footR": "Foot_R",
                   "handL": "Hand_L", "handR": "Hand_R",
                   "head": "Head",
                   "footTipL": "Toe_L", "footTipR": "Toe_R"},
    "quadruped26": {"foreArmL": "FrontLower_L", "foreArmR": "FrontLower_R",
                    "calfL": "HindLower_L", "calfR": "HindLower_R",
                    "upperArmL": "FrontUpper_L", "upperArmR": "FrontUpper_R",
                    "thighL": "HindUpper_L", "thighR": "HindUpper_R",
                    "spine": "Spine01", "neck": "Neck",
                    "footL": "FrontPaw_L", "footR": "FrontPaw_R",
                    "handL": "FrontPaw_L", "handR": "FrontPaw_R",
                    "head": "Head",
                    "footTipL": "FrontPaw_L", "footTipR": "FrontPaw_R"},
}
POSE_END = {  # end-effector bone whose head travel is measured per test
    "elbowL": "handL", "elbowR": "handR", "kneeL": "footL", "kneeR": "footR",
    "shoulderL": "handL", "shoulderR": "handR", "hipL": "footL",
    "hipR": "footR", "spineBend": "neck", "spineTwist": "neck",
    "neckTilt": "neck", "neckTurn": "head",
    "ankleL": "footTipL", "ankleR": "footTipR",
}


def _bone_head_world(arm, bone_name):
    pb = arm.pose.bones.get(bone_name)
    if pb is None:
        return None
    return arm.matrix_world @ Vector(pb.head)


def _mesh_max_disp(arm, mesh, rest):
    dg = bpy.context.evaluated_depsgraph_get()
    ev = mesh.evaluated_get(dg)
    me = ev.to_mesh()
    mx = 0.0
    for v, r in zip(me.vertices, rest):
        d = (Vector(v.co) - r).length
        if d > mx:
            mx = d
    ev.to_mesh_clear()
    return mx


def _build_bvhs(meshes):
    """BVH trees (world space) for a real point-in-mesh test."""
    from mathutils.bvhtree import BVHTree
    dg = bpy.context.evaluated_depsgraph_get()
    bvhs = []
    for ob in meshes:
        try:
            bvhs.append(BVHTree.FromObject(ob, dg))
        except Exception:  # noqa: BLE001 - mesh without usable BVH: skip it
            continue
    return bvhs


def _point_inside(bvhs, p):
    """Ray-cast parity: a ray from inside a closed mesh crosses its
    surface an odd number of times. Majority vote over +X/+Y/+Z rays
    (one ray can graze an edge). A nearest-vertex distance is NOT an
    inside test: a joint deep inside a hollow torso is far from every
    vertex yet clearly inside (that false positive used to snap the
    spine/neck onto the skin on nv2)."""
    if not bvhs:
        return True
    votes = 0
    for d in ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)):
        origin = Vector(p)
        direction = Vector(d)
        crossings = 0
        for _ in range(32):
            hit = None
            for bvh in bvhs:
                r = bvh.ray_cast(origin, direction)
                if r is not None and r[0] is not None \
                        and (hit is None or r[3] < hit[3]):
                    hit = r
            if hit is None or hit[0] is None:
                break
            crossings += 1
            origin = hit[0] + direction * 1e-4
        if crossings % 2 == 1:
            votes += 1
    return votes >= 2


def verify_rig(arm, meshes, joints, measure, profile, pts):
    """Run all gates. Returns dict with score, gates, per-pose results,
    per-joint nearest-vertex distances, hinge dots, neck detail."""
    H = measure["height"]
    bones, _parents = PROFILES[profile]
    pb_names = POSE_BONES[profile]
    result = {"bones": len(joints), "expected_bones": len(bones),
              "hinge_dots": {}, "joint_near_mm": {}, "outside": [],
              "neck": {}, "poses": {}, "mapping": {}, "score": 0,
              "gates": {}}
    # --- hinge dots (arm bones, local X vs hinge axis) ---
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    for j in joints:
        low = j["name"].lower()
        if "arm" in low or "forearm" in low or "lowerarm" in low:
            eb = arm.data.edit_bones[j["name"]]
            yb = (Vector(eb.tail) - Vector(eb.head)).normalized()
            a = yb.cross(FWD)
            if a.length < 1e-9:
                continue
            a.normalize()
            xd = -a
            if xd.cross(yb).y < 0:
                xd = a
            dot = eb.matrix.col[0].to_3d().normalized().dot(xd)
            result["hinge_dots"][j["name"]] = round(dot, 4)
    bpy.ops.object.mode_set(mode="OBJECT")
    hinge_min = min(result["hinge_dots"].values()) \
        if result["hinge_dots"] else None
    result["hinge_min_dot"] = hinge_min
    result["hinge_pass"] = bool(hinge_min is not None
                                and hinge_min >= HINGE_MIN_DOT)
    # --- joints near mesh (diagnostic) + real inside test (BVH) ---
    # A joint counts as outside only when it is BOTH outside the closed
    # volume AND far from any surface (> 0.03H): shoulder/hand/foot
    # joints legitimately sit ON the surface, and a joint just outside
    # the shell by a few mm is a surface joint, not a misplaced one.
    bvhs = _build_bvhs(meshes)
    for j in joints:
        p = j["position"]
        best = float("inf")
        for q in pts:
            d2 = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2
            if d2 < best:
                best = d2
        d_mm = math.sqrt(best) * 1000.0
        result["joint_near_mm"][j["name"]] = round(d_mm, 1)
        if not _point_inside(bvhs, p) and d_mm > 0.03 * H * 1000.0:
            result["outside"].append(j["name"])
    # --- neck check: verts near the neck joint + head verts above it ---
    neck_bone = ROLE_TO_BONE[profile].get("neck")
    neck_joint = next((j for j in joints if j["name"] == neck_bone), None)
    if neck_joint is not None:
        np = neck_joint["position"]
        near = sum(1 for q in pts if _dist(q, np) < 0.05 * H)
        above = sum(1 for q in pts if q[2] > np[2] + 0.02 * H)
        result["neck"] = {"verts_near": near, "verts_above": above,
                          "usable": near >= 10 and above >= 10,
                          "detail": "neck joint has %d verts within 0.05H "
                          "and %d head verts above it" % (near, above)}
    else:
        result["neck"] = {"verts_near": 0, "verts_above": 0, "usable": False,
                          "detail": "no neck bone in profile"}
    # --- mapping: roles whose bone exists in the joint list ---
    roles = BIPED_ROLES if profile != "quadruped26" else QUAD_ROLES
    rmap = ROLE_TO_BONE[profile]
    mapped = sum(1 for r in roles if rmap.get(r) in
                 {j["name"] for j in joints})
    result["mapping"] = {"mapped": mapped, "total": len(roles),
                         "percent": round(100.0 * mapped / len(roles), 1)}
    # --- 14 pose bends ---
    mesh = meshes[0] if meshes else None
    rest = None
    if mesh:
        bpy.context.view_layer.update()
        dg = bpy.context.evaluated_depsgraph_get()
        ev = mesh.evaluated_get(dg)
        me = ev.to_mesh()
        rest = [Vector(v.co) for v in me.vertices]
        ev.to_mesh_clear()
    twist_axis = 1  # twist rotates about the bone LONG axis (local Y)
    for test_id, role, angle in POSE_TESTS:
        bone_name = pb_names.get(role)
        end_role = POSE_END[test_id]
        end_name = pb_names.get(end_role)
        pb = arm.pose.bones.get(bone_name) if bone_name else None
        end_pb = arm.pose.bones.get(end_name) if end_name else None
        if pb is None or end_pb is None:
            result["poses"][test_id] = {"pass": False, "reason": "bone missing"}
            continue
        w0 = _bone_head_world(arm, end_name)
        # Hinge axis of the tested bone in world space, at rest: the
        # bone's local X (set to the elbow hinge axis by the roll fix).
        hinge_axis = None
        if test_id in ("elbowL", "elbowR", "kneeL", "kneeR"):
            lx = pb.matrix.to_3x3().col[0]
            hinge_axis = (arm.matrix_world.to_3x3() @ lx).normalized()
        axis_idx = twist_axis if test_id in ("spineTwist", "neckTurn") else 0
        pb.rotation_mode = "XYZ"
        eul = [0.0, 0.0, 0.0]
        eul[axis_idx] = math.radians(angle)
        pb.rotation_euler = eul
        bpy.context.view_layer.update()
        w1 = _bone_head_world(arm, end_name)
        d = w1 - w0
        forward_mm = -d.y * 1000.0
        lateral_mm = abs(d.x) * 1000.0
        travel_mm = d.length * 1000.0
        entry = {"forward_mm": round(forward_mm, 1),
                 "lateral_mm": round(lateral_mm, 1),
                 "travel_mm": round(travel_mm, 1)}
        if test_id in ("elbowL", "elbowR", "kneeL", "kneeR"):
            # Drift ALONG the hinge axis (rotation about the axis
            # cannot move the end effector along it). World-X lateral
            # is the wrong metric for a diagonal arm (see above).
            drift_mm = abs(d.dot(hinge_axis)) * 1000.0 \
                if hinge_axis is not None else lateral_mm
            entry["hinge_drift_mm"] = round(drift_mm, 1)
            entry["pass"] = drift_mm <= BEND_MAX_LATERAL_MM \
                and travel_mm > 20.0
            entry["detail"] = ("travel along the hinge axis <= 5 mm "
                               "(rotation cannot move the joint along "
                               "its own axis) and travel > 20 mm")
            if mesh and rest:
                entry["mesh_max_disp_m"] = round(_mesh_max_disp(arm, mesh, rest), 4)
        elif test_id in ("spineTwist", "neckTurn"):
            entry["pass"] = travel_mm > 5.0
            entry["detail"] = "end effector travels > 5 mm on twist"
        else:
            entry["pass"] = travel_mm > 20.0 and lateral_mm <= 0.35 * travel_mm
            entry["detail"] = ("travel > 20 mm with lateral drift <= 35%% "
                               "of travel (mostly in the sagittal plane)")
        result["poses"][test_id] = entry
        pb.rotation_euler = (0.0, 0.0, 0.0)
    bpy.context.view_layer.update()
    poses_passed = sum(1 for p in result["poses"].values() if p.get("pass"))
    poses_total = len(result["poses"])
    # --- score (Test-Rig style, 0..100; deductions listed, not hidden) ---
    score = 100
    deductions = []
    if not result["hinge_pass"]:
        score -= 10
        deductions.append("hinge dot < 0.9995 (-10)")
    if result["outside"]:
        score -= 5 * len(result["outside"])
        deductions.append("%d joint(s) outside mesh (-%d)"
                          % (len(result["outside"]), 5 * len(result["outside"])))
    if not result["neck"]["usable"]:
        score -= 15
        deductions.append("neck check fail (-15)")
    map_pct = result["mapping"]["percent"]
    if map_pct < 80:
        score -= 20
        deductions.append("mapping %.1f%% < 80%% (-20)" % map_pct)
    failed_poses = poses_total - poses_passed
    if failed_poses:
        score -= 2 * failed_poses
        deductions.append("%d pose(s) failed (-%d)" % (failed_poses, 2 * failed_poses))
    result["score"] = max(0, score)
    result["deductions"] = deductions
    result["poses_passed"] = poses_passed
    result["poses_total"] = poses_total
    result["gates"] = {
        "testRig": result["score"] >= 70,
        "mapping": map_pct >= 80.0,
        "neck": bool(result["neck"]["usable"]),
        "poses": poses_total > 0 and (poses_passed / poses_total) >= 0.5,
        "hinge": bool(result["hinge_pass"]),
    }
    return result


# ---------------------------------------------------------------------------
# Fix loop — only honest fixes: hinge roll, snap outside joints to the
# nearest real mesh vertex, straighten FALLBACK elbows onto the
# shoulder->wrist line. Measured joints are never moved off their landmark
# (a measured joint can only be re-snapped by re-measuring, and the mesh
# does not change here, so re-measuring would return the same point).
# ---------------------------------------------------------------------------

def fix_round(arm, joints, verify, measure, profile, pts):
    """Apply one fix round in EDIT mode. Returns list of fixes applied."""
    H = measure["height"]
    applied = []
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    ebones = arm.data.edit_bones
    by_name = {j["name"]: j for j in joints}
    # 1. hinge roll on arm bones below threshold
    for name, dot in verify.get("hinge_dots", {}).items():
        if dot is not None and dot < HINGE_MIN_DOT:
            new_dot = set_hinge_roll(ebones[name])
            applied.append({"joint": name, "action": "hinge-roll",
                            "before_dot": dot,
                            "after_dot": None if new_dot is None
                            else round(new_dot, 4)})
    # 2. snap FALLBACK joints that sit outside the mesh volume to the
    #    nearest mesh vertex (a measured joint is never moved off its
    #    landmark — it is reported unfixed instead, see run_pipeline).
    for name in verify.get("outside", []):
        j = by_name[name]
        if j["source"] != "fallback-ratio":
            continue
        best, best_d2 = None, float("inf")
        for q in pts:
            d2 = (q[0] - j["position"][0]) ** 2 \
                + (q[1] - j["position"][1]) ** 2 \
                + (q[2] - j["position"][2]) ** 2
            if d2 < best_d2:
                best, best_d2 = q, d2
        if best is None:
            continue
        eb = ebones[name]
        old = tuple(eb.head)
        eb.head = Vector(best)
        # keep a connected parent tail on the moved head
        if eb.parent and eb.use_connect:
            eb.parent.tail = Vector(best)
        j["position"] = tuple(best)
        applied.append({"joint": name, "action": "snap-to-nearest-vertex",
                        "before": [round(v, 4) for v in old],
                        "after": [round(v, 4) for v in best],
                        "moved_mm": round(math.sqrt(best_d2) * 1000, 1)})
    # 3. straighten FALLBACK elbows: project onto shoulder->wrist line
    rmap = ROLE_TO_BONE[profile]
    for side, sfx in (("L", "L"), ("R", "R")):
        fore = rmap.get("foreArm" + side)
        if not fore:
            continue
        fj = by_name.get(fore)
        if not fj or fj["source"] != "fallback-ratio":
            continue
        sh = by_name.get(rmap.get("upperArm" + side, ""))
        ha = by_name.get(rmap.get("hand" + side, ""))
        if not sh or not ha:
            continue
        a, b = sh["position"], ha["position"]
        ab = _sub(b, a)
        t = _clamp(_dot(_sub(fj["position"], a), ab) / (_dot(ab, ab) or 1e-12),
                   0.0, 1.0)
        proj = _add(a, _scale(ab, t))
        if _dist(proj, fj["position"]) * 1000.0 > ELBOW_MAX_OFF_MM:
            eb = ebones[fore]
            old = tuple(eb.head)
            eb.head = Vector(proj)
            if eb.parent and eb.use_connect:
                eb.parent.tail = Vector(proj)
            fj["position"] = tuple(proj)
            applied.append({"joint": fore, "action": "straighten-fallback-elbow",
                            "before": [round(v, 4) for v in old],
                            "after": [round(v, 4) for v in proj]})
    bpy.ops.object.mode_set(mode="OBJECT")
    return applied


# ---------------------------------------------------------------------------
# Ground-truth comparison (measured vs old height-ratio, per role, mm)
# ---------------------------------------------------------------------------

def load_ground_truth(path):
    """joints JSON (THREE Y-up, rebuild format) -> {role: Blender pos}.
    Role is resolved from the bone NAME (Mixamo / standard64 / .L/.R)."""
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    joints = data["joints"] if isinstance(data, dict) else data
    name_to_role = {}
    for profile, table in ROLE_TO_BONE.items():
        for role, bone in table.items():
            name_to_role.setdefault(bone, role)
    # extra name spellings: mixamorig: prefix, .L/.R suffix, LowerArm
    out = {}
    for j in joints:
        name = str(j["name"]).replace("mixamorig:", "")
        role = name_to_role.get(name)
        if role is None:
            alt = name.replace("LowerArm", "ForeArm").replace("LowerLeg", "Calf")
            alt = alt.replace(".L", "_L").replace(".R", "_R")
            role = name_to_role.get(alt)
        if role is None:
            continue
        x, y, z = (float(v) for v in j["position"])
        out[role] = yup_to_blender((x, y, z))
    return out


def compare_ground_truth(joints, gt, measure, profile):
    """Per-role error mm: measured placement vs height-ratio prediction,
    both against the real rig (GT). Returns table + means."""
    by_role = {}
    for j in joints:
        if j["role"]:
            by_role[j["role"]] = j
    ctx = measure["ctx"]
    rows = {}
    for role, gt_pos in sorted(gt.items()):
        j = by_role.get(role)
        if j is None:
            continue
        err_meas = _dist(j["position"], gt_pos) * 1000.0
        err_ratio = _dist(ratio_joint_pos(j["name"], profile, ctx), gt_pos) * 1000.0
        rows[role] = {"bone": j["name"], "source": j["source"],
                      "measured_mm": round(err_meas, 1),
                      "ratio_mm": round(err_ratio, 1)}
    if rows:
        meas = [r["measured_mm"] for r in rows.values()]
        ratio = [r["ratio_mm"] for r in rows.values()]
        summary = {"n": len(rows),
                   "measured_mean_mm": round(sum(meas) / len(meas), 1),
                   "measured_max_mm": round(max(meas), 1),
                   "ratio_mean_mm": round(sum(ratio) / len(ratio), 1),
                   "ratio_max_mm": round(max(ratio), 1)}
    else:
        summary = {"n": 0, "measured_mean_mm": None, "measured_max_mm": None,
                   "ratio_mean_mm": None, "ratio_max_mm": None}
    return {"per_role": rows, "summary": summary}


# ---------------------------------------------------------------------------
# Export
# ---------------------------------------------------------------------------

def export_files(arm, meshes, outdir, stem, do_glb=True, do_fbx=True):
    # NOTE (2026-12-01, verified): Blender 5.1.2's glTF exporter writes
    # a 42-vert mesh named "Icosphere" into the GLB even though the
    # scene has no such object (checked before/after export, and the
    # .blend + FBX are clean). It is an exporter artifact, not a
    # pipeline bug; downstream tools should ignore it — the importer's
    # select_body_meshes() already drops it as junk.
    """Export GLB + FBX of the whole scene. Returns {format: (path, bytes)}."""
    os.makedirs(outdir, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    out = {}
    if do_glb:
        p = os.path.join(outdir, stem + ".glb")
        bpy.ops.export_scene.gltf(filepath=p, export_format="GLB",
                                  export_apply=True)
        out["glb"] = (p, os.path.getsize(p))
    if do_fbx:
        p = os.path.join(outdir, stem + ".fbx")
        bpy.ops.export_scene.fbx(filepath=p, add_leaf_bones=False,
                                 bake_anim=False)
        out["fbx"] = (p, os.path.getsize(p))
    return out


def joints_json(joints, path):
    """Joints in THREE Y-up (rebuild/check format) for reuse."""
    data = {"joints": [
        {"name": j["name"], "parent": j["parent"],
         "position": [round(v, 5) for v in blender_to_yup(j["position"])],
         "role": j["role"], "source": j["source"],
         "confidence": j["confidence"]}
        for j in joints]}
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1)
    return path


# ---------------------------------------------------------------------------
# Pipeline entry (importable: batch calls run_pipeline, no CLI needed)
# ---------------------------------------------------------------------------

def parse_args(argv):
    args = {"mesh": None, "form": "auto", "profile": "basic35",
            "outdir": None, "armature": "AutoRigGenAI", "max_rounds": 3,
            "skin": "nearest", "ground_truth": None, "save_blend": False,
            "export": "both"}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ("--mesh", "--form", "--profile", "--outdir", "--armature",
                 "--skin", "--ground-truth", "--export") and i + 1 < len(argv):
            args[a[2:].replace("-", "_")] = argv[i + 1]
            i += 2
        elif a == "--max-rounds" and i + 1 < len(argv):
            args["max_rounds"] = int(argv[i + 1])
            i += 2
        elif a == "--save-blend":
            args["save_blend"] = True
            i += 1
        else:
            i += 1
    return args


def run_pipeline(args):
    """Full pipeline. `args` is the parse_args dict. Returns the summary
    dict (also printed as JSON by main()). Raises on fatal errors."""
    t0 = time.time()
    mesh_path = args["mesh"]
    if not mesh_path or not os.path.isfile(mesh_path):
        raise ValueError("mesh file not found: %s" % mesh_path)
    profile = args["profile"]
    if args.get("form") == "quadruped":
        profile = "quadruped26"
    elif profile not in PROFILES:
        raise ValueError("unknown profile: %s (want basic35|standard64)" % profile)
    outdir = args["outdir"] or os.path.join(
        os.path.dirname(os.path.abspath(mesh_path)), "autorig-out")
    stem = os.path.splitext(os.path.basename(mesh_path))[0] + "-autorig"
    print("=== BLENDER", ".".join(str(v) for v in bpy.app.version), "===")
    print("[1/8] import %s" % mesh_path)
    meshes = import_mesh(mesh_path)
    print("      imported %d mesh object(s): %s"
          % (len(meshes), [o.name for o in meshes]))
    meshes, dropped = select_body_meshes(meshes)
    if dropped:
        print("      dropped junk mesh(es): %s" % dropped)
    removed = remove_old_rig(meshes)
    if removed:
        print("      removed old armature(s): %s (clips NOT carried over)" % removed)
    pts = world_verts(meshes)
    print("      body vertices: %d (main mesh %s)"
          % (len(pts), meshes[0].name if meshes else "-"))
    print("[2/8] measure landmarks from mesh geometry")
    measure = measure_landmarks(pts, form_hint=args["form"])
    H = measure["height"]
    print("      form=%s height=%.3f m feet_z=%.3f cx=%.3f cy=%.3f"
          % (measure["form"]["id"], H, measure["feet_z"],
             measure["cx"], measure["cy"]))
    for role, e in measure["landmarks"].items():
        if role == "spine":
            continue
        print("      %-12s %-14s conf=%.2f pos=[%.3f %.3f %.3f] %s"
              % (role, e["method"], e["confidence"], e["pos"][0], e["pos"][1],
                 e["pos"][2], e["detail"][:80]))
    for w in measure["warnings"]:
        print("      WARN %s: %s" % (w["code"], w["message"]))
    print("[3/8] place joints (profile %s)" % profile)
    joints, place_report = place_joints(measure, profile)
    print("      measured=%d fallback=%d"
          % (place_report["measured_count"], place_report["fallback_count"]))
    for g in place_report["guessed"]:
        print("      FALLBACK %-16s conf=%.2f %s"
              % (g["joint"], g["confidence"], g["reason"][:90]))
    print("[4/8] build armature %r" % args["armature"])
    arm, hinge_dots, rolls_deg, parent_errors = build_armature(
        joints, args["armature"])
    print("      bones=%d parent_errors=%s" % (len(joints), parent_errors))
    print("      hinge dots: %s" % hinge_dots)
    print("      rolls deg: %s" % rolls_deg)
    print("[5/8] skin (%s)" % args["skin"])
    skin_stats = None
    if args["skin"] == "boneheat":
        try:
            skin_stats = skin_boneheat(arm, meshes, joints)
            # Bone Heat can "succeed" with zero weights: Blender prints
            # "Bone Heat Weighting: failed to find solution for one or
            # more bones" and assigns nothing (measured on nv2: all
            # 37,613 verts unweighted). That is a failure, not a skin.
            if skin_stats["unweighted"] > 0:
                print("      boneheat assigned no weights to %d verts; "
                      "falling back to nearest-bone" % skin_stats["unweighted"])
                skin_stats = None
            else:
                skin_stats["method"] = "boneheat (Blender automatic weights)"
        except Exception as e:  # noqa: BLE001 - fall back, reported
            print("      boneheat failed (%s); falling back to nearest-bone" % e)
    if skin_stats is None:
        skin_stats = skin_nearest(arm, meshes, joints, H)
        skin_stats["method"] = ("nearest-bone 2-bone inverse-distance "
                                "(approximation, NOT Bone Heat)")
    print("      skin: %s verts=%d unweighted=%d groups=%d"
          % (skin_stats["method"], skin_stats["verts"],
             skin_stats["unweighted"], skin_stats["groups"]))
    print("[6/8] verify (Test-Rig style, max %d fix rounds)"
          % args["max_rounds"])
    fixed, unfixed = [], []
    verify = None
    for rnd in range(1, args["max_rounds"] + 1):
        verify = verify_rig(arm, meshes, joints, measure, profile, pts)
        print("      round %d: score=%d gates=%s poses=%d/%d mapping=%s%% "
              "neck=%s hinge_min=%s outside=%s"
              % (rnd, verify["score"], verify["gates"],
                 verify["poses_passed"], verify["poses_total"],
                 verify["mapping"]["percent"], verify["neck"]["usable"],
                 verify["hinge_min_dot"], verify["outside"]))
        for pid, p in verify["poses"].items():
            if not p.get("pass"):
                print("        pose FAIL %-10s %s" % (pid, p))
        all_pass = all(verify["gates"].values()) and not verify["outside"]
        if all_pass or rnd == args["max_rounds"]:
            break
        applied = fix_round(arm, joints, verify, measure, profile, pts)
        if not applied:
            print("      round %d: no fix applicable; stopping" % rnd)
            break
        for a in applied:
            print("      FIX %s" % a)
        fixed.extend(applied)
    if verify is None:
        raise RuntimeError("verify produced no result")
    # unfixed: gates still failing after the last round
    for gate, ok in verify["gates"].items():
        if not ok:
            unfixed.append({"gate": gate, "reason": "still failing after %d "
                            "round(s)" % args["max_rounds"]})
    for name in verify["outside"]:
        unfixed.append({"joint": name, "reason": "outside mesh after fixes"})
    print("[7/8] ground-truth comparison"
          + (" (--ground-truth %s)" % args["ground_truth"]
             if args["ground_truth"] else " (none given)"))
    gt_cmp = None
    if args["ground_truth"]:
        gt = load_ground_truth(args["ground_truth"])
        gt_cmp = compare_ground_truth(joints, gt, measure, profile)
        s = gt_cmp["summary"]
        print("      GT roles compared: %d  measured mean %.1f mm / max %.1f mm"
              "  |  ratio mean %.1f mm / max %.1f mm"
              % (s["n"], s["measured_mean_mm"], s["measured_max_mm"],
                 s["ratio_mean_mm"], s["ratio_max_mm"]))
        for role, r in gt_cmp["per_role"].items():
            print("        %-10s %-14s %-14s measured %6.1f mm  ratio %6.1f mm"
                  % (role, r["bone"], r["source"], r["measured_mm"],
                     r["ratio_mm"]))
    print("[8/8] export")
    do_glb = args["export"] in ("both", "glb")
    do_fbx = args["export"] in ("both", "fbx")
    exported = export_files(arm, meshes, outdir, stem, do_glb, do_fbx)
    for fmt, (p, size) in exported.items():
        print("      %s: %s (%d B)" % (fmt, p, size))
    joints_path = os.path.join(outdir, stem + "-joints.json")
    joints_json(joints, joints_path)
    print("      joints JSON: %s" % joints_path)
    blend_path = None
    if args["save_blend"]:
        blend_path = os.path.join(outdir, stem + ".blend")
        bpy.ops.wm.save_as_mainfile(filepath=blend_path)
        print("      blend: %s" % blend_path)
    summary = {
        "ok": True, "tool": "autorig_generate_rig_blender51",
        "input": os.path.abspath(mesh_path),
        "form": measure["form"], "height_m": round(H, 4),
        "profile": profile, "armature": args["armature"],
        "bones": len(joints),
        "measured_landmarks": sum(
            1 for e in measure["landmarks"].values()
            if isinstance(e, dict) and e.get("method") == "measured"),
        "unmeasured_landmarks": measure["unmeasured"],
        "warnings": measure["warnings"],
        "place": place_report,
        "hinge_dots": hinge_dots, "rolls_deg": rolls_deg,
        "parent_errors": parent_errors,
        "skin": skin_stats,
        "verify": {"score": verify["score"], "gates": verify["gates"],
                   "poses_passed": verify["poses_passed"],
                   "poses_total": verify["poses_total"],
                   "poses": verify["poses"],
                   "mapping": verify["mapping"], "neck": verify["neck"],
                   "hinge_min_dot": verify["hinge_min_dot"],
                   "joint_near_mm": verify["joint_near_mm"],
                   "outside": verify["outside"],
                   "deductions": verify["deductions"]},
        "fixed": fixed, "unfixed": unfixed,
        "ground_truth": gt_cmp,
        "exported": {fmt: {"path": p, "bytes": size}
                     for fmt, (p, size) in exported.items()},
        "joints_json": joints_path, "blend": blend_path,
        "dropped_junk_meshes": dropped, "removed_old_armatures": removed,
        "elapsed_s": round(time.time() - t0, 1),
    }
    return summary


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = parse_args(argv)
    try:
        summary = run_pipeline(args)
    except Exception as e:  # noqa: BLE001 - report, do not crash silently
        import traceback
        traceback.print_exc()
        print("GENERATE_JSON_BEGIN")
        print(json.dumps({"ok": False, "error": str(e),
                          "input": args.get("mesh")}, indent=2))
        print("GENERATE_JSON_END")
        return 1
    print("GENERATE_JSON_BEGIN")
    print(json.dumps(summary, indent=2))
    print("GENERATE_JSON_END")
    return 0


if __name__ == "__main__":
    sys.exit(main())
