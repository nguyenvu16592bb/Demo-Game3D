// meshy-codegen.js — API code generator (pure).
// Generates RUNNABLE code (curl / Python / JS) from the EXACT config the user
// chose on the page (rig template/fingers/height, animation action_ids,
// text-to-motion prompt/mode/duration). The page NEVER asks for or stores an
// API key: the generated code uses the placeholder MESHY_API_KEY and the
// warning comment is part of every output. Meshy API base URL per the public
// docs: https://api.meshy.ai (openapi v2 endpoints /v2/rigging/tasks,
// /v2/rigging/check/tasks, /v2/text-to-motion/tasks, /v2/animations/tasks).

export const MESHY_API_BASE = 'https://api.meshy.ai';
export const API_KEY_PLACEHOLDER = 'MESHY_API_KEY';

const KEY_WARNING = 'WARNING: replace MESHY_API_KEY with your real Meshy API key.\nThe Meshy Pipeline page never asks for or stores your key — keep it in\nyour own environment variables / secret manager, never paste it into a\nshared page or chat.';

function rigPayload(rig) {
  return {
    model_url: rig.modelUrl || '<YOUR_MODEL_GLB_URL>',
    animation_type: rig.animationType || 'biped',
    skeleton_template: rig.template || 'meshyrig',
    include_fingers: !!rig.includeFingers,
    ...(rig.heightMeters != null ? { height_meters: rig.heightMeters } : {}),
    ...(rig.textureImageUrl ? { texture_image_url: rig.textureImageUrl } : {}),
  };
}

export function generateRigCode(rig, lang) {
  const payload = JSON.stringify(rigPayload(rig), null, 2);
  if (lang === 'python') {
    return `# ${KEY_WARNING}\nimport os, requests\n\nAPI_KEY = os.environ.get('MESHY_API_KEY', '${API_KEY_PLACEHOLDER}')\nresp = requests.post(\n    '${MESHY_API_BASE}/v2/rigging/tasks',\n    headers={'Authorization': f'Bearer {API_KEY}', 'Content-Type': 'application/json'},\n    json=${payload.replace(/"([^"]+)":/g, "'$1':").replace(/"/g, "'")},\n)\nprint(resp.status_code)\nprint(resp.json())\n# rig_task_id = resp.json()['result']  # keep it: the Animation API needs it\n`;
  }
  if (lang === 'js') {
    return `// ${KEY_WARNING.replace(/\n/g, '\n// ')}\nconst API_KEY = process.env.MESHY_API_KEY || '${API_KEY_PLACEHOLDER}';\nconst resp = await fetch('${MESHY_API_BASE}/v2/rigging/tasks', {\n  method: 'POST',\n  headers: { Authorization: \`Bearer \${API_KEY}\`, 'Content-Type': 'application/json' },\n  body: JSON.stringify(${payload.replace(/\n/g, '\n  ')}),\n});\nconst data = await resp.json();\nconsole.log(resp.status, data);\n// const rigTaskId = data.result; // keep it: the Animation API needs it\n`;
  }
  // curl (default)
  return `# ${KEY_WARNING}\ncurl -X POST '${MESHY_API_BASE}/v2/rigging/tasks' \\\n  -H "Authorization: Bearer ${API_KEY_PLACEHOLDER}" \\\n  -H 'Content-Type: application/json' \\\n  -d '${payload}'\n# save the returned rig_task_id — the Animation API needs it\n`;
}

