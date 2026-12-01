// autorig-calibration.js — CALIBRATION table for "Auto Rig Pro Gen AI —
// rig WITHOUT guessing bones" (AutoClaw way: measure -> place -> check ->
// fix -> re-measure, in the browser, no API key, no cloud model, no
// AutoClaw account).
//
// WHAT THIS IS: for each body form, the GROUND-TRUTH joint positions
// measured from real rig files on disk, compared against the height-ratio
// prediction that js/autorig-place.js produces on its all-fallback path.
// Each joint stores { measured, predicted, errorMm } plus the correction
// vector (measured - predicted), stored as a FRACTION of the source height
// so it scales to any character height: corrected = ratioPos +
// correctionFrac * heightM.
//
// SOURCES (measured 2026-12-01, script + evidence in
// ~/workspace/autorig-rig-generator-test/calibration/):
//   chibi      — nhanvat23/nhanvat2_Rigged.glb, 21 skin joints, H = 1.0 m
//                (arms-down rest pose; cross-validated on nv3 — see notes).
//   standard   — your_files/X-Bot-Mixamo.fbx via three r160 FBXLoader,
//                65 bones (25 core + 40 finger segments), mesh H = 1.8092 m.
//                T-pose source: elbow/wrist corrections are EXCLUDED —
//                they would move an arms-down character's elbow/wrist up
//                to shoulder height. Shoulder ball + clavicle are
//                rotation centres, rest-pose stable, and are kept.
//   boss-biped — boss1-smooth/boss1_rigged_14clips_SMOOTHED.glb,
//                22 skin joints, H = 1.0 m, arms-out rest pose.
//   quadruped  — nhanvat23/soidown_NeckFix_v3_Rigged.glb, 21 skin joints,
//                body along +z, back height 0.8125 m. Single source file:
//                no second quadruped file exists to cross-validate.
//                Role ids follow js/mapping.js QUAD_ROLES.
//
// WHAT THIS IS NOT: the correction is a measured offset, not a model
// prediction. On the calibration source file itself the residual is 0 by
// construction (correction = measured - predicted); the honest test is the
// cross-check on a second file of the same form (chibi nv2 -> nv3:
// mean 64.8 -> 4.8 mm, max 102 -> 30 mm). Forms with no file stay on the
// pure height ratio (correctPlacement returns the input unchanged, and
// the caller must flag that as a fallback).
//
// Pure module: no DOM, no fetch, no THREE, no imports at all — Node and
// browser can import it directly. No Vietnamese strings in this file
// (error codes + messages are English; the page translates them via t()).
// POSROT v1.1.0 (2026-12-01): the shoulder definition is unified —
// the measured shoulder LANDMARK is the arm ball (upperArmL/R role),
// while the shoulderL/R role stays the clavicle GT and is used only for
// the clavicle's ratio fallback (js/autorig-place.js). The standard
// form now records its excluded T-pose foreArm/hand rows in `excluded`
// (generated from calibration-measurements.json by
// ~/workspace/autogen-posrot-fix-test/pos/gen-posrot-rows.mjs) so the
// size of the trap is visible; they are still NOT corrections. No
// arms-down Mixamo file was found on the machine (15 files checked
// 2026-12-01: mesh-only, T-pose, or bind-pose mismatch), so standard
// elbow/wrist remain unmeasured — not yet measured, no numbers invented.
export const CALIBRATION_VERSION = '1.1.0';

