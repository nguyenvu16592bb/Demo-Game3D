"""Auto Gen Rig AI Pro — batch-generate rigs for a whole folder of meshes
(Blender 5.1).

Runs inside Blender 5.1 OR as plain `python3` (it spawns Blender itself).
It does NOT run in a browser and needs NO API key, NO cloud model,
NO AutoClaw account.

What it does: for every mesh file matching --pattern in --indir, run the
full generate pipeline from scripts/autorig_generate_rig_blender51.py
(imported, NOT copied — in-process mode calls its run_pipeline(); the
default subprocess mode runs the same script in a FRESH Blender process
per file, one file at a time, so a big mesh can never poison the next
file's memory on a low-RAM machine), then write a summary log:

  <outdir>/batch-summary.json  — per file: ok/fail, bones, Test-Rig
                                 score + gates, skin stats, elapsed,
                                 output GLB/FBX bytes, error if any
  <outdir>/batch-summary.log   — same, as plain text
  <outdir>/<stem>/...          — per-file outputs + <stem>.log

Usage (plain python3 — recommended, no Blender session needed first):
  python3 autorig_batch_blender51.py \\
      --indir meshes/ --outdir batch-out/ [--pattern '*.glb']
      [--form auto] [--profile basic35] [--max-rounds 3]

Usage (inside Blender 5.1, same flags after `--`):
  blender --background --python autorig_batch_blender51.py -- \\
      --indir meshes/ --outdir batch-out/

With --in-process (Blender only) the pipeline runs in this process
instead of a fresh Blender per file — faster, but one Blender session
holds every file in turn; prefer the default on low-RAM machines.
"""

import glob
import json
import os
import subprocess
import sys
import time

try:
    import bpy  # noqa: F401  (only present when run inside Blender)
    _IN_BLENDER = True
except ImportError:
    _IN_BLENDER = False

try:
    _SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
except NameError:
    _SCRIPT_DIR = os.getcwd()
if _SCRIPT_DIR not in sys.path:
    sys.path.insert(0, _SCRIPT_DIR)

GENERATE_SCRIPT = os.path.join(_SCRIPT_DIR, "autorig_generate_rig_blender51.py")
DEFAULT_BLENDER = os.path.expanduser(
    "~/workspace/blender/blender-5.1.2-linux-x64/blender")


def parse_args(argv):
    args = {"indir": None, "outdir": None, "form": "auto",
            "profile": "basic35", "pattern": "*.glb", "max_rounds": 3,
            "skin": "nearest", "blender": None, "in_process": False}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ("--indir", "--outdir", "--form", "--profile", "--pattern",
                 "--skin", "--blender") and i + 1 < len(argv):
            args[a[2:]] = argv[i + 1]
            i += 2
        elif a == "--max-rounds" and i + 1 < len(argv):
            args["max_rounds"] = int(argv[i + 1])
            i += 2
        elif a == "--in-process":
            args["in_process"] = True
            i += 1
        else:
            i += 1
    return args


def _extract_json(stdout, begin, end):
    # Blender's C-level version banner ("Blender 5.1.2 (hash ...)")
    # is flushed at exit and lands right after the JSON's closing
    # brace, INSIDE the BEGIN/END block — strict json.loads fails on
    # the trailing text (measured: both batch files "failed" with
    # "no GENERATE_JSON" although the JSON was complete). raw_decode
    # from the first "{" tolerates the banner.
    try:
        chunk = stdout.split(begin, 1)[1].split(end, 1)[0]
        obj, _ = json.JSONDecoder().raw_decode(chunk[chunk.index("{"):])
        return obj
    except Exception:  # noqa: BLE001 - no JSON block in the output
        return None


def _blender_bin(args):
    if args["blender"]:
        return args["blender"]
    if _IN_BLENDER:
        import bpy
        return bpy.app.binary_path
    return DEFAULT_BLENDER


def run_one_subprocess(args, mesh_path, file_outdir, log_path):
    """Generate one rig in a fresh Blender process. Returns summary dict."""
    t0 = time.time()
    cmd = [_blender_bin(args), "--background", "--python", GENERATE_SCRIPT,
           "--", "--mesh", mesh_path, "--form", args["form"],
           "--profile", args["profile"], "--outdir", file_outdir,
           "--max-rounds", str(args["max_rounds"]),
           "--skin", args["skin"]]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=1200)
    elapsed = round(time.time() - t0, 1)
    with open(log_path, "w", encoding="utf-8") as f:
        f.write("CMD: %s\n\n" % " ".join(cmd))
        f.write(proc.stdout or "")
        f.write("\n--- STDERR ---\n")
        f.write(proc.stderr or "")
    summary = _extract_json(proc.stdout or "", "GENERATE_JSON_BEGIN",
                            "GENERATE_JSON_END")
    if summary is None:
        return {"file": os.path.basename(mesh_path), "ok": False,
                "error": "no GENERATE_JSON in Blender output (exit %d; "
                "see %s)" % (proc.returncode, log_path),
                "elapsed_s": elapsed, "log": log_path}
    summary["file"] = os.path.basename(mesh_path)
    summary["elapsed_s"] = elapsed
    summary["log"] = log_path
    return summary


