#!/usr/bin/env node
/* ============================================================
 * 历史数据服务：把设备上报的 SOC / 储能功率 采样落盘，保留 N 天（默认 3 天），
 * 并对外提供查询接口（页面「充放电曲线 · 历史」用）
 *
 *   · 订阅 broker（只读账号即可），按 EMS 汇总帧采样：SOC、储能功率、各堆 SOC
 *   · 落盘：<dir>/YYYY-MM-DD.jsonl，每行一条 { t, sn, soc, p, clu, st }
 *   · 保留：超过 N 天的文件自动删除（启动时 + 每小时）
 *   · 接口：GET /healthz
 *           GET /history?range=today|yesterday|days3|all&step=300
 *           → { range, step, from, to, points:[{t, soc, p}] }（step 秒内取平均降采样）
 *
 * 用法：
 *   node history-service.js --url mqtt://127.0.0.1:1883 --user lichu_log --pass xxx
 *   node history-service.js --listen 8095 --dir /var/lib/lichu-history --days 3
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const mqtt = require('mqtt');

/* ---------------- 参数 ---------------- */
const argv = process.argv.slice(2);
function arg(name, def) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : def;
}
/* 多站映射（2026-12-12 起）：
     HIST_SITES="dongming=R250907J0038;junyong=R260616J0069,R250907J0037,R260812J0066"
   一个站可以挂多台 CCU（峻涌 5 柜 / 3 台 CCU），/daily?site=junyong 会把各柜当日累计相加。
   没配 HIST_SITES 时退回老的单站模式（HIST_DSN = 旭日东明）。 */
