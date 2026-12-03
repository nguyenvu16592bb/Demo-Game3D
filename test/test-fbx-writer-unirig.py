"""Verify Demo-Game3D/py/fbx_writer.py UniRig-34 mode (ĐỘI 3, 2026-12-03;
cập nhật tích hợp: mặc định write_fbx là BINARY 7.4 từ Fix2 đội 1, nên
kiểm chính bằng parse_fbx_binary; đường ASCII chỉ kiểm tường minh 1 lần).
Builds synthetic solved data (T-pose rest offsets + a gentle elbow bend),
maps it with cmu_to_unirig34(), writes the FBX, then parses it back and checks:
  UniRig34 (binary): 34 models, 105 curves, bare bone_0..bone_33 names,
    28 mapped joints carry the CMU rotation, 6 rest joints are 0 deg,
    parent chain valid, rest offsets present for all 33 non-root joints,
    root T curves on bone_0, swap_sides mirrors A<->B.
  Guards for the ROOT generalisation in write_fbx: cmu31 still writes
    31 models / 96 curves (binary) with Hips T curves; mixamo65 still
    65 / 198. ASCII explicit: 35 / 105 models/curves (có thêm Scene Null).
Run: python3 test/test-fbx-writer-unirig.py  (writes test-fbx-writer-unirig.json)
"""
import json
import math
import tempfile
import os
import re
import struct as _struct
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'py'))
from fbx_writer import (  # noqa: E402
    CMU_TO_UNIRIG34, UNIRIG34_JOINT_ORDER, UNIRIG34_PARENT,
    UNIRIG34_REST_JOINTS, JOINT_ORDER, PARENT,
    MIXAMO65_JOINT_ORDER, CMU_TO_MIXAMO65, cmu_to_mixamo65,
    cmu_to_unirig34, write_fbx, parse_fbx_binary,
)

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'test-fbx-writer-unirig.json')
pass_n = 0
fail_n = 0


def check(name, cond, detail=''):
    global pass_n, fail_n
    if cond:
        pass_n += 1
    else:
        fail_n += 1
    print(f"{'PASS' if cond else 'FAIL'}  {name}" + (f' — {detail}' if detail else ''))


# ---------- synthetic solved data (same fixture as the Mixamo test) ----------
N = 24
FPS = 24
rest_offs = {}
for (parent, joint) in [(p, j) for j in JOINT_ORDER for p in [PARENT[j]] if p]:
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
euler['LeftForeArm'][:, 0] = np.linspace(0, 60, N)
euler['RightLeg'][:, 0] = np.linspace(0, -30, N)
root_pos = np.zeros((N, 3))
root_pos[:, 1] = 0.95
root_pos[:, 0] = np.linspace(0, 0.5, N)

# ---------- 1. cmu_to_unirig34 map ----------
uni_rest, uni_euler = cmu_to_unirig34(rest_offs, euler)
check('map: 28 CMU joints mapped', len(CMU_TO_UNIRIG34) == 28,
      f'got {len(CMU_TO_UNIRIG34)}')
check('map: unirig euler has all 34 joints',
      set(uni_euler.keys()) == set(UNIRIG34_JOINT_ORDER),
      f'got {len(uni_euler)}')
check('map: LeftForeArm rotation carried over (bone_8)',
      np.allclose(uni_euler['bone_8'], euler['LeftForeArm']))
check('map: RightLeg rotation carried over (bone_31)',
      np.allclose(uni_euler['bone_31'], euler['RightLeg']))
rest_joints = [b for b in UNIRIG34_JOINT_ORDER if b in UNIRIG34_REST_JOINTS]
check('map: 6 UniRig joints keep rest rotation', len(rest_joints) == 6,
      f'got {len(rest_joints)}')
check('map: rest joints are all-zero euler',
      all(np.all(uni_euler[b] == 0) for b in rest_joints))
check('map: thumb parent is bone_9 (hand), not bone_10',
      UNIRIG34_PARENT['bone_13'] == 'bone_9')