export const CALIBRATION_TABLE = {
  "chibi": {
    "label": "Chibi 1,0 m",
    "kind": "biped",
    "heightM": 1,
    "restPose": "arms-down",
    "source": "nhanvat23/nhanvat2_Rigged.glb (21 skin joints, mesh 37,613 verts)",
    "measuredAt": "2026-11-30",
    "jointCount": 21,
    "metadata": {
      "source": "nhanvat23/nhanvat2_Rigged.glb (21 skin joints, mesh 37,613 verts)",
      "measuredAt": "2026-11-30"
    },
    "ratioMeanMm": 63.6,
    "ratioMaxMm": 102,
    "notes": "GT rig rest pose is arms-down. Corrections transfer to arms-down chibi characters (cross-validated on nhanvat3_Rigged.glb: mean 64.8 -> 4.8 mm, max 102 -> 30 mm, n=21). Chest/upperChest have no GT bone in the 21-bone rig and are not calibrated. POSROT (2026-12-01): the measured shoulder landmark is the arm ball (upperArmL/R role, GT [0.17, 0.7, 0.02]); the shoulderL/R role stays the clavicle GT ([0.05, 0.7, 0.02]) and is used only for the clavicle's ratio fallback.",
    "joints": {
      "hips": {
        "joint": "Pelvis",
        "measured": [
          0,
          0.48,
          0.03
        ],
        "predicted": [
          0,
          0.52,
          0
        ],
        "errorMm": 50,
        "correction": [
          0,
          -0.04,
          0.03
        ],
        "correctionFrac": [
          0,
          -0.04,
          0.03
        ]
      },
      "spine": {
        "joint": "Spine01",
        "measured": [
          0,
          0.57,
          0.03
        ],
        "predicted": [
          0,
          0.6,
          0
        ],
        "errorMm": 42.4,
        "correction": [
          0,
          -0.03,
          0.03
        ],
        "correctionFrac": [
          0,
          -0.03,
          0.03
        ]
      },
      "spine2": {
        "joint": "Spine02",
        "measured": [
          0,
          0.66,
          0.02
        ],
        "predicted": [
          0,
          0.68,
          0
        ],
        "errorMm": 28.3,
        "correction": [
          0,
          -0.02,
          0.02
        ],
        "correctionFrac": [
          0,
          -0.02,
          0.02
        ]
      },
      "neck": {
        "joint": "Neck01",
        "measured": [
          0,
          0.74,
          0.02
        ],
        "predicted": [
          0,
          0.8,
          0
        ],
        "errorMm": 63.2,
        "correction": [
          0,
          -0.06,
          0.02
        ],
        "correctionFrac": [
          0,
          -0.06,
          0.02
        ]
      },
      "head": {
        "joint": "Head",
        "measured": [
          0,
          0.86,
          0.01
        ],
        "predicted": [
          0,
          0.9,
          0
        ],
        "errorMm": 41.2,
        "correction": [
          0,
          -0.04,
          0.01
        ],
        "correctionFrac": [
          0,
          -0.04,
          0.01
        ]
      },
      "shoulderL": {
        "joint": "Clavicle_L",
        "measured": [
          0.05,
          0.7,
          0.02
        ],
        "predicted": [
          0.11,
          0.78,
          0
        ],
        "errorMm": 102,
        "correction": [
          -0.06,
          -0.08,
          0.02
        ],
        "correctionFrac": [
          -0.06,
          -0.08,
          0.02
        ]
      },
      "shoulderR": {
        "joint": "Clavicle_R",
        "measured": [
          -0.05,
          0.7,
          0.02
        ],
        "predicted": [
          -0.11,
          0.78,
          0
        ],
        "errorMm": 102,
        "correction": [
          0.06,
          -0.08,
          0.02
        ],
        "correctionFrac": [
          0.06,
          -0.08,
          0.02
        ]
      },
      "upperArmL": {
        "joint": "UpperArm_L",
        "measured": [
          0.17,
          0.7,
          0.02
        ],
        "predicted": [
          0.16,
          0.76,
          0
        ],
        "errorMm": 64,
        "correction": [
          0.01,
          -0.06,
          0.02
        ],
        "correctionFrac": [
          0.01,
          -0.06,
          0.02
        ]
      },
      "upperArmR": {
        "joint": "UpperArm_R",
        "measured": [
          -0.17,
          0.7,
          0.02
        ],
        "predicted": [
          -0.16,
          0.76,
          0
        ],
        "errorMm": 64,
        "correction": [
          -0.01,
          -0.06,
          0.02
        ],
        "correctionFrac": [
          -0.01,
          -0.06,
          0.02
        ]
      },
      "foreArmL": {
        "joint": "ForeArm_L",
        "measured": [
          0.19,
          0.55,
          0.03
        ],
        "predicted": [
          0.2,
          0.63,
          0
        ],
        "errorMm": 86,
        "correction": [
          -0.01,
          -0.08,
          0.03
        ],
        "correctionFrac": [
          -0.01,
          -0.08,
          0.03
        ]
      },
      "foreArmR": {
        "joint": "ForeArm_R",
        "measured": [
          -0.19,
          0.55,
          0.03
        ],
        "predicted": [
          -0.2,
          0.63,
          0
        ],
        "errorMm": 86,
        "correction": [
          0.01,
          -0.08,
          0.03
        ],
        "correctionFrac": [
          0.01,
          -0.08,
          0.03
        ]
      },
      "handL": {
        "joint": "Hand_L",
        "measured": [
          0.24,
          0.41,
          0.04
        ],
        "predicted": [
          0.22,
          0.49,
          0
        ],
        "errorMm": 91.7,
        "correction": [
          0.02,
          -0.08,
          0.04
        ],
        "correctionFrac": [
          0.02,
          -0.08,
          0.04
        ]
      },
      "handR": {
        "joint": "Hand_R",
        "measured": [
          -0.24,
          0.41,
          0.04
        ],
        "predicted": [
          -0.22,
          0.49,
          0
        ],
        "errorMm": 91.7,
        "correction": [
          -0.02,
          -0.08,
          0.04
        ],
        "correctionFrac": [
          -0.02,
          -0.08,
          0.04
        ]
      },
      "thighL": {
        "joint": "Thigh_L",
        "measured": [
          0.1,
          0.46,
          0.03
        ],
        "predicted": [
          0.06,
          0.5,
          0
        ],
        "errorMm": 64,
        "correction": [
          0.04,
          -0.04,
          0.03
        ],
        "correctionFrac": [
          0.04,
          -0.04,
          0.03
        ]
      },
      "thighR": {
        "joint": "Thigh_R",
        "measured": [
          -0.1,
          0.46,
          0.03
        ],
        "predicted": [
          -0.06,
          0.5,
          0
        ],
        "errorMm": 64,
        "correction": [
          -0.04,
          -0.04,
          0.03
        ],
        "correctionFrac": [
          -0.04,
          -0.04,
          0.03
        ]
      },
      "calfL": {
        "joint": "Calf_L",
        "measured": [
          0.11,
          0.27,
          0.04
        ],
        "predicted": [
          0.07,
          0.28,
          0
        ],
        "errorMm": 57.4,
        "correction": [
          0.04,
          -0.01,
          0.04
        ],
        "correctionFrac": [
          0.04,
          -0.01,
          0.04
        ]
      },
      "calfR": {
        "joint": "Calf_R",
        "measured": [
          -0.11,
          0.27,
          0.04
        ],
        "predicted": [
          -0.07,
          0.28,
          0
        ],
        "errorMm": 57.4,
        "correction": [
          -0.04,
          -0.01,
          0.04
        ],
        "correctionFrac": [
          -0.04,
          -0.01,
          0.04
        ]
      },
      "footL": {
        "joint": "Foot_L",
        "measured": [
          0.1,
          0.08,
          0.03
        ],
        "predicted": [
          0.07,
          0.06,
          0
        ],
        "errorMm": 46.9,
        "correction": [
          0.03,
          0.02,
          0.03
        ],
        "correctionFrac": [
          0.03,
          0.02,
          0.03
        ]
      },
      "footR": {
        "joint": "Foot_R",
        "measured": [
          -0.1,
          0.08,
          0.03
        ],
        "predicted": [
          -0.07,
          0.06,
          0
        ],
        "errorMm": 46.9,
        "correction": [
          -0.03,
          0.02,
          0.03
        ],
        "correctionFrac": [
          -0.03,
          0.02,
          0.03
        ]
      },
      "toeL": {
        "joint": "Toe_L",
        "measured": [
          0.1,
          0.03,
          0.12
        ],
        "predicted": [
          0.07,
          0.02,
          0.09
        ],
        "errorMm": 43.6,
        "correction": [
          0.03,
          0.01,
          0.03
        ],
        "correctionFrac": [
          0.03,
          0.01,
          0.03
        ]
      },
      "toeR": {
        "joint": "Toe_R",
        "measured": [
          -0.1,
          0.03,
          0.12
        ],
        "predicted": [
          -0.07,
          0.02,
          0.09
        ],
        "errorMm": 43.6,
        "correction": [
          -0.03,
          0.01,
          0.03
        ],
        "correctionFrac": [
          -0.03,
          0.01,
          0.03
        ]
      }
    }
  },
  "standard": {
    "label": "Nguoi chuan 1,8 m (Mixamo X-Bot)",
    "kind": "biped",
    "heightM": 1.8092,
    "restPose": "t-pose",
    "source": "your_files/X-Bot-Mixamo.fbx via three r160 FBXLoader (65 bones, cm units, /100 to m)",
    "measuredAt": "2026-11-30",
    "jointCount": 65,
    "metadata": {
      "source": "your_files/X-Bot-Mixamo.fbx via three r160 FBXLoader (65 bones, cm units, /100 to m)",
      "measuredAt": "2026-11-30"
    },
    "ratioMeanMm": 84.8,
    "ratioMaxMm": 162.6,
    "notes": "Source is a T-pose (Mixamo X-Bot). Elbow/wrist corrections are EXCLUDED from this table (they would move an arms-down character's elbow/wrist up to shoulder height); see `excluded` in calibration-measurements.json. Shoulder ball + clavicle are rest-pose stable and are kept. Height is the measured mesh height (1.8092 m), not the nominal 1.8 m. POSROT (2026-12-01): the excluded T-pose foreArm/hand rows are now recorded in `excluded` below (foreArm 313.7 mm, hand 640.2 mm, generated from the real-measurement JSON) so the size of the trap is visible; they are still NOT corrections. No arms-down Mixamo file was found on the machine on 2026-12-01 (15 files checked: mesh-only, T-pose, or bind-pose mismatch) — standard elbow/wrist remain unmeasured (not yet measured; no numbers invented).",
    "excluded": {
      "foreArmL": {
        "joint": "ForeArm_L",
        "measured": [
          0.43,
          1.4409,
          -0.0555
        ],
        "predicted": [
          0.3618,
          1.1398,
          0
        ],
        "errorMm": 313.7,
        "correction": [
          0.0682,
          0.3011,
          -0.0555
        ],
        "correctionFrac": [
          0.0377,
          0.16645,
          -0.03067
        ],
        "excludedReason": "T-pose source: elbow correction does not transfer to an arms-down rest pose"
      },
      "foreArmR": {
        "joint": "ForeArm_R",
        "measured": [
          -0.43,
          1.4409,
          -0.0555
        ],
        "predicted": [
          -0.3618,
          1.1398,
          0
        ],
        "errorMm": 313.7,
        "correction": [
          -0.0682,
          0.3011,
          -0.0555
        ],
        "correctionFrac": [
          -0.0377,
          0.16645,
          -0.03067
        ],
        "excludedReason": "T-pose source: elbow correction does not transfer to an arms-down rest pose"
      },
      "handL": {
        "joint": "Hand_L",
        "measured": [
          0.7133,
          1.4409,
          -0.0555
        ],
        "predicted": [
          0.398,
          0.8865,
          0
        ],
        "errorMm": 640.2,
        "correction": [
          0.3153,
          0.5544,
          -0.0555
        ],
        "correctionFrac": [
          0.17428,
          0.30645,
          -0.03067
        ],
        "excludedReason": "T-pose source: wrist correction does not transfer to an arms-down rest pose"
      },
      "handR": {
        "joint": "Hand_R",
        "measured": [
          -0.7133,
          1.4409,
          -0.0555
        ],
        "predicted": [
          -0.398,
          0.8865,
          0
        ],
        "errorMm": 640.2,
        "correction": [
          -0.3153,
          0.5544,
          -0.0555
        ],
        "correctionFrac": [
          -0.17428,
          0.30645,
          -0.03067
        ],
        "excludedReason": "T-pose source: wrist correction does not transfer to an arms-down rest pose"
      }
    },
    "joints": {
      "hips": {
        "joint": "Pelvis",
        "measured": [
          0,
          1.0431,
          0.0155
        ],
        "predicted": [
          0,
          0.9408,
          0
        ],
        "errorMm": 103.5,
        "correction": [
          0,
          0.1023,
          0.0155
        ],
        "correctionFrac": [
          0,
          0.05654,
          0.00859
        ]
      },
      "spine": {
        "joint": "Spine01",
        "measured": [
          0,
          1.1449,
          0.0169
        ],
        "predicted": [
          0,
          1.0855,
          0
        ],
        "errorMm": 61.7,
        "correction": [
          0,
          0.0594,
          0.0169
        ],
        "correctionFrac": [
          0,
          0.03281,
          0.00932
        ]
      },
      "spine2": {
        "joint": "Spine02",
        "measured": [
          0,
          1.2438,
          0.0022
        ],
        "predicted": [
          0,
          1.2303,
          0
        ],
        "errorMm": 13.7,
        "correction": [
          0,
          0.0136,
          0.0022
        ],
        "correctionFrac": [
          0,
          0.0075,
          0.00119
        ]
      },
      "chest": {
        "joint": "Chest",
        "measured": [
          0,
          1.336,
          -0.0116
        ],
        "predicted": [
          0,
          1.3026,
          0
        ],
        "errorMm": 35.3,
        "correction": [
          0,
          0.0334,
          -0.0116
        ],
        "correctionFrac": [
          0,
          0.01846,
          -0.00639
        ]
      },
      "neck": {
        "joint": "Neck01",
        "measured": [
          0,
          1.5034,
          -0.032
        ],
        "predicted": [
          0,
          1.4474,
          0
        ],
        "errorMm": 64.6,
        "correction": [
          0,
          0.0561,
          -0.032
        ],
        "correctionFrac": [
          0,
          0.03099,
          -0.01771
        ]
      },
      "head": {
        "joint": "Head",
        "measured": [
          0,
          1.5996,
          -0.0152
        ],
        "predicted": [
          0,
          1.6283,
          0
        ],
        "errorMm": 32.4,
        "correction": [
          0,
          -0.0287,
          -0.0152
        ],
        "correctionFrac": [
          0,
          -0.01585,
          -0.0084
        ]
      },
      "shoulderL": {
        "joint": "Clavicle_L",
        "measured": [
          0.0457,
          1.4462,
          -0.0332
        ],
        "predicted": [
          0.199,
          1.4112,
          0
        ],
        "errorMm": 160.7,
        "correction": [
          -0.1533,
          0.035,
          -0.0332
        ],
        "correctionFrac": [
          -0.08474,
          0.01935,
          -0.01833
        ]
      },
      "shoulderR": {
        "joint": "Clavicle_R",
        "measured": [
          -0.0457,
          1.4462,
          -0.0332
        ],
        "predicted": [
          -0.199,
          1.4112,
          0
        ],
        "errorMm": 160.7,
        "correction": [
          0.1533,
          0.035,
          -0.0332
        ],
        "correctionFrac": [
          0.08474,
          0.01935,
          -0.01833
        ]
      },
      "upperArmL": {
        "joint": "UpperArm_L",
        "measured": [
          0.1516,
          1.4409,
          -0.0555
        ],
        "predicted": [
          0.2895,
          1.375,
          0
        ],
        "errorMm": 162.6,
        "correction": [
          -0.1378,
          0.0659,
          -0.0555
        ],
        "correctionFrac": [
          -0.07619,
          0.03645,
          -0.03067
        ]
      },
      "upperArmR": {
        "joint": "UpperArm_R",
        "measured": [
          -0.1516,
          1.4409,
          -0.0555
        ],
        "predicted": [
          -0.2895,
          1.375,
          0
        ],
        "errorMm": 162.6,
        "correction": [
          0.1378,
          0.0659,
          -0.0555
        ],
        "correctionFrac": [
          0.07619,
          0.03645,
          -0.03067
        ]
      },
      "thighL": {
        "joint": "Thigh_L",
        "measured": [
          0.0821,
          0.9756,
          -0.0005
        ],
        "predicted": [
          0.1086,
          0.9046,
          0
        ],
        "errorMm": 75.7,
        "correction": [
          -0.0265,
          0.071,
          -0.0005
        ],
        "correctionFrac": [
          -0.01463,
          0.03922,
          -0.00025
        ]
      },
      "thighR": {
        "joint": "Thigh_R",
        "measured": [
          -0.0821,
          0.9756,
          -0.0005
        ],
        "predicted": [
          -0.1086,
          0.9046,
          0
        ],
        "errorMm": 75.7,
        "correction": [
          0.0265,
          0.071,
          -0.0005
        ],
        "correctionFrac": [
          0.01463,
          0.03922,
          -0.00025
        ]
      },
      "calfL": {
        "joint": "Calf_L",
        "measured": [
          0.0821,
          0.5319,
          0.003
        ],
        "predicted": [
          0.1266,
          0.5066,
          0
        ],
        "errorMm": 51.3,
        "correction": [
          -0.0446,
          0.0253,
          0.003
        ],
        "correctionFrac": [
          -0.02463,
          0.01397,
          0.00167
        ]
      },
      "calfR": {
        "joint": "Calf_R",
        "measured": [
          -0.0821,
          0.5319,
          0.003
        ],
        "predicted": [
          -0.1266,
          0.5066,
          0
        ],
        "errorMm": 51.3,
        "correction": [
          0.0446,
          0.0253,
          0.003
        ],
        "correctionFrac": [
          0.02463,
          0.01397,
          0.00166
        ]
      },
      "footL": {
        "joint": "Foot_L",
        "measured": [
          0.0821,
          0.0876,
          -0.0274
        ],
        "predicted": [
          0.1266,
          0.1086,
          0
        ],
        "errorMm": 56.4,
        "correction": [
          -0.0446,
          -0.0209,
          -0.0274
        ],
        "correctionFrac": [
          -0.02463,
          -0.01157,
          -0.01516
        ]
      },
      "footR": {
        "joint": "Foot_R",
        "measured": [
          -0.0821,
          0.0876,
          -0.0274
        ],
        "predicted": [
          -0.1266,
          0.1086,
          0
        ],
        "errorMm": 56.4,
        "correction": [
          0.0446,
          -0.0209,
          -0.0274
        ],
        "correctionFrac": [
          0.02463,
          -0.01157,
          -0.01516
        ]
      },
      "toeL": {
        "joint": "Toe_L",
        "measured": [
          0.0821,
          0.0003,
          0.0797
        ],
        "predicted": [
          0.1266,
          0.0362,
          0.1628
        ],
        "errorMm": 100.9,
        "correction": [
          -0.0446,
          -0.0359,
          -0.0831
        ],
        "correctionFrac": [
          -0.02463,
          -0.01982,
          -0.04596
        ]
      },
      "toeR": {
        "joint": "Toe_R",
        "measured": [
          -0.0821,
          0.0003,
          0.0797
        ],
        "predicted": [
          -0.1266,
          0.0362,
          0.1628
        ],
        "errorMm": 100.9,
        "correction": [
          0.0446,
          -0.0359,
          -0.0832
        ],
        "correctionFrac": [
          0.02463,
          -0.01982,
          -0.04596
        ]
      }
    }
  },
  "boss-biped": {
    "label": "Quai 2 chan (boss1)",
    "kind": "biped",
    "heightM": 1,
    "restPose": "arms-out",
    "source": "boss1-smooth/boss1_rigged_14clips_SMOOTHED.glb (22 skin joints)",
    "measuredAt": "2026-11-30",
    "jointCount": 22,
    "metadata": {
      "source": "boss1-smooth/boss1_rigged_14clips_SMOOTHED.glb (22 skin joints)",
      "measuredAt": "2026-11-30"
    },
    "ratioMeanMm": 142.6,
    "ratioMaxMm": 291.3,
    "notes": "GT rig rest pose is arms-out (upper arm ~40 deg from vertical). Corrections apply to boss-like rest poses. No separate Spine02 bone in the 22-bone rig, so spine2 is not calibrated.",
    "joints": {
      "hips": {
        "joint": "Pelvis",
        "measured": [
          0,
          0.42,
          0.02
        ],
        "predicted": [
          0,
          0.52,
          0
        ],
        "errorMm": 102,
        "correction": [
          0,
          -0.1,
          0.02
        ],
        "correctionFrac": [
          0,
          -0.1,
          0.02
        ]
      },
      "spine": {
        "joint": "Spine01",
        "measured": [
          0,
          0.56,
          0.035
        ],
        "predicted": [
          0,
          0.6,
          0
        ],
        "errorMm": 53.2,
        "correction": [
          0,
          -0.04,
          0.035
        ],
        "correctionFrac": [
          0,
          -0.04,
          0.035
        ]
      },
      "chest": {
        "joint": "Chest",
        "measured": [
          0,
          0.66,
          0.05
        ],
        "predicted": [
          0,
          0.72,
          0
        ],
        "errorMm": 78.1,
        "correction": [
          0,
          -0.06,
          0.05
        ],
        "correctionFrac": [
          0,
          -0.06,
          0.05
        ]
      },
      "neck": {
        "joint": "Neck01",
        "measured": [
          0,
          0.74,
          0.07
        ],
        "predicted": [
          0,
          0.8,
          0
        ],
        "errorMm": 92.2,
        "correction": [
          0,
          -0.06,
          0.07
        ],
        "correctionFrac": [
          0,
          -0.06,
          0.07
        ]
      },
      "head": {
        "joint": "Head",
        "measured": [
          0,
          0.78,
          0.08
        ],
        "predicted": [
          0,
          0.9,
          0
        ],
        "errorMm": 144.2,
        "correction": [
          0,
          -0.12,
          0.08
        ],
        "correctionFrac": [
          0,
          -0.12,
          0.08
        ]
      },
      "shoulderL": {
        "joint": "Clavicle_L",
        "measured": [
          0.04,
          0.7,
          0.05
        ],
        "predicted": [
          0.11,
          0.78,
          0
        ],
        "errorMm": 117.5,
        "correction": [
          -0.07,
          -0.08,
          0.05
        ],
        "correctionFrac": [
          -0.07,
          -0.08,
          0.05
        ]
      },
      "shoulderR": {
        "joint": "Clavicle_R",
        "measured": [
          -0.04,
          0.7,
          0.05
        ],
        "predicted": [
          -0.11,
          0.78,
          0
        ],
        "errorMm": 117.5,
        "correction": [
          0.07,
          -0.08,
          0.05
        ],
        "correctionFrac": [
          0.07,
          -0.08,
          0.05
        ]
      },
      "upperArmL": {
        "joint": "UpperArm_L",
        "measured": [
          0.18,
          0.68,
          0.06
        ],
        "predicted": [
          0.16,
          0.76,
          0
        ],
        "errorMm": 102,
        "correction": [
          0.02,
          -0.08,
          0.06
        ],
        "correctionFrac": [
          0.02,
          -0.08,
          0.06
        ]
      },
      "upperArmR": {
        "joint": "UpperArm_R",
        "measured": [
          -0.18,
          0.68,
          0.06
        ],
        "predicted": [
          -0.16,
          0.76,
          0
        ],
        "errorMm": 102,
        "correction": [
          -0.02,
          -0.08,
          0.06
        ],
        "correctionFrac": [
          -0.02,
          -0.08,
          0.06
        ]
      },
      "foreArmL": {
        "joint": "ForeArm_L",
        "measured": [
          0.32,
          0.45,
          0.105
        ],
        "predicted": [
          0.2,
          0.63,
          0
        ],
        "errorMm": 240.5,
        "correction": [
          0.12,
          -0.18,
          0.105
        ],
        "correctionFrac": [
          0.12,
          -0.18,
          0.105
        ]
      },
      "foreArmR": {
        "joint": "ForeArm_R",
        "measured": [
          -0.32,
          0.45,
          0.105
        ],
        "predicted": [
          -0.2,
          0.63,
          0
        ],
        "errorMm": 240.5,
        "correction": [
          -0.12,
          -0.18,
          0.105
        ],
        "correctionFrac": [
          -0.12,
          -0.18,
          0.105
        ]
      },
      "handL": {
        "joint": "Hand_L",
        "measured": [
          0.355,
          0.27,
          0.135
        ],
        "predicted": [
          0.22,
          0.49,
          0
        ],
        "errorMm": 291.3,
        "correction": [
          0.135,
          -0.22,
          0.135
        ],
        "correctionFrac": [
          0.135,
          -0.22,
          0.135
        ]
      },
      "handR": {
        "joint": "Hand_R",
        "measured": [
          -0.355,
          0.27,
          0.135
        ],
        "predicted": [
          -0.22,
          0.49,
          0
        ],
        "errorMm": 291.3,
        "correction": [
          -0.135,
          -0.22,
          0.135
        ],
        "correctionFrac": [
          -0.135,
          -0.22,
          0.135
        ]
      },
      "thighL": {
        "joint": "Thigh_L",
        "measured": [
          0.155,
          0.42,
          0.07
        ],
        "predicted": [
          0.06,
          0.5,
          0
        ],
        "errorMm": 142.6,
        "correction": [
          0.095,
          -0.08,
          0.07
        ],
        "correctionFrac": [
          0.095,
          -0.08,
          0.07
        ]
      },
      "thighR": {
        "joint": "Thigh_R",
        "measured": [
          -0.155,
          0.42,
          0.07
        ],
        "predicted": [
          -0.06,
          0.5,
          0
        ],
        "errorMm": 142.6,
        "correction": [
          -0.095,
          -0.08,
          0.07
        ],
        "correctionFrac": [
          -0.095,
          -0.08,
          0.07
        ]
      },
      "calfL": {
        "joint": "Calf_L",
        "measured": [
          0.158,
          0.2,
          0.06
        ],
        "predicted": [
          0.07,
          0.28,
          0
        ],
        "errorMm": 133.2,
        "correction": [
          0.088,
          -0.08,
          0.06
        ],
        "correctionFrac": [
          0.088,
          -0.08,
          0.06
        ]
      },
      "calfR": {
        "joint": "Calf_R",
        "measured": [
          -0.158,
          0.2,
          0.06
        ],
        "predicted": [
          -0.07,
          0.28,
          0
        ],
        "errorMm": 133.2,
        "correction": [
          -0.088,
          -0.08,
          0.06
        ],
        "correctionFrac": [
          -0.088,
          -0.08,
          0.06
        ]
      },
      "footL": {
        "joint": "Foot_L",
        "measured": [
          0.158,
          0.055,
          0.075
        ],
        "predicted": [
          0.07,
          0.06,
          0
        ],
        "errorMm": 115.7,
        "correction": [
          0.088,
          -0.005,
          0.075
        ],
        "correctionFrac": [
          0.088,
          -0.005,
          0.075
        ]
      },
      "footR": {
        "joint": "Foot_R",
        "measured": [
          -0.158,
          0.055,
          0.075
        ],
        "predicted": [
          -0.07,
          0.06,
          0
        ],
        "errorMm": 115.7,
        "correction": [
          -0.088,
          -0.005,
          0.075
        ],
        "correctionFrac": [
          -0.088,
          -0.005,
          0.075
        ]
      },
      "toeL": {
        "joint": "Toe_L",
        "measured": [
          0.158,
          0.03,
          0.17
        ],
        "predicted": [
          0.07,
          0.02,
          0.09
        ],
        "errorMm": 119.3,
        "correction": [
          0.088,
          0.01,
          0.08
        ],
        "correctionFrac": [
          0.088,
          0.01,
          0.08
        ]
      },
      "toeR": {
        "joint": "Toe_R",
        "measured": [
          -0.158,
          0.03,
          0.17
        ],
        "predicted": [
          -0.07,
          0.02,
          0.09
        ],
        "errorMm": 119.3,
        "correction": [
          -0.088,
          0.01,
          0.08
        ],
        "correctionFrac": [
          -0.088,
          0.01,
          0.08
        ]
      }
    }
  },
  "quadruped": {
    "label": "Thu 4 chan (soidown)",
    "kind": "quadruped",
    "heightM": 0.8125,
    "restPose": "standing",
    "source": "nhanvat23/soidown_NeckFix_v3_Rigged.glb (21 skin joints, body along +z, back height 0.8125 m)",
    "measuredAt": "2026-11-30",
    "jointCount": 21,
    "metadata": {
      "source": "nhanvat23/soidown_NeckFix_v3_Rigged.glb (21 skin joints, body along +z, back height 0.8125 m)",
      "measuredAt": "2026-11-30"
    },
    "ratioMeanMm": 223.7,
    "ratioMaxMm": 335.2,
    "notes": "Single source file (soidown); no second quadruped file exists to cross-validate, so these corrections are single-source. Role ids follow js/mapping.js QUAD_ROLES. Ratio leg x (0.44W) and head z (0.56L) are far off on this body, so the corrections are large (mean 223.7 mm) — that is the point of the table, not an error in it.",
    "joints": {
      "pelvis": {
        "joint": "Pelvis",
        "measured": [
          0,
          0.38,
          -0.16
        ],
        "predicted": [
          0,
          0.4712,
          -0.35
        ],
        "errorMm": 210.8,
        "correction": [
          0,
          -0.0913,
          0.19
        ],
        "correctionFrac": [
          0,
          -0.11231,
          0.23385
        ]
      },
      "spine01": {
        "joint": "Spine01",
        "measured": [
          0,
          0.43,
          -0.02
        ],
        "predicted": [
          0,
          0.4875,
          -0.12
        ],
        "errorMm": 115.4,
        "correction": [
          0,
          -0.0575,
          0.1
        ],
        "correctionFrac": [
          0,
          -0.07077,
          0.12308
        ]
      },
      "chest": {
        "joint": "Chest",
        "measured": [
          0,
          0.46,
          0.12
        ],
        "predicted": [
          0,
          0.4712,
          0.35
        ],
        "errorMm": 230.3,
        "correction": [
          0,
          -0.0113,
          -0.23
        ],
        "correctionFrac": [
          0,
          -0.01385,
          -0.28308
        ]
      },
      "neck": {
        "joint": "Neck",
        "measured": [
          0,
          0.58,
          0.19
        ],
        "predicted": [
          0,
          0.52,
          0.46
        ],
        "errorMm": 276.6,
        "correction": [
          0,
          0.06,
          -0.27
        ],
        "correctionFrac": [
          0,
          0.07385,
          -0.33231
        ]
      },
      "head": {
        "joint": "Head",
        "measured": [
          0,
          0.68,
          0.25
        ],
        "predicted": [
          0,
          0.5525,
          0.56
        ],
        "errorMm": 335.2,
        "correction": [
          0,
          0.1275,
          -0.31
        ],
        "correctionFrac": [
          0,
          0.15692,
          -0.38154
        ]
      },
      "shoulderFL": {
        "joint": "Shoulder_L",
        "measured": [
          0.055,
          0.44,
          0.18
        ],
        "predicted": [
          0.1978,
          0.4469,
          0.32
        ],
        "errorMm": 200.1,
        "correction": [
          -0.1428,
          -0.0069,
          -0.14
        ],
        "correctionFrac": [
          -0.17572,
          -0.00846,
          -0.17231
        ]
      },
      "shoulderFR": {
        "joint": "Shoulder_R",
        "measured": [
          -0.055,
          0.44,
          0.18
        ],
        "predicted": [
          -0.1978,
          0.4469,
          0.32
        ],
        "errorMm": 200.1,
        "correction": [
          0.1428,
          -0.0069,
          -0.14
        ],
        "correctionFrac": [
          0.17572,
          -0.00846,
          -0.17231
        ]
      },
      "elbowFL": {
        "joint": "FrontUpper_L",
        "measured": [
          0.105,
          0.42,
          0.19
        ],
        "predicted": [
          0.229,
          0.2925,
          0.33
        ],
        "errorMm": 226.3,
        "correction": [
          -0.124,
          0.1275,
          -0.14
        ],
        "correctionFrac": [
          -0.15261,
          0.15692,
          -0.17231
        ]
      },
      "elbowFR": {
        "joint": "FrontUpper_R",
        "measured": [
          -0.105,
          0.42,
          0.19
        ],
        "predicted": [
          -0.229,
          0.2925,
          0.33
        ],
        "errorMm": 226.3,
        "correction": [
          0.124,
          0.1275,
          -0.14
        ],
        "correctionFrac": [
          0.15261,
          0.15692,
          -0.17231
        ]
      },
      "wristFL": {
        "joint": "FrontLower_L",
        "measured": [
          0.1,
          0.25,
          0.185
        ],
        "predicted": [
          0.229,
          0.1463,
          0.33
        ],
        "errorMm": 220.1,
        "correction": [
          -0.129,
          0.1037,
          -0.145
        ],
        "correctionFrac": [
          -0.15877,
          0.12769,
          -0.17846
        ]
      },
      "wristFR": {
        "joint": "FrontLower_R",
        "measured": [
          -0.1,
          0.25,
          0.185
        ],
        "predicted": [
          -0.229,
          0.1463,
          0.33
        ],
        "errorMm": 220.1,
        "correction": [
          0.129,
          0.1037,
          -0.145
        ],
        "correctionFrac": [
          0.15877,
          0.12769,
          -0.17846
        ]
      },
      "pawFL": {
        "joint": "FrontPaw_L",
        "measured": [
          0.114,
          0.08,
          0.228
        ],
        "predicted": [
          0.229,
          0.0163,
          0.37
        ],
        "errorMm": 193.5,
        "correction": [
          -0.115,
          0.0637,
          -0.142
        ],
        "correctionFrac": [
          -0.14153,
          0.07846,
          -0.17477
        ]
      },
      "pawFR": {
        "joint": "FrontPaw_R",
        "measured": [
          -0.114,
          0.08,
          0.228
        ],
        "predicted": [
          -0.229,
          0.0163,
          0.37
        ],
        "errorMm": 193.5,
        "correction": [
          0.115,
          0.0637,
          -0.142
        ],
        "correctionFrac": [
          0.14153,
          0.07846,
          -0.17477
        ]
      },
      "hipHL": {
        "joint": "Hip_L",
        "measured": [
          0.09,
          0.42,
          -0.12
        ],
        "predicted": [
          0.1978,
          0.4469,
          -0.32
        ],
        "errorMm": 228.8,
        "correction": [
          -0.1078,
          -0.0269,
          0.2
        ],
        "correctionFrac": [
          -0.13264,
          -0.03308,
          0.24615
        ]
      },
      "hipHR": {
        "joint": "Hip_R",
        "measured": [
          -0.09,
          0.42,
          -0.12
        ],
        "predicted": [
          -0.1978,
          0.4469,
          -0.32
        ],
        "errorMm": 228.8,
        "correction": [
          0.1078,
          -0.0269,
          0.2
        ],
        "correctionFrac": [
          0.13264,
          -0.03308,
          0.24615
        ]
      },
      "kneeHL": {
        "joint": "HindUpper_L",
        "measured": [
          0.11,
          0.25,
          -0.16
        ],
        "predicted": [
          0.229,
          0.2925,
          -0.33
        ],
        "errorMm": 211.8,
        "correction": [
          -0.119,
          -0.0425,
          0.17
        ],
        "correctionFrac": [
          -0.14646,
          -0.05231,
          0.20923
        ]
      },
      "kneeHR": {
        "joint": "HindUpper_R",
        "measured": [
          -0.11,
          0.25,
          -0.16
        ],
        "predicted": [
          -0.229,
          0.2925,
          -0.33
        ],
        "errorMm": 211.8,
        "correction": [
          0.119,
          -0.0425,
          0.17
        ],
        "correctionFrac": [
          0.14646,
          -0.05231,
          0.20923
        ]
      },
      "ankleHL": {
        "joint": "HindLower_L",
        "measured": [
          0.107,
          0.1,
          -0.145
        ],
        "predicted": [
          0.229,
          0.1463,
          -0.33
        ],
        "errorMm": 226.4,
        "correction": [
          -0.122,
          -0.0462,
          0.185
        ],
        "correctionFrac": [
          -0.15015,
          -0.05692,
          0.22769
        ]
      },
      "ankleHR": {
        "joint": "HindLower_R",
        "measured": [
          -0.107,
          0.1,
          -0.145
        ],
        "predicted": [
          -0.229,
          0.1463,
          -0.33
        ],
        "errorMm": 226.4,
        "correction": [
          0.122,
          -0.0462,
          0.185
        ],
        "correctionFrac": [
          0.15015,
          -0.05692,
          0.22769
        ]
      },
      "pawHL": {
        "joint": "HindPaw_L",
        "measured": [
          0.107,
          0.03,
          -0.143
        ],
        "predicted": [
          0.229,
          0.0163,
          -0.37
        ],
        "errorMm": 258.1,
        "correction": [
          -0.122,
          0.0138,
          0.227
        ],
        "correctionFrac": [
          -0.15015,
          0.01692,
          0.27938
        ]
      },
      "pawHR": {
        "joint": "HindPaw_R",
        "measured": [
          -0.107,
          0.03,
          -0.143
        ],
        "predicted": [
          -0.229,
          0.0163,
          -0.37
        ],
        "errorMm": 258.1,
        "correction": [
          0.122,
          0.0138,
          0.227
        ],
        "correctionFrac": [
          0.15015,
          0.01692,
          0.27938
        ]
      }
    }
  }
};

