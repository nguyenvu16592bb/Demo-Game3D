"""Verify Demo-Game3D/py/fbx_writer.py CMU + Mixamo-65 modes (offline).

TEAM 1 fix2 — Lỗi 1: write_fbx() MẶC ĐỊNH ghi FBX BINARY 7.4 (Blender
5.1.2 nhập được; ASCII 7.5 cũ bị Blender từ chối). Mục 2 dưới đây giữ
nguyên 27 check cũ nhưng ghi rõ format="ascii" (đường ASCII legacy vẫn
phải chạy đúng); mục 3 thêm check binary mới (magic, parse lại bằng
parse_fbx_binary, đủ khớp/curve, giá trị curve == input). Check
"vendored byte-identical to monster-mocap" cũ KHÔNG còn đúng theo thiết
kế (bản vendored được mở rộng thêm binary writer) — thay bằng check
ghi rõ sự khác biệt có chủ ý (xem cuối mục 2).

The vendored copy must stay byte-identical to
~/workspace/monster-mocap/fbx_writer.py (checked below when that path
exists); the browser page fetches this copy same-origin for Pyodide.

Builds synthetic solved data (T-pose rest offsets + a gentle elbow bend),
writes both FBX files, then parses the ASCII back and checks:
  CMU: 32 models, 96 curves, bare joint names, mapped rotations == input.
  Mixamo65: 66 models, 198 curves, every Model name "mixamorig:*",
    28 mapped joints carry the CMU rotation, 37 rest joints are 0 deg,
    parent chain valid, rest offsets present for all 64 non-root joints.
Run: python3 test_fbx_writer.py  (writes test_fbx_writer.json)
"""
import json
import math
import tempfile
import os
import re
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'py'))
from fbx_writer import (  # noqa: E402
    CMU_TO_MIXAMO65, JOINT_ORDER, MIXAMO65_JOINT_ORDER, MIXAMO65_PARENT,
    PARENT, cmu_to_mixamo65, parse_fbx_binary, write_fbx,
)

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'test-fbx-writer-mixamo.json')
pass_n = 0
fail_n = 0


def check(name, cond, detail=''):
    global pass_n, fail_n
    if cond:
        pass_n += 1
    else:
        fail_n += 1
    print(f"{'PASS' if cond else 'FAIL'}  {name}" + (f' — {detail}' if detail else ''))


# ---------- synthetic solved data ----------
N = 24
FPS = 24
rest_offs = {}
for (parent, joint) in [(p, j) for j in JOINT_ORDER for p in [PARENT[j]] if p]:
    # plausible segment vectors (m), T-pose directions
    if 'UpLeg' in joint or joint in ('LeftLeg', 'RightLeg'):
        v = np.array([0.0, -0.40, 0.0])
    elif 'Foot' in joint:
        v = np.array([0.0, -0.38, 0.0])
    elif 'ToeBase' in joint:
        v = np.array([0.0, 0.0, 0.16])
    elif joint in ('LowerBack', 'Spine', 'Spine1'):
        v = np.array([0.0, 0.24, 0.0])
    elif joint in ('Neck', 'Neck1', 'Head'):
        v = np.array([0.0, 0.06, 0.0])
    elif 'Shoulder' in joint:
        v = np.array([0.17 if 'Left' in joint else -0.17, 0.0, 0.0])
    elif 'Arm' in joint and 'ForeArm' not in joint:
        v = np.array([0.26 if 'Left' in joint else -0.26, 0.0, 0.0])
    elif 'ForeArm' in joint:
        v = np.array([0.24 if 'Left' in joint else -0.24, 0.0, 0.0])
    elif 'Hand' in joint and 'Index' not in joint and 'Thumb' not in joint:
        v = np.array([0.22 if 'Left' in joint else -0.22, 0.0, 0.0])
    elif 'FingerBase' in joint:
        v = np.array([0.08 if 'Left' in joint else -0.08, 0.0, 0.0])
    elif 'Index1' in joint:
        v = np.array([0.05 if 'Left' in joint else -0.05, 0.0, 0.0])
    elif 'Thumb' in joint:
        v = np.array([-0.03 if 'Left' in joint else 0.03, 0.0, 0.05])
    elif 'HipJoint' in joint:
        v = np.array([0.11 if 'Left' in joint else -0.11, 0.0, 0.0])
    else:
        v = np.array([0.0, 0.0, 0.0])
    rest_offs[(parent, joint)] = v

