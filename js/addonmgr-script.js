// addonmgr-script.js — Sinh script Python (.py) để user chạy trong Blender
// (Scripting workspace) cài + bật các add-on đã chọn từ file .zip họ tải về.
// TRUNG THỰC: script KHÔNG tải add-on hộ user (đặc biệt ARP trả phí) —
// user tự tải .zip chính thức về 1 thư mục, sửa đúng 1 chỗ ZIP_DIR ở đầu file.

export function buildBlenderInstallScript(selected, opts = {}) {
  const zipDir = opts.zipDir || 'C:/Users/USERNAME/Downloads/blender_addons';
  const lines = [];
  lines.push('# Blender Add-on Installer — sinh bởi Demo-Game3D / tools/blender-addons.html');
  lines.push('# CÁCH DÙNG:');
  lines.push('#   1. Tải file .zip CHÍNH THỨC của từng add-on (link ở dưới) về 1 thư mục.');
  lines.push('#   2. Sửa đúng 1 chỗ: ZIP_DIR ở dưới thành thư mục chứa .zip của bạn.');
  lines.push('#   3. Trong Blender: Scripting workspace -> Open file .py này -> Run Script.');
  lines.push('#   4. Add-on trả phí (Auto-Rig Pro, RealMotion Pro) KHÔNG kèm trong script — phải mua');
  lines.push('#      chính thức rồi mới có file .zip để cài. Script không tải hộ, không crack.');
  lines.push('# Sinh ngày: ' + (opts.date || new Date().toISOString().slice(0, 10)));
  lines.push('');
  lines.push('import bpy');
  lines.push('import os');
  lines.push('');
  lines.push('# >>> SỬA ĐÚNG 1 CHỖ NÀY: thư mục chứa các file .zip đã tải về <<<');
  lines.push(`ZIP_DIR = r"${zipDir}"`);
  lines.push('');
  lines.push('ADDONS = [');
  for (const a of selected) {
    lines.push('    {');
    lines.push(`        "id": "${a.id}",`);
    lines.push(`        "name": "${a.name.replace(/"/g, "'")}",`);
    lines.push(`        "module": "${a.module}",`);
    lines.push(`        "zip": ${a.zipHint ? `"${a.zipHint}"` : 'None'},  # tải chính thức: ${a.url}`);
    lines.push(`        "builtin": ${a.builtin ? 'True' : 'False'},`);
    lines.push('    },');
  }
  lines.push(']');
  lines.push('');
  lines.push('installed = []');
  lines.push('missing = []');
  lines.push('for a in ADDONS:');
  lines.push('    if a["builtin"]:');
  lines.push('        try:');
  lines.push('            bpy.ops.preferences.addon_enable(module=a["module"])');
  lines.push('            installed.append(a["name"] + " (built-in, enabled)")');
  lines.push('        except Exception as e:');
  lines.push('            missing.append(a["name"] + ": " + str(e))');
  lines.push('        continue');
  lines.push('    path = os.path.join(ZIP_DIR, a["zip"])');
  lines.push('    if not os.path.isfile(path):');
  lines.push('        missing.append(a["name"] + ": khong thay file " + path)');
  lines.push('        continue');
  lines.push('    try:');
  lines.push('        bpy.ops.preferences.addon_install(filepath=path)');
  lines.push('        bpy.ops.preferences.addon_enable(module=a["module"])');
  lines.push('        installed.append(a["name"])');
  lines.push('    except Exception as e:');
  lines.push('        missing.append(a["name"] + ": " + str(e))');
  lines.push('');
  lines.push('print("=== Add-on Installer ===")');
  lines.push('print("Da cai/bat:")');
  lines.push('for n in installed:');
  lines.push('    print("  [OK] " + n)');
  lines.push('if missing:');
  lines.push('    print("Thieu/loi:")');
  lines.push('    for n in missing:');
  lines.push('        print("  [!!] " + n)');
  lines.push('    print("Kiem tra lai ZIP_DIR va file .zip chinh thuc da tai ve.")');
  lines.push('else:');
  lines.push('    print("Tat ca add-on da chon deu da cai/bat xong.")');
  const script = lines.join('\n') + '\n';
  return { script, bytes: new TextEncoder().encode(script).length, lines: lines.length, count: selected.length };
}
