// meshy-optimizer.js — credit optimizer + monthly budget (pure).
// Compares strategies for a list of characters + animations and picks the
// cheapest honest plan. Prices come from js/meshy-cloud.js CREDIT_PRICES.
// NOTE: the per-action price for Animation API presets (1 credit/action) is
// an ASSUMPTION for the calculator — Meshy only says "charged per action"
// without publishing the number. The UI says so.

import { CREDIT_PRICES, FREE_PLAN } from './meshy-cloud.js';

// item: { kind: 'rig'|'rigging_check'|'t2m'|'animation', count, mode?, actions? }
// count 0 means "none of this item" and costs 0 (NOT the || 1 fallback).
export function priceItem(item) {
  switch (item.kind) {
    case 'rig': return CREDIT_PRICES.riggingApi * (item.count ?? 1);
    case 'rigging_check': return CREDIT_PRICES.riggingCheck * (item.count ?? 1);
    case 't2m': return (item.mode === 'swift' ? CREDIT_PRICES.text2motionSwift : CREDIT_PRICES.text2motionPrime) * (item.count ?? 1);
    case 'animation': return CREDIT_PRICES.animationPerAction * (item.actions || 0);
    default: return 0;
  }
}

export function totalCredits(items) {
  return items.reduce((s, it) => s + priceItem(it), 0);
}

// Build the 3 candidate plans for a workload and pick the cheapest.
// workload: { characters: [{ id, rigType, actions: [ids], t2m: { mode } | null }] }
export function optimizePlan(workload, monthlyUsed = 0) {
  const chars = workload.characters || [];
  const rigCount = chars.length;
  const actionCount = chars.reduce((s, c) => s + (c.actions || []).length, 0);
  const t2mPrime = chars.filter((c) => c.t2m && c.t2m.mode === 'prime').length;
  const t2mSwift = chars.filter((c) => c.t2m && c.t2m.mode === 'swift').length;
  const checkCount = chars.length; // one Rigging Check per character is recommended

  const apiItems = [
    { kind: 'rig', count: rigCount },
    { kind: 'rigging_check', count: checkCount },
    { kind: 't2m', mode: 'prime', count: t2mPrime },
    { kind: 't2m', mode: 'swift', count: t2mSwift },
    { kind: 'animation', actions: actionCount },
  ];
  const apiTotal = totalCredits(apiItems);

  // Web-first: rig + presets on the web are free; only API-only work costs.
  // Text-to-Motion + Animation API merging are API-only, so they still cost.
  const webItems = [
    { kind: 't2m', mode: 'prime', count: t2mPrime },
    { kind: 't2m', mode: 'swift', count: t2mSwift },
    { kind: 'animation', actions: actionCount },
  ];
  const webTotal = totalCredits(webItems);

  // Swift-for-prototype: all T2M as Swift instead of Prime.
  const swiftItems = [
    { kind: 'rig', count: rigCount },
    { kind: 'rigging_check', count: checkCount },
    { kind: 't2m', mode: 'swift', count: t2mPrime + t2mSwift },
    { kind: 'animation', actions: actionCount },
  ];
  const swiftTotal = totalCredits(swiftItems);

  const plans = [
    { id: 'api_full', label: 'API đầy đủ (Prime)', total: apiTotal, note: 'Rig API + Check + Prime + Animation API — nhanh, tốn credit nhất.' },
    { id: 'web_first', label: 'Web trước, API sau', total: webTotal, note: 'Rig + preset thử miễn phí trên web; chỉ trả T2M + Animation API. Rẻ nhất khi preset đã đủ.' },
    { id: 'swift_proto', label: 'Swift để prototype', total: swiftTotal, note: 'Mọi Text-to-Motion dùng Swift (3 thay vì 10); Prime chỉ khi chốt sản phẩm cuối.' },
  ].sort((a, b) => a.total - b.total);
  const cheapest = plans[0];
  const remaining = FREE_PLAN.creditsPerMonth - monthlyUsed;
  return {
    plans, cheapest, rigCount, actionCount, t2mCount: t2mPrime + t2mSwift,
    monthlyUsed, monthlyRemaining: remaining,
    cheapestFitsFree: cheapest.total <= remaining,
    overFreeBy: Math.max(0, cheapest.total - remaining),
    savingsVsApiFull: apiTotal - cheapest.total,
  };
}

export function trackMonthlyUsage(used, extra = 0) {
  const limit = FREE_PLAN.creditsPerMonth;
  const total = used + extra;
  return {
    used: total, limit, remaining: Math.max(0, limit - total),
    pct: Math.min(100, Math.round(100 * total / limit)),
    over: total > limit, overBy: Math.max(0, total - limit),
    warn: total >= limit * 0.8 && total <= limit,
  };
}
