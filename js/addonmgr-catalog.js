// addonmgr-catalog.js — Danh mục add-on cho "Trình quản lý Add-ons".
// CHỈ những add-on đã có trên trang + đã kiểm chứng. Link CHÍNH THỨC duy nhất.
// Giá kiểm tra ngày 2026-11-30 (xem PUPPET_INFO / ARP_PRICES).
// TRUNG THỰC: trang KHÔNG tự cài được gì vào Blender thật — việc cài diễn
// ra bằng script .py sinh ra (chạy trong Blender) hoặc cài tay.

export const ADDON_CATALOG = [
  {
    id: 'arp', name: 'Auto-Rig Pro', author: 'Lucky3D (Artell)', version: '3.76',
    price: 'paid', priceLabel: '$25 Lite / $50 Full (một lần)', license: 'Thương mại',
    blender: '2.93 – 5.2', categories: ['rigging'],
    description: 'Add-on rig trả phí "tiêu chuẩn vàng": Smart Rigging, Modular, IK/FK ngón, Remap, Export Unity/Unreal/Godot.',
    url: 'https://superhivemarket.com/products/auto-rig-pro',
    module: 'auto_rig_pro', zipHint: 'auto-rig-pro.zip',
    panels: ['arp'], builtin: false, beta: false,
  },
  {
    id: 'rigify', name: 'Rigify', author: 'Blender Foundation', version: 'Tích hợp sẵn Blender',
    price: 'builtin', priceLabel: 'Tích hợp sẵn — miễn phí', license: 'GPL (Blender)',
    blender: '4.x (tích hợp sẵn)', categories: ['rigging'],
    description: 'Metarig người/thú → Generate → control rig IK/FK + widget. KHÔNG tự skin — tự Parent With Automatic Weights sau Generate.',
    url: 'https://docs.blender.org/manual/en/4.0/addons/rigging/rigify/introduction.html',
    module: 'rigify', zipHint: null,
    panels: ['rigify'], builtin: true, beta: false,
  },
  {
    id: 'cloudrig', name: 'CloudRig', author: 'Blender Studio', version: 'Mới nhất (Blender Studio pipeline)',
    price: 'free', priceLabel: 'Miễn phí (GPL)', license: 'GPL',
    blender: '4.1+', categories: ['rigging'],
    description: 'Framework rig production của Blender Studio: metarig đơn giản + component → control rig chuẩn phim. Cài từ Preferences → Extensions.',
    url: 'https://github.com/bpype/blender-studio-pipeline/blob/HEAD/docs/addons/cloudrig/introduction.md',
    module: 'cloudrig', zipHint: 'cloudrig.zip',
    panels: ['cloudrig'], builtin: false, beta: false,
  },
  {
    id: 'puppet', name: 'Puppet Studio (Beta)', author: 'Marcin Cieśla (Mortus)', version: 'Beta',
    price: 'free', priceLabel: 'Beta: miễn phí trên Discord / $21 Superhive (giảm từ $30)', license: 'GPL (theo Superhive)',
    blender: '4.2 – 5.2', categories: ['rigging', 'animation'],
    description: 'Rig + animation dễ nhất: thao tác ở cấp độ chi, Silhouette Cues, Auto Skin 1 click, animation procedural đi/chạy/idle/nhảy/múa, Motion Paths realtime.',
    url: 'https://superhivemarket.com/products/puppet-studio',
    module: 'puppet_studio', zipHint: 'puppet-studio.zip',
    panels: ['puppet'], builtin: false, beta: true,
  },
  {
    id: 'realmotion', name: 'RealMotion Pro', author: 'Alhassan Suabiru', version: 'v2.0.2',
    price: 'paid', priceLabel: '$22.75 (sale 35%; gốc $35) — kiểm tra Superhive 2026-11-30', license: 'Thương mại',
    blender: '3.6 – 5.0x (v1.57.8.1 cho 3.6–4.5; v1.60.1 cho 5.0x)', categories: ['animation', 'retarget'],
    description: 'Thư viện animation 450+ preset + 1.700+ mocap, retarget ARP/Rigify/Mixamo/Daz/Cascadeur, Foot Lock, IK/FK snap & bake, Strip Timer, Dummy Character. Giá + đánh giá: 5 sao từ 20 đánh giá; 800+ lượt mua CHƯA kiểm chứng. Trang này mô phỏng bằng 81 clip procedural của clone.',
    url: 'https://superhivemarket.com/products/realmotion-pro-blender-addon-for-animation-',
    module: 'realmotion_pro', zipHint: 'realmotion-pro.zip',
    panels: ['realmotion'], builtin: false, beta: false,
  },
  {
    id: 'accurig2rigify', name: 'AccuRIG-to-Rigify (CC Blender Tools)', author: 'Reallusion', version: 'Mới nhất',
    price: 'free', priceLabel: 'Miễn phí', license: 'Miễn phí (Reallusion)',
    blender: '3.x – 4.x', categories: ['retarget'],
    description: 'Add-on chính thức của Reallusion: chuyển rig AccuRIG (FBX) thành control rig Rigify trong Blender — bước 2 của quy trình miễn phí.',
    url: 'https://www.reallusion.com/auto-setup/blender/download.html',
    module: 'cc_blender_tools', zipHint: 'cc-blender-tools.zip',
    panels: ['pipe-2'], builtin: false, beta: false,
  },
  {
    id: 'mixaify', name: 'Mixaify-Retarget', author: 'netherby', version: 'Mới nhất (GitHub)',
    price: 'free', priceLabel: 'Miễn phí (script GitHub)', license: 'Miễn phí (mã nguồn mở)',
    blender: '5+', categories: ['retarget'],
    description: 'Script/add-on retarget animation Mixamo lên rig Blender (bản script miễn phí trên GitHub; có bản add-on trả phí trên Gumroad).',
    url: 'https://github.com/netherby/mixaify-retarget',
    module: 'mixaify_retarget', zipHint: 'mixaify-retarget.zip',
    panels: ['pipe-4'], builtin: false, beta: false,
  },
];