function parseSites(s) {
  const out = {};
  String(s || '').split(';').forEach(function (seg) {
    const m = /^\s*([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(seg);
    if (!m) return;
    const sns = m[2].split(/[,+\s]+/).filter(Boolean);
    if (sns.length) out[m[1]] = sns;
  });
  return out;
}

const OPT = {
  url: arg('url', process.env.HIST_MQTT_URL || 'mqtt://127.0.0.1:1883'),
  user: arg('user', process.env.HIST_MQTT_USER || ''),
  pass: arg('pass', process.env.HIST_MQTT_PASS || ''),
  dir: arg('dir', process.env.HIST_DIR || path.join(__dirname, '..', 'logs', 'history')),
  days: parseInt(arg('days', process.env.HIST_DAYS || '3'), 10),
  listen: parseInt(arg('listen', process.env.HIST_PORT || '8095'), 10),
  step: parseInt(arg('step', '300'), 10),        // 默认降采样粒度（秒）
  sampleGap: parseInt(arg('gap', '20'), 10),     // 同一设备两次采样最小间隔（秒）
  filter: arg('filter', '#'),
  dsn: arg('dsn', process.env.HIST_DSN || ''),
  sites: parseSites(arg('sites', process.env.HIST_SITES || ''))
};

/* 站点 → CCU 列表；没配多站就用 HIST_DSN 兜底成单站 */
if (!Object.keys(OPT.sites).length && OPT.dsn) OPT.sites = { dongming: [OPT.dsn] };
const DEF_SITE = Object.keys(OPT.sites)[0] || '';
const ALLOW = new Set();
Object.keys(OPT.sites).forEach(function (k) { OPT.sites[k].forEach(function (sn) { ALLOW.add(sn); }); });
function allowOf(site) { return new Set(OPT.sites[site] || []); }

fs.mkdirSync(OPT.dir, { recursive: true });

function log(line) { console.log(new Date().toTimeString().slice(0, 8) + '  ' + line); }

/* ---------------- 采样 ---------------- */
const devices = {};   // sn -> { soc, p, clu:[], ts, lastSaved }
const pcsDay = {};    // sn -> 逆变器实例 -> { c: 日充电, d: 日放电 }
const cluDay = {};    // sn -> 簇实例  -> { c: 日充电, d: 日放电 }
let saved = 0;

/* 日电量：优先 PCS 交流侧（与平台、厂家口径一致），没有再用簇侧 */
function dayTotals(sn) {
  const sum = function (m) {
    if (!m) return null;
    let c = 0, d = 0, has = false;
    Object.keys(m).forEach(function (k) {
      if (isFinite(m[k].c)) { c += m[k].c; has = true; }
      if (isFinite(m[k].d)) { d += m[k].d; has = true; }
    });
    return has ? { c: c, d: d } : null;
  };
  return sum(pcsDay[sn]) || sum(cluDay[sn]) || null;
}

function dayFile(ms) {
  const d = new Date(ms);
  const p = function (n) { return String(n).padStart(2, '0'); };
  return path.join(OPT.dir, d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '.jsonl');
}

/* 保留 N 天：删掉更早的日文件 */
function prune() {
  const keep = OPT.days;
  const now = new Date();
  const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (keep - 1)).getTime();
  let removed = 0;
  fs.readdirSync(OPT.dir).forEach(function (f) {
    const m = /^(\d{4})-(\d{2})-(\d{2})\.jsonl$/.exec(f);
    if (!m) return;
    const t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
    if (t < cutoff) { fs.unlinkSync(path.join(OPT.dir, f)); removed++; }
  });
  if (removed) log('清理过期文件 ' + removed + ' 个（保留 ' + keep + ' 天）');
}

function save(sn) {
  const d = devices[sn];
  if (!d) return;
  const now = Date.now();
  if (d.lastSaved && now - d.lastSaved < OPT.sampleGap * 1000) return;   // 采样间隔
  d.lastSaved = now;
  const dt = dayTotals(sn);
  const rec = { t: now, sn: sn, soc: d.soc, p: d.p, clu: d.clu.slice(0, 8) };
  if (dt) { rec.chg = +dt.c.toFixed(2); rec.dis = +dt.d.toFixed(2); }     // 当日累计充/放电量(kWh)
  try {
    fs.appendFileSync(dayFile(now), JSON.stringify(rec) + '\n');
    saved++;
  } catch (e) { log('写盘失败：' + e.message); }
}

/* ---------------- MQTT ---------------- */
const client = mqtt.connect(OPT.url, {
  username: OPT.user || undefined, password: OPT.pass || undefined,
  clientId: 'lichu-history-' + Math.random().toString(16).slice(2, 8),
  keepalive: 30, reconnectPeriod: 5000, connectTimeout: 15000
});
client.on('connect', function () {
  log('已连接 broker：' + OPT.url + '，订阅 ' + OPT.filter);
  client.subscribe(OPT.filter, { qos: 1 }, function (err) {
    if (err) log('订阅失败：' + err.message);
  });
});
client.on('reconnect', function () { log('重连中…'); });
client.on('error', function (e) { log('连接错误：' + e.message); });

/* 解析：/{PSN}/{SN}/{rtg|history}/{data|status}/{维度}/…  —— 只关心数据帧里的几个汇总点 */
function onMessage(topic, buf) {
  const seg = topic.replace(/^\//, '').split('/');
  if (seg.length < 5) return;
  if (seg[2] !== 'rtg' && seg[2] !== 'history') return;
  if (seg[3] !== 'data') return;
  const sn = seg[1];
  if (!sn) return;
  /* 指定了站点映射时只收映射里的设备：别的站 CCU 的帧直接丢弃，杜绝跨站混数 */
  if (ALLOW.size && !ALLOW.has(sn)) return;
  let p = null;
  try { p = JSON.parse(buf.toString()); } catch (_) { return; }
  if (!p || typeof p !== 'object') return;

  let dim = seg[4];
  if (dim === 'meter' && seg[5]) dim = 'meter-' + seg[5] + '-' + seg[6];

  const d = devices[sn] || (devices[sn] = { soc: null, p: null, clu: [], ts: 0, lastSaved: 0 });
  const num = function (k) { const v = p[k]; const n = Number(v); return isFinite(n) ? n : null; };

  /* 断网补传帧（几小时前的数据）不入库：设备会周期性重发，混进来会让曲线在两个值之间跳。
     Ts 的位置各维度不同（emu=22、cluster=38…），这里直接取报文里最像 Unix 时间戳的那个值 */
  let tsGuess = 0;
  Object.keys(p).forEach(function (k) {
    const v = Number(p[k]);
    if (isFinite(v) && v > 1.7e9 && v < Date.now() / 1000 + 3600 && v > tsGuess) tsGuess = v;
  });
  if (tsGuess && Math.floor(Date.now() / 1000) - tsGuess > 900) return;

  if (dim === 'emu') {
    /* 汇总帧：SOC + 储能功率（按点位名或按索引两种写法都兼容） */
    const soc = (p.SumsSOC !== undefined) ? num('SumsSOC') : num('5');
    const pw = (p.PCSSumsActivePower !== undefined) ? num('PCSSumsActivePower') : num('1');
    if (soc !== null) d.soc = soc;
    if (pw !== null) d.p = pw;
    const ts = num('Ts') !== null ? num('Ts') : num('21');
    if (ts) d.ts = ts * 1000;
    if (d.soc !== null || d.p !== null) save(sn);
    return;
  }
  if (dim === 'cluster') {
    const soc = (p.cluSoc !== undefined) ? num('cluSoc') : num('3');
    const arr = (p.arrno !== undefined) ? Number(p.arrno) : Number(seg[5]);
    if (soc !== null && isFinite(arr)) d.clu[arr] = soc;
    const inst = seg.slice(5, -1).join('/') || '0';
    const m = (cluDay[sn] = cluDay[sn] || {});
    const rec = m[inst] = m[inst] || {};
    const c = num('34'), dd = num('35');          // 当日累计充/放电量
    if (c !== null) rec.c = c;
    if (dd !== null) rec.d = dd;
    return;
  }
  if (dim === 'pcs') {
    const inst = seg.slice(5, -1).join('/') || '0';
    const m = (pcsDay[sn] = pcsDay[sn] || {});
    const rec = m[inst] = m[inst] || {};
    const c = (p.comchgday_cap !== undefined) ? num('comchgday_cap') : num('110010119');
    const dd = (p.comdisday_cap !== undefined) ? num('comdisday_cap') : num('110010120');
    if (c !== null) rec.c = c;
    if (dd !== null) rec.d = dd;
    return;
  }
  if (dim === 'array') {
    const soc = (p.arrSOC !== undefined) ? num('arrSOC') : num('3');
    if (soc !== null && d.soc === null) d.soc = soc;    // 没有汇总帧时用堆 SOC 兜底
  }
}
client.on('message', onMessage);

/* ---------------- HTTP 接口 ---------------- */
function readPoints(fromMs, toMs, allow) {
  const out = [];
  const days = [];
  for (let t = new Date(fromMs).setHours(0, 0, 0, 0); t <= toMs; t += 86400000) {
    const f = dayFile(t);
    if (fs.existsSync(f)) days.push(f);
  }
  days.forEach(function (f) {
    let text = '';
    try { text = fs.readFileSync(f, 'utf8'); } catch (_) { return; }
    text.split('\n').forEach(function (line) {
      if (!line) return;
      let r = null;
      try { r = JSON.parse(line); } catch (_) { return; }
      if (!r || !r.t || r.t < fromMs || r.t > toMs) return;
      /* 读取层按站点过滤：修复上线前已落盘的"混合样本"（修复前旧文件里混着峻涌柜的帧）
         allow 为空集表示"这个站没有登记设备"，必须全部挡掉，不能退化成不过滤 */
      if (allow && !allow.has(r.sn)) return;
      if (r.soc === null && r.p === null) return;
      out.push(r);
    });
  });
  out.sort(function (a, b) { return a.t - b.t; });
  return out;
}

/* 按 step 秒取平均，减少点数（图表不用几万个点） */
function downsample(rows, stepSec) {
  const step = Math.max(1, stepSec) * 1000;
  const buckets = {};
  rows.forEach(function (r) {
    const k = Math.floor(r.t / step) * step;
    const b = buckets[k] || (buckets[k] = { t: k, socSum: 0, socN: 0, pSum: 0, pN: 0 });
    if (r.soc !== null && r.soc !== undefined) { b.socSum += Number(r.soc); b.socN++; }
    if (r.p !== null && r.p !== undefined) { b.pSum += Number(r.p); b.pN++; }
  });
  return Object.keys(buckets).map(function (k) {
    const b = buckets[k];
    return {
      t: Math.round(Number(k) / 1000),
      soc: b.socN ? +(b.socSum / b.socN).toFixed(2) : null,
      p: b.pN ? +(b.pSum / b.pN).toFixed(2) : null
    };
  }).sort(function (a, b) { return a.t - b.t; });
}

function rangeOf(name) {
  const now = Date.now();
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const today = d0.getTime();
  if (name === 'today') return [today, now];
  if (name === 'yesterday') return [today - 86400000, today - 1];
  if (name === 'days3' || name === 'history') return [today - 2 * 86400000, now];
  return [now - OPT.days * 86400000, now];
}

function fmtDay(ms) {
  const d = new Date(ms);
  const p = function (n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

/* 找这台设备"上一段数据的最后一条"，当作今天计数的起点。
   设备跨零点不清零时，这段残留必须先扣掉；今天 00:04 才上线的柜子首帧是 0，
   过一会儿 MQTT 又把昨天末尾的 250 补过来，只看当天首帧就会凭空多算 250 kWh。
   往最多 7 天找，是为了跨过设备整段掉线的日子。 */
const prevCache = {};
function lastBefore(sn, dayStart, allow, back) {
  for (let k = 1; k <= (back || 7); k++) {
    const t0 = dayStart - k * 86400000;
    const key = t0 + '|' + sn;
    let hit = prevCache[key];
    if (hit === undefined) {
      hit = null;
      const f = dayFile(t0);
      if (fs.existsSync(f)) {
        const lines = fs.readFileSync(f, 'utf8').split('\n');
        for (let i = lines.length - 1; i >= 0; i--) {
          if (!lines[i]) continue;
          let r = null;
          try { r = JSON.parse(lines[i]); } catch (_) { continue; }
          if (!r || r.sn !== sn) continue;
          if (allow && !allow.has(r.sn)) continue;
          if (isFinite(r.chg) || isFinite(r.dis)) { hit = r; break; }
        }
      }
      prevCache[key] = hit;
    }
    if (hit) return hit;
  }
  return null;
}

/* 按天汇总：日电量 = 设备"当日累计"计数器（扣掉跨零点残留）与功率积分两路互校。
   多柜站点按设备分开算再相加 —— 每台柜有自己的计数器，混在一起取 max 会串数。 */
function dailySummary(days, site) {
  const allow = allowOf(site || DEF_SITE);
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const today0 = d0.getTime();
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const from = today0 - i * 86400000;
    const to = from + 86400000 - 1;
    const rows = readPoints(from, to, allow);
    const per = {};      // sn -> 计数器基线 / 已结算 / 峰值
    const integ = {};    // sn -> { ichg, idis, prev }
    /* 设备的"当日累计充/放电量"跨零点不一定清零，实测三台柜各不相同：
         037 到 05:11 才归零，可它 02:00 就在充电——那 221 kWh 全在"回落前"那段；
         066 一整天没归零，昨天残留的 250 kWh 一直挂在放电上；
         东明 038 则在 00:10 就干净归零。
       以前取"最后一次回落之后的最大值"，把清零前真实发生的量整段扔掉，
       峻涌因此出现"放 1,099 > 充 1,091"这种物理上不可能的数（凌晨从 SOC 5% 起步）。
       现在把它当分段计数器：以昨日末值作基线，回落时结算「峰值 − 基线」并重置基线，
       最后再结算「末值 − 基线」。037 充电 = (522−301) + 42 = 263，与积分 263.0 对上。 */
    function stepCnt(v, st, baseK, accK, peakK) {
      if (!isFinite(v)) return;
      if (st[baseK] === null) { st[baseK] = v; st[peakK] = v; return; }
      if (v < st[peakK]) {
        /* 只有"真清零"才结算：回落后的值要明显低于峰值（≤20%）。
           否则是补传旧帧、多机掉线造成的抖动（066 今天就出现过 679→250 的假回落），
           当清零处理会把同一段电算两遍。 */
        if (st[peakK] > 0 && v <= st[peakK] * 0.2) {
          st[accK] += Math.max(0, st[peakK] - st[baseK]);
          st[baseK] = v; st[peakK] = v;
        }
        return;
      }
      if (v > st[peakK]) st[peakK] = v;
    }
    rows.forEach(function (r) {
      const sn = r.sn || '?';
      let s = per[sn];
      if (!s) {
        const seed = lastBefore(sn, from, allow, 7);
        s = per[sn] = {
          baseC: seed && isFinite(seed.chg) ? seed.chg : null,
          accC: 0, peakC: null,
          baseD: seed && isFinite(seed.dis) ? seed.dis : null,
          accD: 0, peakD: null
        };
        if (s.baseC !== null) s.peakC = s.baseC;
        if (s.baseD !== null) s.peakD = s.baseD;
      }
      stepCnt(r.chg, s, 'baseC', 'accC', 'peakC');
      stepCnt(r.dis, s, 'baseD', 'accD', 'peakD');
      const it = integ[sn] || (integ[sn] = { ichg: 0, idis: 0, prev: null });
      if (it.prev && isFinite(r.p)) {
        const dt = (r.t - it.prev.t) / 1000;
        if (dt > 0 && dt < 3600) {
          const e = Math.abs(r.p) * dt / 3600;
          if (r.p < 0) it.ichg += e; else it.idis += e;
        }
      }
      it.prev = r;
    });
    /* 两路口径逐台互校：偏差超过 max(20 kWh, 10%) 就说明计数器不可信（残留/清零没抓到），
       改用功率积分。偏差在阈值内的用计数器，它比积分更精确（不受采样间隔影响）。 */
    let chg = null, dis = null, ichg = 0, idis = 0;
    const detail = [];
    Object.keys(per).forEach(function (sn) {
      const s = per[sn];
      const it = integ[sn] || { ichg: 0, idis: 0 };
      const cDev = s.baseC === null ? null : s.accC + Math.max(0, s.peakC - s.baseC);
      const dDev = s.baseD === null ? null : s.accD + Math.max(0, s.peakD - s.baseD);
      function pick(dev, intg) {
        if (!(intg > 0)) return dev;
        if (dev === null) return +intg.toFixed(1);
        if (Math.abs(dev - intg) > Math.max(20, intg * 0.1)) return +intg.toFixed(1);
        return dev;
      }
      const c = pick(cDev, it.ichg), dd = pick(dDev, it.idis);
      if (c !== null) chg = (chg === null ? 0 : chg) + c;
      if (dd !== null) dis = (dis === null ? 0 : dis) + dd;
      ichg += it.ichg; idis += it.idis;
      detail.push({
        sn: sn, chg: c === null ? null : +c.toFixed(1), dis: dd === null ? null : +dd.toFixed(1),
        chgDev: cDev === null ? null : +cDev.toFixed(1), disDev: dDev === null ? null : +dDev.toFixed(1),
        ichg: +it.ichg.toFixed(1), idis: +it.idis.toFixed(1), src: (c === cDev && dd === dDev) ? 'dev' : 'mix'
      });
    });
    out.push({
      date: fmtDay(from), day: i === 0 ? '今日' : (i === 1 ? '昨日' : fmtDay(from).slice(5)),
      chg: chg === null ? null : +chg.toFixed(1), dis: dis === null ? null : +dis.toFixed(1),
      ichg: +ichg.toFixed(2), idis: +idis.toFixed(2),   // 按功率积分（独立口径，用来对账）
      devices: Object.keys(per).length, samples: rows.length, today: i === 0,
      detail: detail
    });
  }
  return out;
}

const server = http.createServer(function (req, res) {
  const u = new URL(req.url, 'http://localhost');
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('cache-control', 'no-store');
  if (u.pathname === '/healthz') {
    const files = fs.readdirSync(OPT.dir).filter(function (f) { return /\.jsonl$/.test(f); });
    const live = {};
    Object.keys(devices).forEach(function (sn) { live[sn] = dayTotals(sn); });
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ok: true, mqtt: client.connected ? 'connected' : 'disconnected',
      dir: OPT.dir, days: OPT.days, keptFiles: files.sort(), saved: saved,
      sites: OPT.sites, devices: Object.keys(devices), todayEnergy: live
    }, null, 2));
    return;
  }
  /* 没登记的站直接 400：别让空站点退化成"不过滤"，把三站数据混成一个站发出去 */
  function siteOr400(res, site) {
    if (OPT.sites[site]) return site;
    res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'unknown site: ' + site, sites: Object.keys(OPT.sites) }));
    return null;
  }
  if (u.pathname === '/daily') {
    const days = parseInt(u.searchParams.get('days') || String(OPT.days), 10);
    const site = siteOr400(res, u.searchParams.get('site') || DEF_SITE);
    if (!site) return;
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ site: site, days: days, unit: 'kWh', list: dailySummary(Math.max(1, Math.min(31, days)), site) }));
    return;
  }
  if (u.pathname === '/history') {
    const range = u.searchParams.get('range') || 'days3';
    const step = parseInt(u.searchParams.get('step') || String(OPT.step), 10);
    const site = siteOr400(res, u.searchParams.get('site') || DEF_SITE);
    if (!site) return;
    const r = rangeOf(range);
    const rows = readPoints(r[0], r[1], allowOf(site));
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      site: site, range: range, step: step, from: Math.floor(r[0] / 1000), to: Math.floor(r[1] / 1000),
      raw: rows.length, points: downsample(rows, step)
    }));
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('lichu history service\n  GET /healthz\n  GET /history?range=today|yesterday|days3&step=300&site=<站>\n  GET /daily?days=3&site=<站>\n');
});

prune();
setInterval(prune, 3600000);
server.listen(OPT.listen, function () {
  log('历史服务已启动：http://127.0.0.1:' + OPT.listen + '　目录 ' + OPT.dir + '　保留 ' + OPT.days + ' 天　采样间隔 ' + OPT.sampleGap + 's');
});
server.on('error', function (e) { log('监听失败：' + e.message); process.exit(1); });

process.on('SIGINT', function () { try { client.end(true); } catch (_) {} server.close(function () { process.exit(0); }); });
process.on('SIGTERM', function () { try { client.end(true); } catch (_) {} server.close(function () { process.exit(0); }); });