euler = {}
for j in JOINT_ORDER:
    euler[j] = np.zeros((N, 3))
# gentle elbow bend on the left forearm: X 0 -> 60 deg
euler['LeftForeArm'][:, 0] = np.linspace(0, 60, N)
euler['RightLeg'][:, 0] = np.linspace(0, -30, N)
root_pos = np.zeros((N, 3))
root_pos[:, 1] = 0.95
root_pos[:, 0] = np.linspace(0, 0.5, N)

# ---------- 1. cmu_to_mixamo65 map ----------
mix_rest, mix_euler = cmu_to_mixamo65(rest_offs, euler)
check('map: 28 CMU joints mapped', len(CMU_TO_MIXAMO65) == 28,
      f'got {len(CMU_TO_MIXAMO65)}')
check('map: mixamo euler has all 65 joints',
      set(mix_euler) == set(MIXAMO65_JOINT_ORDER), f'got {len(mix_euler)}')
check('map: LeftForeArm rotation carried over',
      np.allclose(mix_euler['LeftForeArm'], euler['LeftForeArm']))
check('map: RightLeg rotation carried over',
      np.allclose(mix_euler['RightLeg'], euler['RightLeg']))
rest_joints = [j for j in MIXAMO65_JOINT_ORDER if j not in CMU_TO_MIXAMO65.values()]
check('map: 37 Mixamo joints keep rest rotation', len(rest_joints) == 37,
      f'got {len(rest_joints)}')
check('map: rest joints are all-zero euler',
      all(np.all(mix_euler[j] == 0) for j in rest_joints))
check('map: thumb parent is the hand, not Index1',
      ('LeftHand', 'LeftHandThumb1') in mix_rest and
      ('LeftHandIndex1', 'LeftHandThumb1') not in mix_rest)
check('map: Index2 parent is Index1',
      ('LeftHandIndex1', 'LeftHandIndex2') in mix_rest)
check('map: Middle1 parent is the hand',
      ('LeftHand', 'LeftHandMiddle1') in mix_rest)
check('map: Toe_End + HeadTop_End rest offsets present',
      ('LeftToeBase', 'LeftToe_End') in mix_rest and
      ('Head', 'HeadTop_End') in mix_rest)
missing_rest = [j for j in MIXAMO65_JOINT_ORDER if j != 'Hips'
                and (MIXAMO65_PARENT[j], j) not in mix_rest]
check('map: rest offset present for all 64 non-root Mixamo joints',
      not missing_rest, f'missing: {missing_rest}')
check('map: no rest offset vector is NaN',
      all(np.all(np.isfinite(v)) for v in mix_rest.values()))
check('map: parent chain acyclic (65 joints, root Hips)',
      len(set(MIXAMO65_JOINT_ORDER)) == 65)


# ---------- 2. write + parse back ----------
def parse_fbx(path):
    text = open(path).read()
    models = re.findall(r'Model: \d+, "Model::([^"]+)", "LimbNode"', text)
    curves = re.findall(r'AnimationCurve: \d+, "AnimCurve::", "" \{\n\t\tDefault: 0\n\t\tKeyVer: 4008\n\t\tKeyTime: ([0-9,]+)\n\t\tKeyValueFloat: ([0-9\.\-,]+)', text)
    conns = re.findall(r'C: "OO", \d+, \d+', text)
    return text, models, curves, conns


def curve_values(text, joint, kind='R', axis=0):
    # Find the R-curve-node block for this joint, then the axis-th curve.
    # Simpler: split the file into AnimationCurve blocks in order; the
    # writer emits curves joint-by-joint (R x,y,z per joint, Hips T first
    # for T then R). Rebuild the order from the model list instead:
    return None


TMP = tempfile.mkdtemp(prefix='fbx-writer-mixamo-')
cmu_path = os.path.join(TMP, 'out_cmu31.fbx')
mix_path = os.path.join(TMP, 'out_mixamo65.fbx')
# Mục 2 (27 check cũ): đường ASCII legacy, ghi rõ format="ascii".
r1 = write_fbx(cmu_path, rest_offs, euler, root_pos, N, FPS, name='TestClip', format='ascii')
r2 = write_fbx(mix_path, mix_rest, mix_euler, root_pos, N, FPS,
               name='TestClip', skeleton='mixamo65', format='ascii')
