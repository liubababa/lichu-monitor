'use strict';
/* ============================================================
 * 峻涌站数据复核（只读，跑在服务器上）
 *
 * 用法：node audit-junyong.js [YYYY-MM-DD]
 * 输出的都是原始落盘样本，不做任何"回落修正"，用来跟厂家后台对账。
 *
 * 看三件事：
 *   1. 每台 CCU 当日累计 charge/discharge 的起止值、是否跨零点没清零；
 *   2. 功率 p 的符号（正=放电、负=充电）与量级；
 *   3. 按功率积分出来的充/放电量，跟设备自报的当日累计差多少。
 * ============================================================ */
const fs = require('fs');
const DIR = process.env.HIST_DIR || '/var/lib/lichu-history';
const day = process.argv[2] || new Date().toISOString().slice(0, 10);
const file = DIR + '/' + day + '.jsonl';

if (!fs.existsSync(file)) { console.error('没有文件 ' + file); process.exit(1); }

const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
  .map(function (s) { try { return JSON.parse(s); } catch (_) { return null; } })
  .filter(Boolean);

const by = {};
rows.forEach(function (r) {
  const sn = r.sn || '?';
  (by[sn] = by[sn] || []).push(r);
});

function hhmm(t) {
  return new Date(t).toTimeString().slice(0, 5);
}

console.log('文件 ' + file + '  样本 ' + rows.length + ' 条  设备 ' + Object.keys(by).join(', '));
console.log('');

Object.keys(by).sort().forEach(function (sn) {
  const a = by[sn];
  let minC = Infinity, maxC = -Infinity, minD = Infinity, maxD = -Infinity;
  let dropC = null, dropD = null, prev = null;
  let ichg = 0, idis = 0;
  let pMin = 0, pMax = 0;
  a.forEach(function (r) {
    if (typeof r.chg === 'number') {
      if (prev && typeof prev.chg === 'number' && r.chg < prev.chg) dropC = { t: r.t, from: prev.chg, to: r.chg };
      minC = Math.min(minC, r.chg); maxC = Math.max(maxC, r.chg);
    }
    if (typeof r.dis === 'number') {
      if (prev && typeof prev.dis === 'number' && r.dis < prev.dis) dropD = { t: r.t, from: prev.dis, to: r.dis };
      minD = Math.min(minD, r.dis); maxD = Math.max(maxD, r.dis);
    }
    if (prev && typeof r.p === 'number' && typeof prev.p === 'number') {
      const dt = (r.t - prev.t) / 1000;
      if (dt > 0 && dt < 3600) {
        const e = Math.abs(r.p) * dt / 3600;
        if (r.p < 0) ichg += e; else idis += e;
      }
    }
    if (typeof r.p === 'number') { pMin = Math.min(pMin, r.p); pMax = Math.max(pMax, r.p); }
    prev = r;
  });
  console.log('== ' + sn + ' ==');
  console.log('  样本 ' + a.length + '  首 ' + hhmm(a[0].t) + '  末 ' + hhmm(a[a.length - 1].t));
  console.log('  chg  首 ' + a[0].chg + '  末 ' + a[a.length - 1].chg + '  min ' + minC + '  max ' + maxC +
    (dropC ? '  回落@' + hhmm(dropC.t) + ' ' + dropC.from + '→' + dropC.to : '  无回落'));
  console.log('  dis  首 ' + a[0].dis + '  末 ' + a[a.length - 1].dis + '  min ' + minD + '  max ' + maxD +
    (dropD ? '  回落@' + hhmm(dropD.t) + ' ' + dropD.from + '→' + dropD.to : '  无回落'));
  console.log('  p 范围 ' + pMin.toFixed(1) + ' ~ ' + pMax.toFixed(1) + ' kW');
  console.log('  积分充 ' + ichg.toFixed(1) + '  积分放 ' + idis.toFixed(1) + ' kWh');
  console.log('  SOC 末 ' + a[a.length - 1].soc + '%');
  /* 20 分钟粒度打一条曲线，方便眼看是不是某段在乱跳 */
  const step = 20 * 60 * 1000;
  let bucket = null, line = [];
  a.forEach(function (r) {
    const k = Math.floor(r.t / step) * step;
    if (bucket !== k) { if (bucket !== null && line.length) console.log('  ' + hhmm(bucket) + '  ' + line.join(' | ')); bucket = k; line = []; }
    line = ['soc ' + r.soc, 'p ' + (typeof r.p === 'number' ? r.p.toFixed(0) : '-'),
      'c ' + r.chg, 'd ' + r.dis];
  });
  if (line.length) console.log('  ' + hhmm(bucket) + '  ' + line.join(' | '));
  console.log('');
});