export const ADDON_CATEGORIES = [
  { id: 'all', label: 'Tất cả' },
  { id: 'rigging', label: 'Rigging' },
  { id: 'animation', label: 'Animation' },
  { id: 'retarget', label: 'Retarget' },
  { id: 'export', label: 'Export' },
];

export const ADDON_PRICE_FILTERS = [
  { id: 'all', label: 'Mọi giá' },
  { id: 'free', label: 'Miễn phí' },
  { id: 'paid', label: 'Trả phí' },
  { id: 'builtin', label: 'Tích hợp sẵn' },
];

export function defaultAddonState() {
  const s = {};
  for (const a of ADDON_CATALOG) s[a.id] = { enabled: true, installed: a.builtin };
  return s;
}

// Tìm kiếm + lọc. q khớp tên/tác giả/mô tả (không phân biệt hoa thường, không dấu vẫn khớp tên).
export function filterAddons(catalog, { q = '', category = 'all', price = 'all' } = {}) {
  const needle = q.trim().toLowerCase();
  return catalog.filter((a) => {
    if (category !== 'all' && !a.categories.includes(category)) return false;
    if (price !== 'all' && a.price !== price) return false;
    if (needle) {
      const hay = `${a.name} ${a.author} ${a.description} ${a.license}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

// Đếm panel bị khóa/mở theo trạng thái bật/tắt.
export function countLockedPanels(state) {
  let lockedPanels = 0, lockedButtons = 0, openPanels = 0;
  for (const a of ADDON_CATALOG) {
    const on = state[a.id]?.enabled !== false;
    if (on) openPanels += a.panels.length;
    else { lockedPanels += a.panels.length; lockedButtons += a.panels.length; }
  }
  return { lockedPanels, lockedButtons, openPanels, totalPanels: ADDON_CATALOG.reduce((n, a) => n + a.panels.length, 0) };
}

export function addonById(id) {
  return ADDON_CATALOG.find((a) => a.id === id) || null;
}

// Manifest JSON: chỉ trạng thái + danh sách đã chọn (không chứa file).
export function buildManifest(state, customAddons = []) {
  return {
    tool: 'blender-addons-addon-manager', version: 1, exportedAt: new Date().toISOString(),
    addons: ADDON_CATALOG.map((a) => ({ id: a.id, name: a.name, enabled: state[a.id]?.enabled !== false, installed: state[a.id]?.installed === true, url: a.url })),
    custom: customAddons.map((c) => ({ name: c.name, version: c.version, author: c.author, blender: c.blender, enabled: c.enabled !== false })),
  };
}

export function parseManifest(jsonText) {
  let data;
  try { data = JSON.parse(jsonText); } catch { return { ok: false, reason: 'JSON không hợp lệ' }; }
  if (!data || data.tool !== 'blender-addons-addon-manager' || !Array.isArray(data.addons)) {
    return { ok: false, reason: 'Manifest không phải của Trình quản lý Add-ons (thiếu tool/addons)' };
  }
  const state = defaultAddonState();
  for (const a of data.addons) {
    if (addonById(a.id)) state[a.id] = { enabled: a.enabled !== false, installed: a.installed === true };
  }
  return { ok: true, state, custom: Array.isArray(data.custom) ? data.custom : [] };
}