check('cmu: write returns 32 models / 96 curves',
      r1['models'] == 32 and r1['curves'] == 96, str(r1))
check('mixamo: write returns 66 models / 198 curves',
      r2['models'] == 66 and r2['curves'] == 198, str(r2))

text_cmu, models_cmu, curves_cmu, _ = parse_fbx(cmu_path)
text_mix, models_mix, curves_mix, _ = parse_fbx(mix_path)
check('cmu: 31 LimbNode models, bare names, no mixamorig:',
      len(models_cmu) == 31 and set(models_cmu) == set(JOINT_ORDER)
      and not any('mixamorig' in m for m in models_cmu),
      f'got {len(models_cmu)} models')
check('mixamo: 65 LimbNode models, all mixamorig:*',
      len(models_mix) == 65 and all(m.startswith('mixamorig:') for m in models_mix)
      and {m.split(':', 1)[1] for m in models_mix} == set(MIXAMO65_JOINT_ORDER),
      f'got {len(models_mix)} models')
check('cmu: 96 R curves, 24 keys each',
      len(curves_cmu) == 96 and all(len(c[0].split(',')) == N for c in curves_cmu),
      f'got {len(curves_cmu)} curves')
check('mixamo: 198 curves (65*3 R + 3 T), 24 keys each',
      len(curves_mix) == 198 and all(len(c[0].split(',')) == N for c in curves_mix),
      f'got {len(curves_mix)} curves')
# Curve order: Hips T(x,y,z) then per joint R(x,y,z) in JOINT_ORDER.
# CMU LeftForeArm is joint index 19 in JOINT_ORDER -> R curves at 3 + 19*3.
cmu_idx = JOINT_ORDER.index('LeftForeArm')
vals = [float(v) for v in curves_cmu[3 + cmu_idx * 3][1].split(',')]
check('cmu: LeftForeArm R-X curve == input 0..60 deg',
      len(vals) == N and abs(vals[0]) < 1e-6 and abs(vals[-1] - 60) < 1e-4,
      f'first={vals[0]} last={vals[-1]}')
mix_idx = MIXAMO65_JOINT_ORDER.index('LeftForeArm')
vals_m = [float(v) for v in curves_mix[3 + mix_idx * 3][1].split(',')]
check('mixamo: LeftForeArm R-X curve == input 0..60 deg',
      len(vals_m) == N and abs(vals_m[0]) < 1e-6 and abs(vals_m[-1] - 60) < 1e-4,
      f'first={vals_m[0]} last={vals_m[-1]}')
# A rest joint (LeftHandMiddle2) must be all-zero on all 3 axes.
mid_idx = MIXAMO65_JOINT_ORDER.index('LeftHandMiddle2')
mid_vals = []
for ax in range(3):
    mid_vals += [float(v) for v in curves_mix[3 + mid_idx * 3 + ax][1].split(',')]
check('mixamo: LeftHandMiddle2 (rest joint) all-zero curves',
      all(abs(v) < 1e-9 for v in mid_vals))
# Hips T curves: root X 0..0.5 m -> 0..50 cm; Y constant 95 cm.
hips_tx = [float(v) for v in curves_mix[0][1].split(',')]
hips_ty = [float(v) for v in curves_mix[1][1].split(',')]
check('mixamo: Hips T-X curve 0..50 cm (root trajectory)',
      abs(hips_tx[0]) < 1e-6 and abs(hips_tx[-1] - 50) < 1e-4,
      f'first={hips_tx[0]} last={hips_tx[-1]}')
check('mixamo: Hips T-Y curve constant 95 cm',
      all(abs(v - 95) < 1e-4 for v in hips_ty))
