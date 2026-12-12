/* 收益口径 —— 全站唯一来源（AI 助手页 ai.html / 监控页「详细信息」gaote-detail.js 共用）
 *
 * 以前两个页面各算各的：AI 页读 config/ai-prices.json（0.660 平段推出来的尖 1.040 / 峰 0.926 /
 * 谷 0.394 / 深谷 0.318，放电按 55% 尖 + 45% 峰加权，再减度电成本 0.03），
 * 「详细信息」页用 localStorage 里的老默认值（1.20 / 0.95 / 0.65 / 0.35 / 0.25，尖峰各半平均，不减成本）。
 * 两边电价表都不一样，同一天能差 30%，所以统一到这里。
 *
 * 口径（一句话）：净收益 = 放电量 × 加权放电价 − 充电量 × 加权充电价 − 放电量 × 度电成本
 *                     （光储站再加 光伏发电量 × 机制电价）
 * 电价表在 config/ai-prices.json，改完部署即可，页面不用动代码。
 */
window.RevenueCore = (function () {
  'use strict';

  var DEF = {
    flat: 0.66,
    floatShare: 0.38,
    om: 0.03,                       /* 度电成本（运维 + 衰减），只按放电量计 */
    solar: 0.261,                   /* 光伏机制电价 */
    disSplit: { sharp: 0.55, peak: 0.45 },
    chgSplit: { deep: 0.55, valley: 0.45 },
    months: {}
  };
  var cfg = JSON.parse(JSON.stringify(DEF));
  var loaded = false, waiters = [];

  function num(x, d) { var v = Number(x); return isFinite(v) ? v : d; }

  /* 五档电价：配置里写死了某个月就用它，否则按 平段 + 浮动系数 推 */
  function prices(month) {
    var m = cfg.months && cfg.months[String(month)];
    if (m && isFinite(Number(m.sharp)) && isFinite(Number(m.peak))) {
      return {
        sharp: Number(m.sharp), peak: Number(m.peak),
        flat: num(m.flat, cfg.flat), valley: num(m.valley, 0), deep: num(m.deep, 0)
      };
    }
    var fixed = cfg.flat - cfg.floatShare, f = cfg.floatShare;
    return {
      sharp: fixed + f * 2.0,
      peak: fixed + f * 1.7,
      flat: fixed + f,
      valley: fixed + f * 0.3,
      deep: fixed + f * 0.1
    };
  }

  /* 两充两放的实际加权价：放电落在尖/峰，充电落在深谷/谷 */
  function weighted(month) {
    var p = prices(month);
    var ds = cfg.disSplit || DEF.disSplit, cs = cfg.chgSplit || DEF.chgSplit;
    var dSh = num(ds.sharp, .55), dPk = num(ds.peak, .45);
    var cDp = num(cs.deep, .55), cVa = num(cs.valley, .45);
    var dS = (dSh + dPk) || 1, cS = (cDp + cVa) || 1;
    return {
      chg: p.deep * (cDp / cS) + p.valley * (cVa / cS),
      dis: p.sharp * (dSh / dS) + p.peak * (dPk / dS),
      om: cfg.om,
      solar: cfg.solar,
      p: p
    };
  }

  function monthOf(date) {
    return (date instanceof Date) ? (date.getMonth() + 1) : (new Date().getMonth() + 1);
  }

  /* 一天的净收益（元）。e = { chg, dis, pv }，单位 kWh */
  function dayRev(e, date) {
    if (!e) return null;
    var w = weighted(monthOf(date));
    var chg = num(e.chg, 0), dis = num(e.dis, 0), pv = num(e.pv, 0);
    return dis * w.dis - chg * w.chg - dis * w.om + pv * w.solar;
  }

  /* 拆成两块：储能套利 / 光伏机制电价收入（图表提示用） */
  function parts(e, date) {
    if (!e) return null;
    var w = weighted(monthOf(date));
    var chg = num(e.chg, 0), dis = num(e.dis, 0);
    return {
      storage: dis * w.dis - chg * w.chg - dis * w.om,
      pv: num(e.pv, 0) * w.solar,
      income: dis * w.dis,
      expense: chg * w.chg + dis * w.om
    };
  }

  function apply(j) {
    if (!j || typeof j !== 'object') return;
    ['flat', 'floatShare', 'om', 'solar'].forEach(function (k) {
      if (isFinite(Number(j[k]))) cfg[k] = Number(j[k]);
    });
    if (j.disSplit) cfg.disSplit = j.disSplit;
    if (j.chgSplit) cfg.chgSplit = j.chgSplit;
    if (j.months && typeof j.months === 'object') cfg.months = j.months;
  }

  function flush() {
    loaded = true;
    var q = waiters.splice(0);
    q.forEach(function (f) { try { f(); } catch (_) {} });
  }

  function load() {
    return fetch('config/ai-prices.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { apply(j); flush(); return true; })
      .catch(function () { flush(); return false; });
  }

  /* 页面一加载就拉一次；拿不到就用内置默认值（与配置文件同值） */
  try { load(); } catch (_) { flush(); }

  return {
    prices: prices,
    weighted: weighted,
    dayRev: dayRev,
    parts: parts,
    cfg: cfg,
    ready: function () { return loaded; },
    onReady: function (f) { if (loaded) { try { f(); } catch (_) {} } else waiters.push(f); },
    reload: load
  };
})();
