'use strict';
/* ============================================================
 * 小力 · AI 能源助手停靠位（三个三维监控页共用）
 *
 * 三站：东明（储能，高特 MQTT）· 洙边（光储，日升云 + 阳光云）· 竣涌（光储，阳光云 + 高特 MQTT）
 * 只做三件事：
 *   1. 用页面已有的实时数据报一句人话（不建连接、不发指令；云端站只读接口）；
 *   2. 点小人 / 气泡 → 新标签页打开 ai.html?site=xxx（不夺走当前 MQTT 会话）；
 *   3. 有告警 / 数据停了 → 变琥珀色提醒，别让它变成装饰。
 *
 * 红线：不读演示数据、不在这里算收益（收益只由 ai.html 算）。
 * ============================================================ */
window.AiDock = (function () {

  var TICK = 15000;          // 储能站刷新（MQTT 30 秒一帧）
  var CLOUD_TICK = 60000;    // 云端站刷新（阳光云 5 分钟、日升云 1 分钟）
  var IDLE_HIDE = 12000;     // 展开后 12 秒自动收起

  var SITES = [
    { key: 'dongming', host: 'left', label: '东明', kind: 'storage', ai: 'ai.html?site=dongming' },
    { key: 'zhubian', host: 'slLeft', label: '洙边', kind: 'pv', ai: 'ai.html?site=zhubian' },
    {
      key: 'junyong', host: 'jyLeft', label: '峻涌', kind: 'pv', ai: 'ai.html?site=junyong',
      sns: ['R260616J0069', 'R250907J0037', 'R260812J0066']
    }
  ];

  var cloud = {};            // key -> { at, risen, solar, pv }
  var instances = [];

  function $(id) { return document.getElementById(id); }
  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }
  function thousands(n) {
    return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function iso(d) {
    var m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }
  function getJSON(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      return r.ok ? r.json() : null;
    }).catch(function () { return null; });
  }

  /* ---------- 读实时状态（全部只读） ---------- */
  /* 同一 key 可能分布在多台 PCS 上（pcs|0 / pcs|1），要自己求和；
     GaoteService.val 只返回第一台，会少算一半。 */
  function sumKey(st, key) {
    if (!st) return null;
    var sum = 0, hit = false;
    Object.keys(st).forEach(function (bk) {
      var b = st[bk];
      if (!b) return;
      Object.keys(b).forEach(function (sl) {
        var it = b[sl];
        if (!it || it.key !== key) return;
        var v = num(it.v);
        if (v === null) return;
        sum += v; hit = true;
      });
    });
    return hit ? sum : null;
  }

  /* 同类点位多台设备时取平均（SOC 不能相加） */
  function avgKey(st, key) {
    if (!st) return null;
    var sum = 0, n = 0;
    Object.keys(st).forEach(function (bk) {
      var b = st[bk];
      if (!b) return;
      Object.keys(b).forEach(function (sl) {
        var it = b[sl];
        if (!it || it.key !== key) return;
        var v = num(it.v);
        if (v === null) return;
        sum += v; n++;
      });
    });
    return n ? sum / n : null;
  }

  /* 一台 CCU 的点位表 → SOC / 功率 / 当日充放 */
  function readCc(st) {
    if (!st) return null;
    var soc = avgKey(st, 'SumsSOC');
    if (soc === null) soc = avgKey(st, 'arrSOC');
    var pwr = sumKey(st, 'PCSSumsActivePower');
    if (pwr === null) pwr = sumKey(st, 'ac_pow_p');
    var chg = sumKey(st, 'comchgday_cap');
    var dis = sumKey(st, 'comdisday_cap');
    if (chg === null) chg = sumKey(st, 'cludaychg_cap');
    if (dis === null) dis = sumKey(st, 'cludaydis_cap');
    if (!(chg > 0) && !(dis > 0) && soc === null) return null;
    return { soc: soc, pwr: pwr, chg: chg || 0, dis: dis || 0, at: Date.now() };
  }

  function liveDongming() {
    var G = window.GaoteService;
    if (!G) return null;
    return readCc(G.state || null);
  }

  /* 峻涌：三台 CCU 各自求和后再相加 */
  function liveJunyong(sns) {
    var G = window.GaoteService;
    if (!G || typeof G.stateOf !== 'function') return null;
    var chg = 0, dis = 0, socSum = 0, socN = 0, pwrSum = 0, hit = false;
    (sns || []).forEach(function (sn) {
      var d = readCc(G.stateOf(sn));
      if (!d) return;
      hit = true;
      chg += d.chg; dis += d.dis;
      if (d.soc !== null) { socSum += d.soc; socN++; }
      if (d.pwr !== null) pwrSum += d.pwr;
    });
    if (!hit) return null;
    return { soc: socN ? socSum / socN : null, pwr: pwrSum, chg: chg, dis: dis, at: Date.now() };
  }

  /* 洙边：日升云（储能）+ 阳光云（光伏）；竣涌：阳光云（光伏） */
  function pullCloud(site, force) {
    var c = cloud[site.key];
    if (!force && c && Date.now() - c.at < CLOUD_TICK - 2000) return Promise.resolve(c);
    if (site.key === 'zhubian') {
      return Promise.all([getJSON('/risen/summary'), getJSON('/solar/summary')]).then(function (r) {
        c = cloud[site.key] = { at: Date.now(), risen: r[0] && r[0].data, solar: r[1] && r[1].data };
        return c;
      });
    }
    if (site.key === 'junyong') {
      return getJSON('/junyong/pv/summary').then(function (r) {
        c = cloud[site.key] = { at: Date.now(), pv: r && r.data };
        return c;
      });
    }
    return Promise.resolve(null);
  }

  /* 当日充放电量：不要再拿设备自报的"当日累计"直接显示——三台 CCU 跨零点清零的时刻
     各不相同（037 到 05:11 才归零、066 一整天没归零），原始值里混着昨天的残留，
     竣涌就会播成"充 1,091 · 放 1,099"这种放电比充电还多的假数。
     统一走服务端 /daily（那边按分段计数器结算好了），三处显示口径一致。 */
  var dailyCache = {};
  function pullDaily(site, force) {
    var c = dailyCache[site.key];
    if (!force && c && Date.now() - c.at < CLOUD_TICK - 2000) return Promise.resolve(c);
    return getJSON('/daily?days=1&site=' + site.key).then(function (j) {
      var row = j && j.list && j.list[j.list.length - 1];
      c = dailyCache[site.key] = {
        at: Date.now(),
        chg: row ? num(row.chg) : null,
        dis: row ? num(row.dis) : null
      };
      return c;
    }).catch(function () { return c || null; });
  }

  /* ---------- 组装一句话 ---------- */
  function buildText(site, d) {
    if (site.key === 'dongming') {
      if (!d || (d.chg === null && d.dis === null && (d.soc === null || d.soc === undefined))) {
        return { state: 'off', text: '还在等设备数据…' };
      }
      return {
        state: 'ok',
        text: '今日充 <em>' + thousands(d.chg || 0) + '</em> · 放 <em>' + thousands(d.dis || 0) + '</em> kWh' +
          ((d.soc !== null && d.soc !== undefined) ? '，SOC <em>' + Math.round(d.soc) + '%</em>' : '')
      };
    }
    if (site.key === 'zhubian') {
      var r = d && d.risen, s = d && d.solar;
      var pv = s && num(s.daily_yield) !== null ? num(s.daily_yield) / 1000 : (r && r.today ? num(r.today.pv_kwh) : null);
      var chg = r && r.today ? num(r.today.charge_kwh) : null;
      var dis = r && r.today ? num(r.today.discharge_kwh) : null;
      if (pv === null && dis === null) return { state: 'off', text: '云端数据还没回来…' };
      return {
        state: 'ok',
        text: '今日光伏 <em>' + thousands(pv || 0) + '</em> kWh，储能充 <em>' + thousands(chg || 0) +
          '</em> · 放 <em>' + thousands(dis || 0) + '</em> kWh'
      };
    }
    /* 峻涌：光伏走阳光云，储能充放走服务端台账（口径与 ai.html 一致） */
    var pvJ = d && d.pv && num(d.pv.daily_yield) !== null ? num(d.pv.daily_yield) / 1000 : null;
    var hasCnt = d && (d.chg !== null || d.dis !== null);
    if (pvJ === null && !hasCnt) return { state: 'off', text: '还没读到光伏 / 储能数据…' };
    var parts = [];
    if (pvJ !== null) parts.push('今日光伏 <em>' + thousands(pvJ) + '</em> kWh');
    if (hasCnt) {
      parts.push('储能充 <em>' + thousands(d.chg || 0) + '</em> · 放 <em>' + thousands(d.dis || 0) + '</em> kWh');
    }
    return { state: 'ok', text: parts.join('，') };
  }

  /* ---------- 可见性：三个站的监控页各有一套覆盖层 ---------- */
  /* fixed 容器的 offsetParent 恒为 null，不能拿它判可见；用 getClientRects 才准 */
  function shown(el) {
    var e = (typeof el === 'string') ? $(el) : el;
    if (!e) return false;
    var cs = getComputedStyle(e);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    return e.getClientRects().length > 0;
  }
  function hidden(id) {
    var e = $(id);
    return !e || e.classList.contains('hidden') || getComputedStyle(e).display === 'none';
  }
  /* 启动遮罩 / 屏保 / 站点目录盖在上面时不报，别让气泡浮在待机页上 */
  function covered() {
    return shown('bootLoading') || shown('screenSaver') || !hidden('portal');
  }
  function visible(site) {
    if (covered()) return false;
    if (site.key === 'dongming') {
      /* 高特/总览/详情这些整页覆盖层都在三维上面，全隐藏了才算在看监控页 */
      return shown('main') && shown('left') &&
        hidden('gaoteView') && hidden('overviewView') && hidden('tabView') && hidden('detailView') &&
        !document.body.classList.contains('solar-mode') && !document.body.classList.contains('jy-mode');
    }
    if (site.key === 'zhubian') {
      return shown('solarView') && shown('slLeft') && document.body.classList.contains('solar-mode');
    }
    return shown('jyView') && shown('jyLeft') && document.body.classList.contains('jy-mode');
  }

  /* ---------- 台账：按天记原始充放电量，ai.html 会并进自己的台账 ---------- */
  function rawKey(site) { return site.key === 'dongming' ? 'lichu.ai.raw.v1' : 'lichu.ai.raw.v1.' + site.key; }
  function recordDay(site, chg, dis) {
    if (!(chg > 0) && !(dis > 0)) return;
    var k = iso(new Date());
    var all;
    try { all = JSON.parse(localStorage.getItem(rawKey(site)) || '{}'); } catch (e) { all = {}; }
    var cur = all[k] || { chg: 0, dis: 0 };
    var nc = Math.max(Number(cur.chg) || 0, chg || 0);
    var nd = Math.max(Number(cur.dis) || 0, dis || 0);
    if (nc === cur.chg && nd === cur.dis) return;
    all[k] = { chg: +nc.toFixed(1), dis: +nd.toFixed(1), at: Date.now() };
    /* 只留 30 天 */
    var keys = Object.keys(all).sort();
    while (keys.length > 30) { delete all[keys.shift()]; }
    try { localStorage.setItem(rawKey(site), JSON.stringify(all)); } catch (e) {}
  }

  /* ---------- 单实例 ---------- */
  function scheduleHide(inst) {
    if (inst.hideTimer) clearTimeout(inst.hideTimer);
    inst.hideTimer = setTimeout(function () {
      if (inst.hover) return;
      inst.el.classList.remove('show');
    }, IDLE_HIDE);
  }

  function wire(site, el) {
    var inst = {
      site: site, el: el,
      bot: el.querySelector('.dock-bot'),
      bubble: el.querySelector('.dock-bubble'),
      text: el.querySelector('.dock-text'),
      time: el.querySelector('.dock-time'),
      soc: el.querySelector('.dock-soc'),
      close: el.querySelector('.dock-x'),
      collapsed: false, hover: false, hideTimer: null
    };

    el.setAttribute('data-site', site.key);

    function openAI(e) {
      if (e) e.preventDefault();
      window.open(site.ai, '_blank', 'noopener');
    }
    if (inst.bot) inst.bot.addEventListener('click', openAI);
    if (inst.bubble) inst.bubble.addEventListener('click', openAI);

    if (inst.close) {
      inst.close.addEventListener('click', function (e) {
        e.stopPropagation();
        inst.collapsed = true;
        el.classList.remove('show');
        el.setAttribute('data-state', 'off');
        try { localStorage.setItem('lichu.aidock.off.' + site.key, '1'); } catch (_) {}
      });
    }
    el.addEventListener('mouseenter', function () { inst.hover = true; });
    el.addEventListener('mouseleave', function () { inst.hover = false; scheduleHide(inst); });

    try { if (localStorage.getItem('lichu.aidock.off.' + site.key) === '1') inst.collapsed = true; } catch (_) {}

    inst.show = function () {
      if (inst.collapsed) return;
      el.classList.add('show');
      scheduleHide(inst);
    };
    return inst;
  }

  function paint(inst, res) {
    var el = inst.el;
    if (inst.collapsed) { el.setAttribute('data-state', 'off'); return; }
    if (!visible(inst.site)) { el.classList.remove('show'); el.setAttribute('data-state', 'off'); return; }
    el.setAttribute('data-state', res.state === 'off' ? 'off' : 'ok');
    if (inst.text) inst.text.innerHTML = res.text;
    if (inst.time) inst.time.textContent = new Date().toTimeString().slice(0, 5);
    if (res.state === 'ok') inst.show();
  }

  function setSoc(inst, soc) {
    if (!inst.soc || !isFinite(soc)) return;
    var s = Math.max(0, Math.min(100, soc));
    var h = 30 * s / 100;
    inst.soc.setAttribute('height', h.toFixed(1));
    inst.soc.setAttribute('y', (116 - h).toFixed(1));
  }

  function tick() {
    instances.forEach(function (inst) {
      var site = inst.site;
      if (inst.collapsed) return;
      if (!visible(site)) {
        inst.el.classList.remove('show');
        inst.el.setAttribute('data-state', 'off');
        return;
      }
      if (site.key === 'dongming') {
        var d = liveDongming();
        pullDaily(site).then(function (day) {
          if (d) setSoc(inst, d.soc);
          if (day) recordDay(site, day.chg, day.dis);
          var text = {
            chg: day ? day.chg : null,
            dis: day ? day.dis : null,
            soc: d ? d.soc : null
          };
          paint(inst, buildText(site, text));
        });
        return;
      }
      if (site.key === 'junyong') {
        Promise.all([pullCloud(site), pullDaily(site)]).then(function (r) {
          var c = r[0], day = r[1], live = liveJunyong(site.sns);
          if (live) setSoc(inst, live.soc);
          if (day) recordDay(site, day.chg, day.dis);
          paint(inst, buildText(site, {
            pv: c && c.pv,
            chg: day ? day.chg : null,
            dis: day ? day.dis : null
          }));
        });
        return;
      }
      pullCloud(site).then(function (c) {
        if (c && c.risen && c.risen.today) recordDay(site, num(c.risen.today.charge_kwh), num(c.risen.today.discharge_kwh));
        if (c && c.risen && c.risen.battery) setSoc(inst, num(c.risen.battery.soc));
        paint(inst, buildText(site, c));
      });
    });
  }

  /* ---------- 克隆模板到另外两个监控页 ---------- */
  /* 不能直接把 id 删掉：小人的外壳 / 面罩 / 电池 / 闪电全靠 fill="url(#aiDockShell)" 这种
     id 引用，删了 id 引用就断，clone 出来的小人只剩描边（眼睛仍亮），看着像"换了个人"。
     正确做法：给 id 加站点后缀，再把 url(#...) 同步改过去。 */
  function cloneDock(tpl, sfx) {
    var el = tpl.cloneNode(true);
    var map = {};
    [el].concat([].slice.call(el.querySelectorAll('[id]'))).forEach(function (n) {
      if (!n.id) return;
      map[n.id] = n.id + '-' + sfx;
      n.id = map[n.id];
    });
    var re = /url\(['"]?#([\w:.\-]+)['"]?\)/g;
    var attrs = ['fill', 'stroke', 'clip-path', 'mask', 'filter', 'style'];
    [el].concat([].slice.call(el.querySelectorAll('*'))).forEach(function (n) {
      if (!n.getAttribute) return;
      attrs.forEach(function (a) {
        var v = n.getAttribute(a);
        if (!v || v.indexOf('#') < 0) return;
        var nv = v.replace(re, function (m, id) { return map[id] ? 'url(#' + map[id] + ')' : m; });
        if (nv !== v) n.setAttribute(a, nv);
      });
    });
    el.classList.remove('show', 'hide-for-tab');
    el.setAttribute('data-state', 'off');
    return el;
  }

  function init() {
    var tpl = $('aiDock');
    if (!tpl) return;
    SITES.forEach(function (site) {
      var host = $(site.host);
      if (!host) return;
      var el = (site.key === 'dongming') ? tpl : cloneDock(tpl, site.key);
      if (site.key !== 'dongming') host.appendChild(el);
      instances.push(wire(site, el));
    });
    tick();
    setInterval(tick, TICK);
    /* 切标签页立刻重算一次，别等 15 秒 */
    ['mainTabs', 'solarTabs', 'jyTabs'].forEach(function (id) {
      var nav = $(id);
      if (nav) nav.addEventListener('click', function () { setTimeout(tick, 120); });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  return { refresh: tick };
})();