check('map: index seg 3 parent is bone_11',
      UNIRIG34_PARENT['bone_12'] == 'bone_11')
check('map: rest offset present for all 33 non-root UniRig joints',
      all(((UNIRIG34_PARENT[b], b) in uni_rest)
          for b in UNIRIG34_JOINT_ORDER if UNIRIG34_PARENT[b] is not None),
      f'got {len(uni_rest)} rest entries')
check('map: no rest offset vector is NaN',
      all(np.all(np.isfinite(v)) for v in uni_rest.values()))


def reaches_root(joint):
    cur = joint
    seen = set()
    while cur is not None:
        if cur in seen:
            return False
        seen.add(cur)
        cur = UNIRIG34_PARENT[cur]
    return True


check('map: parent chain acyclic (34 joints, root bone_0)',
      UNIRIG34_PARENT['bone_0'] is None
      and all(reaches_root(b) for b in UNIRIG34_JOINT_ORDER))
uni_rest_sw, uni_euler_sw = cmu_to_unirig34(rest_offs, euler, swap_sides=True)
check('map: swap_sides mirrors LeftArm to bone_17',
      np.allclose(uni_euler_sw['bone_17'], euler['LeftArm'])
      and np.allclose(uni_euler_sw['bone_7'], euler['RightArm']))

# ---------- 2. write + parse back (BINARY là mặc định từ Fix2 đội 1) ----------
def _bin_models_curves(path):
    ver, tops = parse_fbx_binary(path)
    objs = next(t[2] for t in tops if t[0] == 'Objects')
    models = [c for c in objs if c[0] == 'Model']
    curves = [c for c in objs if c[0] == 'AnimationCurve']
    return ver, models, curves


def _bin_curve_values(curve):
    subs = {s[0]: s for s in curve[2]}
    kt = subs['KeyTime'][1][0]
    kv = subs['KeyValueFloat'][1][0]
    times = list(_struct.unpack(f'<{kt[2]}q', kt[3]))
    vals = list(_struct.unpack(f'<{kv[2]}f', kv[3]))
    return times, vals


def _bin_name(prop):
    return prop.split('\x00\x01')[0] if isinstance(prop, str) else str(prop)


def _bin_curve_list(path):
    # Trả curves theo đúng thứ tự writer ghi: T(x,y,z) của root rồi
    # R(x,y,z) theo JOINT_ORDER — cùng quy ước với test-fbx-writer-mixamo.
    _, _, curves = _bin_models_curves(path)
    return [_bin_curve_values(c) for c in curves]


TMP = tempfile.mkdtemp(prefix='fbx-writer-unirig-')
uni_path = os.path.join(TMP, 'out_unirig34.fbx')
r3 = write_fbx(uni_path, uni_rest, uni_euler, root_pos, N, FPS,
               name='TestClip', skeleton='unirig34')
check('unirig: write returns 34 models / 105 curves (binary)',
      r3['models'] == 34 and r3['curves'] == 105, str(r3))

ver_uni, models_uni, curves_uni = _bin_models_curves(uni_path)
check('unirig: binary version 7400',
      ver_uni == 7400, f'ver={ver_uni}')
check('unirig: 34 LimbNode models, bare bone_ names, no mixamorig:',
      len(models_uni) == 34
      and set(_bin_name(c[1][1]) for c in models_uni) == set(UNIRIG34_JOINT_ORDER)
      and not any('mixamorig' in _bin_name(c[1][1]) for c in models_uni),
      f'got {len(models_uni)} models')
check('unirig: 105 curves (34*3 R + 3 T), 24 keys each',
      len(curves_uni) == 105 and all(
          len(_bin_curve_values(c)[0]) == N and len(_bin_curve_values(c)[1]) == N
          for c in curves_uni),
      f'got {len(curves_uni)} curves')