export function generateAnimationCode(animation, lang) {
  const payload = JSON.stringify({
    rig_task_id: animation.rigTaskId || '<RIG_TASK_ID>',
    action_ids: animation.actionIds,
    ...(animation.postProcess ? { post_process: animation.postProcess } : {}),
  }, null, 2);
  if (lang === 'python') {
    return `# ${KEY_WARNING}\nimport os, requests\n\nAPI_KEY = os.environ.get('MESHY_API_KEY', '${API_KEY_PLACEHOLDER}')\nresp = requests.post(\n    '${MESHY_API_BASE}/v2/animations/tasks',\n    headers={'Authorization': f'Bearer {API_KEY}', 'Content-Type': 'application/json'},\n    json=${payload.replace(/"([^"]+)":/g, "'$1':").replace(/"/g, "'")},\n)\nprint(resp.status_code)\nprint(resp.json())\n`;
  }
  if (lang === 'js') {
    return `// ${KEY_WARNING.replace(/\n/g, '\n// ')}\nconst API_KEY = process.env.MESHY_API_KEY || '${API_KEY_PLACEHOLDER}';\nconst resp = await fetch('${MESHY_API_BASE}/v2/animations/tasks', {\n  method: 'POST',\n  headers: { Authorization: \`Bearer \${API_KEY}\`, 'Content-Type': 'application/json' },\n  body: JSON.stringify(${payload.replace(/\n/g, '\n  ')}),\n});\nconsole.log(resp.status, await resp.json());\n`;
  }
  return `# ${KEY_WARNING}\ncurl -X POST '${MESHY_API_BASE}/v2/animations/tasks' \\\n  -H "Authorization: Bearer ${API_KEY_PLACEHOLDER}" \\\n  -H 'Content-Type: application/json' \\\n  -d '${payload}'\n`;
}

export function generateTextToMotionCode(t2m, lang) {
  const payload = JSON.stringify({
    prompt: t2m.prompt,
    mode: t2m.mode || 'prime',
    duration: t2m.duration,
    ...(t2m.rigTaskId ? { rig_task_id: t2m.rigTaskId } : {}),
  }, null, 2);
  if (lang === 'python') {
    return `# ${KEY_WARNING}\nimport os, requests\n\nAPI_KEY = os.environ.get('MESHY_API_KEY', '${API_KEY_PLACEHOLDER}')\nresp = requests.post(\n    '${MESHY_API_BASE}/v2/text-to-motion/tasks',\n    headers={'Authorization': f'Bearer {API_KEY}', 'Content-Type': 'application/json'},\n    json=${payload.replace(/"([^"]+)":/g, "'$1':").replace(/"/g, "'")},\n)\nprint(resp.status_code)\nprint(resp.json())\n# Text-to-Motion task is kept 3 days — apply the clip before it expires.\n`;
  }
  if (lang === 'js') {
    return `// ${KEY_WARNING.replace(/\n/g, '\n// ')}\nconst API_KEY = process.env.MESHY_API_KEY || '${API_KEY_PLACEHOLDER}';\nconst resp = await fetch('${MESHY_API_BASE}/v2/text-to-motion/tasks', {\n  method: 'POST',\n  headers: { Authorization: \`Bearer \${API_KEY}\`, 'Content-Type': 'application/json' },\n  body: JSON.stringify(${payload.replace(/\n/g, '\n  ')}),\n});\nconsole.log(resp.status, await resp.json());\n// Text-to-Motion task is kept 3 days — apply the clip before it expires.\n`;
  }
  return `# ${KEY_WARNING}\ncurl -X POST '${MESHY_API_BASE}/v2/text-to-motion/tasks' \\\n  -H "Authorization: Bearer ${API_KEY_PLACEHOLDER}" \\\n  -H 'Content-Type: application/json' \\\n  -d '${payload}'\n# Text-to-Motion task is kept 3 days — apply the clip before it expires.\n`;
}

// One call for the whole page config: { rig, animation, t2m } -> { curl, python, js }
export function generateApiCode(config, lang = 'curl') {
  const parts = [];
  if (config.rig) parts.push(generateRigCode(config.rig, lang));
  if (config.animation && config.animation.actionIds && config.animation.actionIds.length) parts.push(generateAnimationCode(config.animation, lang));
  if (config.t2m && config.t2m.prompt) parts.push(generateTextToMotionCode(config.t2m, lang));
  if (!parts.length) return { code: '# (chưa chọn cấu hình nào — rig, animation hoặc text-to-motion)\n', lang, empty: true };
  return { code: parts.join('\n'), lang, empty: false };
}