export const FORMS = Object.keys(CALIBRATION_TABLE);

// Body-form id -> calibration form. Human variants without their own file
// (child/short/tall) use the nearest measured human form (standard);
// every monster-biped variant uses the boss file; winged / four-armed /
// centaur / snake / spider / floating have no file and resolve to null
// (pure ratio fallback, flagged by the caller — never silently calibrated).
const FORM_ALIASES = {
  chibi: 'chibi',
  child: 'standard', short: 'standard', standard: 'standard', tall: 'standard',
  human: 'standard',
  'horned-humanoid': 'boss-biped', 'rock-armored': 'boss-biped', ogre: 'boss-biped',
  goblin: 'boss-biped', 'long-arms-short-legs': 'boss-biped', hunchback: 'boss-biped',
  tailed: 'boss-biped', digitigrade: 'boss-biped', 'big-head-small-body': 'boss-biped',
  'wide-shoulders': 'boss-biped', 'long-neck': 'boss-biped', 'no-neck': 'boss-biped',
  'big-belly': 'boss-biped', 'heavy-hunch': 'boss-biped', 'small-head': 'boss-biped',
  'bow-legs': 'boss-biped', 'monster-biped': 'boss-biped', monster: 'boss-biped',
  'boss-biped': 'boss-biped', // the table id itself (was missing: the form
  // never resolved and silently fell back to pure ratio)
  quadruped: 'quadruped', soidown: 'quadruped',
};