def run_one_in_process(args, mesh_path, file_outdir):
    """Generate one rig in this Blender process (needs bpy)."""
    from autorig_generate_rig_blender51 import run_pipeline
    t0 = time.time()
    summary = run_pipeline({
        "mesh": mesh_path, "form": args["form"], "profile": args["profile"],
        "outdir": file_outdir, "armature": "AutoRigGenAI",
        "max_rounds": args["max_rounds"], "skin": args["skin"],
        "ground_truth": None, "save_blend": False, "export": "both"})
    summary["elapsed_s"] = round(time.time() - t0, 1)
    return summary


def run_batch(args):
    t0 = time.time()
    if not args["indir"] or not os.path.isdir(args["indir"]):
        raise ValueError("input dir not found: %s" % args["indir"])
    if args["in_process"] and not _IN_BLENDER:
        raise ValueError("--in-process needs Blender (run inside Blender "
                         "or drop the flag for subprocess mode)")
    outdir = args["outdir"] or os.path.join(args["indir"], "autorig-batch-out")
    os.makedirs(outdir, exist_ok=True)
    files = sorted(glob.glob(os.path.join(args["indir"], args["pattern"])))
    print("=== autorig_batch_blender51: %d file(s) in %s (pattern %s)"
          % (len(files), args["indir"], args["pattern"]))
    print("    mode: %s  profile: %s  form: %s  outdir: %s"
          % ("in-process" if args["in_process"] else "fresh-Blender-per-file",
             args["profile"], args["form"], outdir))
    results = []
    for mesh_path in files:
        stem = os.path.splitext(os.path.basename(mesh_path))[0]
        file_outdir = os.path.join(outdir, stem)
        os.makedirs(file_outdir, exist_ok=True)
        log_path = os.path.join(file_outdir, stem + ".log")
        print("[%s] %s ..." % (stem, os.path.basename(mesh_path)))
        try:
            if args["in_process"]:
                res = run_one_in_process(args, mesh_path, file_outdir)
                res["file"] = os.path.basename(mesh_path)
                with open(log_path, "w", encoding="utf-8") as f:
                    f.write(json.dumps(res, indent=2))
                res["log"] = log_path
            else:
                res = run_one_subprocess(args, mesh_path, file_outdir,
                                         log_path)
        except Exception as e:  # noqa: BLE001 - per-file failure, keep going
            res = {"file": os.path.basename(mesh_path), "ok": False,
                   "error": str(e), "elapsed_s": 0.0, "log": log_path}
            with open(log_path, "a", encoding="utf-8") as f:
                f.write("\nBATCH ERROR: %s\n" % e)
        ok = bool(res.get("ok"))
        v = res.get("verify", {}) if isinstance(res.get("verify"), dict) else {}
        print("    -> %s bones=%s score=%s elapsed=%.1fs%s"
              % ("OK" if ok else "FAIL", res.get("bones", "-"),
                 v.get("score", "-"), res.get("elapsed_s", 0),
                 "" if ok else " error: %s" % res.get("error", "?")[:120]))
        results.append(res)
    ok_n = sum(1 for r in results if r.get("ok"))
    summary = {
        "tool": "autorig_batch_blender51", "version": "1.0.0",
        "indir": os.path.abspath(args["indir"]),
        "outdir": os.path.abspath(outdir),
        "pattern": args["pattern"], "profile": args["profile"],
        "form": args["form"],
        "mode": "in-process" if args["in_process"] else "fresh-Blender-per-file",
        "total": len(results), "ok": ok_n, "fail": len(results) - ok_n,
        "elapsed_s": round(time.time() - t0, 1),
        "results": [{
            "file": r.get("file"),
            "ok": bool(r.get("ok")),
            "bones": r.get("bones"),
            "score": (r.get("verify") or {}).get("score"),
            "gates": (r.get("verify") or {}).get("gates"),
            "skin": r.get("skin"),
            "exported": r.get("exported"),
            "error": r.get("error"),
            "elapsed_s": r.get("elapsed_s"),
            "log": r.get("log"),
        } for r in results],
    }
    sp = os.path.join(outdir, "batch-summary.json")
    with open(sp, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=1)
    lines = ["Auto Gen Rig AI Pro — batch summary",
             "indir: %s  pattern: %s  profile: %s  form: %s"
             % (summary["indir"], args["pattern"], args["profile"], args["form"]),
             "total: %d  OK: %d  FAIL: %d  elapsed: %.1fs"
             % (summary["total"], summary["ok"], summary["fail"],
                summary["elapsed_s"]),
             ""]
    for r in summary["results"]:
        lines.append("- %s: %s bones=%s score=%s elapsed=%.1fs%s"
                     % (r["file"], "OK" if r["ok"] else "FAIL", r["bones"],
                        r["score"], r["elapsed_s"] or 0,
                        (" error: " + str(r["error"])) if not r["ok"] else ""))
    lp = os.path.join(outdir, "batch-summary.log")
    with open(lp, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print("\n".join(lines))
    print("summary JSON: %s" % sp)
    print("summary log:  %s" % lp)
    return summary


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    args = parse_args(argv)
    try:
        summary = run_batch(args)
    except Exception as e:  # noqa: BLE001 - report, do not crash silently
        import traceback
        traceback.print_exc()
        print("BATCH_JSON_BEGIN")
        print(json.dumps({"ok": False, "error": str(e)}, indent=2))
        print("BATCH_JSON_END")
        return 1
    print("BATCH_JSON_BEGIN")
    print(json.dumps(summary, indent=2))
    print("BATCH_JSON_END")
    return 0 if summary["fail"] == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