# Curve order: bone_0 T(x,y,z) then per joint R(x,y,z) in JOINT_ORDER.
bin_curves = _bin_curve_list(uni_path)
uni_idx = UNIRIG34_JOINT_ORDER.index('bone_8')
vals = bin_curves[3 + uni_idx * 3][1]
check('unirig: bone_8 (LeftForeArm) R-X curve == input 0..60 deg',
      len(vals) == N and abs(vals[0]) < 1e-6 and abs(vals[-1] - 60) < 1e-4,
      f'first={vals[0]} last={vals[-1]}')
rest_idx = UNIRIG34_JOINT_ORDER.index('bone_12')
rest_vals = []
for ax in range(3):
    rest_vals += bin_curves[3 + rest_idx * 3 + ax][1]
check('unirig: bone_12 (rest joint) all-zero curves',
      all(abs(v) < 1e-9 for v in rest_vals))
# bone_0 T curves: root X 0..0.5 m -> 0..50 cm; Y constant 95 cm.
b0_tx = bin_curves[0][1]
b0_ty = bin_curves[1][1]
check('unirig: bone_0 T-X curve 0..50 cm (root trajectory)',
      abs(b0_tx[0]) < 1e-6 and abs(b0_tx[-1] - 50) < 1e-4,
      f'first={b0_tx[0]} last={b0_tx[-1]}')
check('unirig: bone_0 T-Y curve constant 95 cm',
      all(abs(v - 95) < 1e-4 for v in b0_ty))
kt = bin_curves[0][0]
check('unirig: KeyTime step == 46186158000//24',
      len(kt) == N and kt[1] - kt[0] == 46186158000 // 24, f'step={kt[1] - kt[0]}')
# Đường ASCII tường minh vẫn ra text + 35 models (có thêm Scene Null).
uni_ascii = os.path.join(TMP, 'out_unirig34_ascii.fbx')
r3a = write_fbx(uni_ascii, uni_rest, uni_euler, root_pos, N, FPS,
                name='TestClip', skeleton='unirig34', format='ascii')
text_a = open(uni_ascii).read()
models_a = re.findall(r'Model: \d+, "Model::([^"]+)", "LimbNode"', text_a)
check('unirig ascii: format="ascii" van ra text, 35 models / 105 curves',
      text_a.startswith('; FBX 7.5.0') and r3a['models'] == 35
      and r3a['curves'] == 105 and len(models_a) == 34, str(r3a))

# ---------- 3. ROOT-generalisation guards (cmu31 + mixamo65 unchanged) ----------
cmu_path = os.path.join(TMP, 'out_cmu31.fbx')
r1 = write_fbx(cmu_path, rest_offs, euler, root_pos, N, FPS, name='TestClip')
_, models_cmu, curves_cmu = _bin_models_curves(cmu_path)
check('guard cmu31: write still returns 31 models / 96 curves (binary)',
      r1['models'] == 31 and r1['curves'] == 96, str(r1))
cmu_curves = _bin_curve_list(cmu_path)
hips_tx = cmu_curves[0][1]
check('guard cmu31: Hips T-X curve still 0..50 cm (root not broken by ROOT refactor)',
      abs(hips_tx[0]) < 1e-6 and abs(hips_tx[-1] - 50) < 1e-4,
      f'first={hips_tx[0]} last={hips_tx[-1]}')
mix_rest, mix_euler = cmu_to_mixamo65(rest_offs, euler)
mix_path = os.path.join(TMP, 'out_mixamo65.fbx')
r2 = write_fbx(mix_path, mix_rest, mix_euler, root_pos, N, FPS,
               name='TestClip', skeleton='mixamo65')
check('guard mixamo65: write still returns 65 models / 198 curves (binary)',
      r2['models'] == 65 and r2['curves'] == 198, str(r2))

print(f'\n{pass_n} passed, {fail_n} failed')
with open(OUT, 'w') as fh:
    json.dump({'pass': pass_n, 'fail': fail_n, 'total': pass_n + fail_n,
               'unirig_models': r3['models'], 'unirig_curves': r3['curves']},
              fh, indent=2)
sys.exit(1 if fail_n else 0)