const isVec3 = (p) => Array.isArray(p) && p.length === 3 && p.every((v) => Number.isFinite(v));

// Resolve a body-form id (or a form object with .id, or null/'auto') to a
// calibration form id, or null when no calibration data exists for it.
// With no form id at all, the height alone decides between the two human
// forms (chibi 0.85–1.15 m, standard 1.62–1.92 m); anything else is null.
export function resolveCalibrationForm(formId, heightM = null) {
  const id = typeof formId === 'string' ? formId
    : (formId && typeof formId === 'object' && typeof formId.id === 'string' ? formId.id : null);
  if (id && FORM_ALIASES[id]) return FORM_ALIASES[id];
  if (id) {
    // Compound variant ids are "<base-form>-<trait>-<trait>..." (e.g.
    // 'chibi-thin-short-arms-big-head-no-neck' from measureLandmarks).
    // The longest known alias that is a strict '-' prefix of the id is
    // the DECLARED base form, not a guess — resolve to it. Prefix-anchored,
    // so a trait later in the string (e.g. 'no-neck' at the end of the
    // chibi id above) can never hijack the resolution.
    let best = null;
    for (const alias of Object.keys(FORM_ALIASES)) {
      if (id.startsWith(alias + '-') && (best === null || alias.length > best.length)) best = alias;
    }
    if (best) return FORM_ALIASES[best];
    return null; // a known form id with no file: never guess a neighbour
  }
  const H = Number(heightM);
  if (Number.isFinite(H) && H > 0) {
    if (H >= 0.85 && H <= 1.15) return 'chibi';
    if (H >= 1.62 && H <= 1.92) return 'standard';
  }
  return null;
}