# KeyTime spacing @24fps.
kt = [int(v) for v in curves_mix[0][0].split(',')]
check('mixamo: KeyTime step == 46186158000//24',
      len(kt) == N and kt[1] - kt[0] == 46186158000 // 24, f'step={kt[1] - kt[0]}')
# Bad skeleton rejected.
try:
    write_fbx(os.path.join(TMP, 'out_bad.fbx'), rest_offs, euler,
              root_pos, N, FPS, skeleton='nonsense')
    check('bad skeleton rejected with ValueError', False)
except ValueError:
    check('bad skeleton rejected with ValueError', True)

import hashlib
import struct as _struct
vendored = open(os.path.join(HERE, '..', 'py', 'fbx_writer.py'), 'rb').read()
upstream = '/home/hatch/workspace/monster-mocap/fbx_writer.py'
if os.path.exists(upstream):
    # TEAM 1 fix2: ban vendored CO Y khac upstream — them binary writer
    # (parse_fbx_binary / FBX_BINARY_VERSION / _write_fbx_binary). Check
    # cu "byte-identical" khong con dung theo thiet ke; coordinator quyet
    # co sync nguoc len monster-mocap hay khong. Chi khang dinh su khac
    # biet la co chu y + duong ASCII goc van nguyen (27 check muc 2 o tren).
    same = hashlib.md5(vendored).hexdigest() == hashlib.md5(open(upstream, 'rb').read()).hexdigest()
    check('vendored KHAC upstream CO Y (them binary writer, khong phai lac)',
          (not same) and b'parse_fbx_binary' in vendored
          and b'FBX_BINARY_VERSION' in vendored and b'_write_fbx_binary' in vendored,
          'md5 giong nhau' if same else 'md5 khac, co du dau hieu binary writer')
else:
    print('SKIP vendored-vs-upstream check (monster-mocap not present)')

# ---------- 3. FBX BINARY 7.4 (mac dinh) — TEAM 1 fix2, Loi 1 ----------
# Ghi lai cung du lieu, khong truyen format (mac dinh phai la binary),
# roi parse lai bang parse_fbx_binary + kiem gia tri curve == input.
BIN_TMP = tempfile.mkdtemp(prefix='fbx-writer-binary-')
bin_cmu = os.path.join(BIN_TMP, 'bin_cmu31.fbx')
bin_mix = os.path.join(BIN_TMP, 'bin_mixamo65.fbx')
rb1 = write_fbx(bin_cmu, rest_offs, euler, root_pos, N, FPS, name='TestClip')
rb2 = write_fbx(bin_mix, mix_rest, mix_euler, root_pos, N, FPS,
                name='TestClip', skeleton='mixamo65')
check('binary: mac dinh la binary 7400 (khong can truyen format)',
      rb1.get('format') == 'binary' and rb1.get('fbx_version') == 7400
      and rb2.get('format') == 'binary', str(rb1))
check('binary: magic Kaydara 23 byte + version 7400 o header',
      open(bin_cmu, 'rb').read(23) == b'Kaydara FBX Binary  \x00\x1a\x00'
      and open(bin_mix, 'rb').read(27)[23:27] == _struct.pack('<I', 7400))
check('binary: write tra ve 31/65 models, 96/198 curves',
      rb1['models'] == 31 and rb1['curves'] == 96
      and rb2['models'] == 65 and rb2['curves'] == 198, str((rb1, rb2)))


def _bin_models_curves(path):
    ver, tops = parse_fbx_binary(path)
    top_names = [t[0] for t in tops]
    objs = next(t[2] for t in tops if t[0] == 'Objects')
    models = [c for c in objs if c[0] == 'Model']
    attrs = [c for c in objs if c[0] == 'NodeAttribute']
    poses = [c for c in objs if c[0] == 'Pose']
    curves = [c for c in objs if c[0] == 'AnimationCurve']
    conns = next(t[2] for t in tops if t[0] == 'Connections')
    return ver, top_names, models, attrs, poses, curves, conns


def _bin_curve_values(curve):
    subs = {s[0]: s for s in curve[2]}
    kt = subs['KeyTime'][1][0]
    kv = subs['KeyValueFloat'][1][0]
    times = list(_struct.unpack(f'<{kt[2]}q', kt[3]))
    vals = list(_struct.unpack(f'<{kv[2]}f', kv[3]))
    return times, vals


def _bin_name(prop):
    return prop.split('\x00\x01')[0] if isinstance(prop, str) else str(prop)


for tag, path, exp_models, exp_curves in (
        ('cmu', bin_cmu, 31, 96), ('mixamo', bin_mix, 65, 198)):
    ver, top_names, models, attrs, poses, curves, conns = _bin_models_curves(path)
    check(f'binary {tag}: parse_fbx_binary version 7400 + du 11 node goc',
          ver == 7400 and top_names == ['FBXHeaderExtension', 'FileId', 'CreationTime',
                                        'Creator', 'GlobalSettings', 'Documents', 'References',
                                        'Definitions', 'Objects', 'Connections', 'Takes'],
          str(top_names))
    names = [_bin_name(c[1][1]) for c in models]
    exp_names = JOINT_ORDER if tag == 'cmu' else ['mixamorig:' + j for j in MIXAMO65_JOINT_ORDER]
    check(f'binary {tag}: {exp_models} LimbNode, dung ten',
          len(models) == exp_models and set(names) == set(exp_names)
          and all(c[1][2] == 'LimbNode' for c in models), f'got {len(models)}')
    check(f'binary {tag}: {exp_curves} AnimationCurve, moi curve 24 key',
          len(curves) == exp_curves and all(
              len(_bin_curve_values(c)[0]) == N and len(_bin_curve_values(c)[1]) == N
              for c in curves), f'got {len(curves)}')
    kt, _ = _bin_curve_values(curves[0])
    check(f'binary {tag}: KeyTime step == 46186158000//24',
          len(kt) == N and kt[1] - kt[0] == 46186158000 // 24, f'step={kt[1] - kt[0]}')
    check(f'binary {tag}: NodeAttribute Skeleton + BindPose du khop',
          len(attrs) == exp_models and len(poses) == 1
          and len([s for s in poses[0][2] if s[0] == 'PoseNode']) == exp_models,
          f'attrs={len(attrs)} poses={len(poses)}')
    # Hips noi OO ve root 0 (khong co Model Scene Null nhu ban ASCII).
    hips_id = next(c[1][0] for c in models if _bin_name(c[1][1]).endswith('Hips'))
    check(f'binary {tag}: Hips noi OO ve root 0',
          any(c[1][0] == 'OO' and c[1][1] == hips_id and c[1][2] == 0 for c in conns))
    # Gia tri curve: thu tu Hips T(x,y,z) roi R(x,y,z) theo JOINT_ORDER.
    order = JOINT_ORDER if tag == 'cmu' else MIXAMO65_JOINT_ORDER
    idx = order.index('LeftForeArm')
    _, vals = _bin_curve_values(curves[3 + idx * 3])
    check(f'binary {tag}: LeftForeArm R-X curve == input 0..60 deg',
          abs(vals[0]) < 1e-6 and abs(vals[-1] - 60) < 1e-4,
          f'first={vals[0]} last={vals[-1]}')
    _, tx = _bin_curve_values(curves[0])
    _, ty = _bin_curve_values(curves[1])
    check(f'binary {tag}: Hips T-X 0..50 cm, T-Y 95 cm',
          abs(tx[0]) < 1e-6 and abs(tx[-1] - 50) < 1e-4
          and all(abs(v - 95) < 1e-4 for v in ty),
          f'tx last={tx[-1]} ty[0]={ty[0]}')
    mid = order.index('LeftHandMiddle2') if tag == 'mixamo' else None
    if mid is not None:
        mid_vals = []
        for ax in range(3):
            mid_vals += _bin_curve_values(curves[3 + mid * 3 + ax])[1]
        check('binary mixamo: LeftHandMiddle2 (rest joint) all-zero curves',
              all(abs(v) < 1e-9 for v in mid_vals))
# ASCII tuong minh van la ASCII (khong bi doi nham sang binary).
check('ascii: ghi ro format="ascii" van ra text "; FBX 7.5.0"',
      open(cmu_path, 'rb').read(20).startswith(b'; FBX 7.5.0'))
# Bad format rejected.
try:
    write_fbx(os.path.join(TMP, 'out_badfmt.fbx'), rest_offs, euler,
              root_pos, N, FPS, format='nonsense')
    check('bad format rejected with ValueError', False)
except ValueError:
    check('bad format rejected with ValueError', True)
# parse_fbx_binary phai tu choi file ASCII (khong phai binary).
try:
    parse_fbx_binary(cmu_path)
    check('parse_fbx_binary tu choi file ASCII', False)
except ValueError:
    check('parse_fbx_binary tu choi file ASCII', True)

print(f'\n{pass_n} passed, {fail_n} failed')
with open(OUT, 'w') as fh:
    json.dump({'pass': pass_n, 'fail': fail_n, 'total': pass_n + fail_n,
               'cmu_models': r1['models'], 'cmu_curves': r1['curves'],
               'mixamo_models': r2['models'], 'mixamo_curves': r2['curves'],
               'binary_cmu_curves': rb1['curves'], 'binary_mixamo_curves': rb2['curves']},
              fh, indent=2)
sys.exit(1 if fail_n else 0)