// The calibration entry for a form id (aliases resolved), or null.
export function getCalibration(formId) {
  const cal = resolveCalibrationForm(formId, null);
  return cal ? CALIBRATION_TABLE[cal] : null;
}

// Distance between two positions, in millimetres. Pure.
export function measureErrorMm(measuredPos, predictedPos) {
  if (!isVec3(measuredPos)) throw new Error('measureErrorMm: measuredPos must be a finite [x, y, z] array');
  if (!isVec3(predictedPos)) throw new Error('measureErrorMm: predictedPos must be a finite [x, y, z] array');
  return Math.hypot(
    measuredPos[0] - predictedPos[0],
    measuredPos[1] - predictedPos[1],
    measuredPos[2] - predictedPos[2]) * 1000;
}

// The ratio error recorded for one joint, in millimetres, or null when the
// form or the joint has no calibration data.
export function calibrationErrorMm(formId, jointName) {
  const entry = getCalibration(formId);
  if (!entry || !entry.joints) return null;
  const row = entry.joints[jointName];
  return row && Number.isFinite(row.errorMm) ? row.errorMm : null;
}

// Correct a height-ratio joint position with the measured calibration
// offset for (formId, jointName). ratioPos is in metres at height heightM;
// the stored correction is a fraction of the source height, so it scales
// linearly with heightM. Returns a NEW array. When the form or the joint
// has no calibration data the input is returned unchanged (the caller must
// flag that joint as a pure-ratio fallback — this function never invents
// a correction).
export function correctPlacement(formId, jointName, ratioPos, heightM) {
  if (!isVec3(ratioPos)) throw new Error('correctPlacement: ratioPos must be a finite [x, y, z] array');
  const H = Number(heightM);
  if (!Number.isFinite(H) || H <= 0) throw new Error(`correctPlacement: heightM must be a positive number, got ${heightM}`);
  const cal = resolveCalibrationForm(formId, H);
  if (!cal) return [...ratioPos];
  const entry = CALIBRATION_TABLE[cal];
  const row = entry && entry.joints ? entry.joints[jointName] : null;
  if (!row || !Array.isArray(row.correctionFrac) || row.correctionFrac.length !== 3
    || !row.correctionFrac.every((v) => Number.isFinite(v))) return [...ratioPos];
  return [
    ratioPos[0] + row.correctionFrac[0] * H,
    ratioPos[1] + row.correctionFrac[1] * H,
    ratioPos[2] + row.correctionFrac[2] * H,
  ];
}
