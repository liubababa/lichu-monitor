/* ============================================================
 * 详细信息页（内容对齐厂家平台站点详情页，视觉用力储未来风格）
 *
 * 版块：
 *   顶部：站点名 · 数据更新时间
 *   KPI：总装机功率 / 总装机容量 / 总充电量 / 总放电量 / 今日充电量 / 今日放电量 / 累计收益
 *   曲线：充放电曲线（SOC + 储能功率）· 功率曲线（关口/储能/负荷）
 *   实时：实时状态 / SOC / 转换效率 / SOH / 实时告警
 *   电量：累计充电量（尖峰平谷深谷）· 累计放电量（尖峰平谷深谷）
 *   收益：累计收益 / 昨日收益 / 放电收入 / 充电总支出（按点击电价折算）
 *   统计：收益趋势 · 充放电量统计（会话内滚动数据，历史曲线需后端存储）
 *
 * 数据：GaoteService（高特协议实时值）+ 本地电价配置（localStorage）
 * ============================================================ */
window.GaoteDetail = (function () {
  'use strict';

  const byId = id => document.getElementById(id);
  const V = (dim, key, opt) => GaoteService.val(dim, key, opt);
  const N = (dim, key, opt) => { const v = V(dim, key, opt); return (v === null || v === undefined) ? null : Number(v); };
  const LS_KEY = 'dianzhan.tariff';

  /* 额定参数存本地；电价不在这里配了 —— 统一走 config/ai-prices.json（js/revenue-core.js）。
     原来这一页自带一套电价（1.20/0.95/0.65/0.35/0.25），和 AI 助手页的
     （1.040/0.926/0.660/0.394/0.318）不是一回事，同一天收益能差三成。 */
  const DEFAULTS = { cabPower: 250, cabCapacity: 522 };
  /* revenue-core.js 没加载时给个空壳，避免整页崩掉（正常情况下 index.html 里在它前面引入） */
  const RC = window.RevenueCore || {
    prices: function () { return { sharp: 0, peak: 0, flat: 0, valley: 0, deep: 0 }; },
    weighted: function () { return { chg: 0, dis: 0, om: 0, solar: 0, p: {} }; },
    dayRev: function () { return 0; },
    parts: function () { return { storage: 0, pv: 0, income: 0, expense: 0 }; },
    cfg: { om: 0, solar: 0 }
  };
  const CUR_M = () => new Date().getMonth() + 1;
  let cfg = Object.assign({}, DEFAULTS, (function () { try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}'); } catch (_) { return {}; } })());
  function saveCfg() { try { localStorage.setItem(LS_KEY, JSON.stringify(cfg)); } catch (_) {} }

  const S = { win: { t: [], soc: [], pcs: [], grid: [], load: [] }, lastDay: null, dayBase: null, alarms: [] };
  const WIN = 60;

  /* ---------------- 历史曲线（后端保留 3 天） ---------------- */
  let histMode = 'live', histData = null, histLoading = false;
  const HIST_BASE = (function () {
    if (/^https?:/.test(location.protocol)) {
      if (/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) return 'http://127.0.0.1:8095';   // 本地联调
      return '';                                                                                  // 与页面同源（nginx 反代 /history）
    }
    return 'https://mqtt.ykdesign.top';
  })();
  const RANGE_TITLE = { live: '本次会话实时曲线', today: '今日历史曲线', yesterday: '昨日历史曲线', days3: '近 3 天历史曲线' };

  /* ---------------- 每日收益（服务端按天汇总电量 → 页面按电价折算） ---------------- */
  let dailyCache = { at: 0, list: null };
  function loadDaily() {
    if (Date.now() - dailyCache.at < 60000 && dailyCache.list) return;
    dailyCache.at = Date.now();
    fetch(HIST_BASE + '/daily?days=3')
      .then(function (r) { return r.json(); })
      .then(function (j) { dailyCache.list = (j && j.list) || []; render(true); })
      .catch(function () { if (!dailyCache.list) dailyCache.list = null; });
  }
  function dailyRows() {
    return (dailyCache.list || []).filter(function (d) { return d.samples > 0; });
  }
  /* 昨天的收益：同样按电价折算；服务端按天数据回来之前先显示 -- */
  function yesterdayRevenue() {
    const rows = dailyRows();
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].today) {
        const y = rows[i - 1];
        return y ? +dayRevenue(y).toFixed(2) : null;
      }
    }
    return null;
  }
  /* 日收益估算：直接走全站统一口径（与 AI 助手页同一套算法、同一份电价），
     电量优先取设备当日累计值，缺失时用服务端按功率积分的兜底值 */
  function dayRevenue(d) {
    if (!d) return null;
    const chg = (d.chg === null || d.chg === undefined) ? d.ichg : d.chg;
    const dis = (d.dis === null || d.dis === undefined) ? d.idis : d.dis;
    const dt = d.date ? new Date(d.date + 'T12:00:00') : new Date();
    return RC.dayRev({ chg: chg || 0, dis: dis || 0, pv: 0 }, dt);
  }

  function loadHistory(range) {
    histMode = range;
    histLoading = true;
    if (range === 'live') { histLoading = false; render(true); return; }
    render(true);
    fetch(HIST_BASE + '/history?range=' + range + '&step=300')
      .then(function (r) { return r.json(); })
      .then(function (j) {
        const pts = (j && j.points) || [];
        histData = {
          labels: pts.map(function (p) {
            const d = new Date(p.t * 1000);
            const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
            return (range === 'days3') ? (String(d.getMonth() + 1) + '-' + String(d.getDate()) + ' ' + hm) : hm;
          }),
          soc: pts.map(function (p) { return p.soc; }),
          p: pts.map(function (p) { return p.p; })
        };
        histLoading = false;
        render(true);
      })
      .catch(function () {
        histData = { labels: [], soc: [], p: [] };
        histLoading = false;
        render(true);
      });
  }

  function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; }
  function f(v, d, u) { return (v === null || v === undefined || isNaN(v)) ? '--' : Number(v).toFixed(d === undefined ? 1 : d) + (u || ''); }
  function sum(dim, key) {
    let s = null;
    Object.keys(GaoteService.state).forEach(function (k) {
      if (k.split('|')[0] !== dim) return;
      const b = GaoteService.state[k];
      const i = Object.keys(b).filter(x => b[x] && b[x].key === key)[0];
      if (i === undefined) return;
      const v = b[i].v;
      if (v !== null && v !== undefined && !isNaN(v)) s = (s || 0) + Number(v);
    });
    return s;
  }
  function avgSoh() {
    const arr = [];
    Object.keys(GaoteService.state).forEach(function (k) {
      if (k.split('|')[0] !== 'array') return;
      const b = GaoteService.state[k];
      const i = Object.keys(b).filter(x => b[x] && b[x].key === 'arrSOH')[0];
      if (i !== undefined && b[i].v != null) arr.push(Number(b[i].v));
    });
    return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
  }
  function collectAlarms() {
    /* 统一走 GaoteService.alarms()：只认状态帧里的告警类点（编号/工作状态不算），同名合并计数 */
    if (typeof GaoteService.alarms !== 'function') return [];
    const counts = {};
    GaoteService.alarms().forEach(function (a) { counts[a.name] = (counts[a.name] || 0) + 1; });
    return Object.keys(counts).map(function (n) { return n + (counts[n] > 1 ? ' ×' + counts[n] : ''); });
  }

  /* 分时电量：电表的尖/峰/平/谷/深谷电能点位 */
  function touOf(meter) {
    const g = k => N(meter, k);
    return { tip: g('meter_ver_pos'), peak: g('meter_hig_pos'), flat: g('meter_mid_pos'), valley: g('meter_low_pos'), deep: g('meter_dplow_pos') };
  }
  function sumTou(meter, neg) {
    /* 优先储能计量电表（点位最全），缺失时退到并网逆流电表 */
    const meters = [meter, 'meter-aems-storage', 'meter-lems-antireflux'];
    for (let m = 0; m < meters.length; m++) {
      const pick = k => { const v = N(meters[m], k); return v === null ? null : v; };
      const t = {
        tip: pick(neg ? 'meter_ver_neg' : 'meter_ver_pos'),
        peak: pick(neg ? 'meter_hig_neg' : 'meter_hig_pos'),
        flat: pick(neg ? 'meter_mid_neg' : 'meter_mid_pos'),
        valley: pick(neg ? 'meter_low_neg' : 'meter_low_pos'),
        deep: pick(neg ? 'meter_dplow_neg' : 'meter_dplow_pos')
      };
      if (t.tip !== null || t.peak !== null || t.flat !== null) return t;
    }
    return { tip: 0, peak: 0, flat: 0, valley: 0, deep: 0 };
  }
  function money(t) {                       // 分时电量 × 电价（分时电量真上报时用；没上报走下面的估算）
    const p = RC.prices(CUR_M());
    return (t.tip || 0) * p.sharp + (t.peak || 0) * p.peak + (t.flat || 0) * p.flat + (t.valley || 0) * p.valley + (t.deep || 0) * p.deep;
  }
  function touTotal(t) { return (t.tip || 0) + (t.peak || 0) + (t.flat || 0) + (t.valley || 0) + (t.deep || 0); }

  /* ---------- 渲染 ---------- */
  let chart1 = null, chart2 = null, chartPay = null, chartCycle = null;

  let lastSig = '';
  function render(force) {
    const host = byId('detailBody');
    if (!host) return;
    const stKeys = Object.keys(GaoteService.state);
    const lastT = Math.max.apply(null, stKeys.map(function (k) { return GaoteService.state[k]._t || 0; }).concat([0]));
    /* 数据没变就不重绘：5 秒一次的整块重绘既会让图表重画、也会把滚动位置打回顶部 */
    const sig = stKeys.length + '|' + lastT;
    if (!force && sig === lastSig && host.childElementCount) return;
    lastSig = sig;
    const scroller = host.parentElement;
    const keepTop = scroller ? scroller.scrollTop : 0;

    /* 采集实时值 */
    const totChg = sum('cluster', 'cluSumsChaElec');
    const totDis = sum('cluster', 'cluSumsDischgElec');
    /* 今日充/放电量与页面 KPI 同源（PCS 交流日电量优先、簇日电量兜底），避免两处显示不一致 */
    const dayTags = (GaoteService.buildTags() || {}).EMS || {};
    const dayChg = (dayTags.DayCharge !== undefined) ? Number(dayTags.DayCharge) : sum('cluster', 'cludaychg_cap');
    const dayDis = (dayTags.DayDischarge !== undefined) ? Number(dayTags.DayDischarge) : sum('cluster', 'cludaydis_cap');
    const soc = N('emu', 'SumsSOC');
    const soh = avgSoh();
    const pcsP = N('emu', 'PCSSumsActivePower');
    const gridP = N('meter-lems-antireflux', 'meter_tot_p');
    /* 转换效率按累计电量算（与厂家平台口径一致：总放电量 / 总充电量） */
    const eff = (totChg && totDis) ? (totDis / totChg * 100) : ((dayChg && dayDis) ? (dayDis / dayChg * 100) : null);

    /* 分时电量（累计充/放电，取自电表正/反向分时电能） */
    const chgTou = sumTou('meter-lems-antireflux', false);
    const disTou = sumTou('meter-lems-antireflux', true);
    let income, expense, estimatedMoney = false;
    const pNow = RC.prices(CUR_M());
    if (touTotal(chgTou) > 0 || touTotal(disTou) > 0) {
      /* 电表真上报了分时电量：按分时电量 × 分时电价（比加权估算更准） */
      income = money(disTou); expense = money(chgTou);
      /* 度电成本同样只按放电量计，保持与 AI 助手页净收益口径一致 */
      expense += touTotal(disTou) * (RC.cfg.om || 0);
    } else {
      /* 没上报：累计电量 × 加权价（全站统一口径，跟 AI 助手页一致） */
      const pt = RC.parts({ chg: totChg || 0, dis: totDis || 0, pv: 0 }, new Date());
      income = pt.income; expense = pt.expense;
      estimatedMoney = true;
    }
    const profit = income - expense;

    /* 会话窗口 */
    const now = new Date();
    const tt = now.toTimeString().slice(0, 8);
    S.win.t.push(tt); S.win.soc.push(soc); S.win.pcs.push(pcsP); S.win.grid.push(gridP);
    S.win.load.push(gridP !== null && pcsP !== null ? +(gridP - pcsP).toFixed(1) : null);
    ['t', 'soc', 'pcs', 'grid', 'load'].forEach(k => { while (S.win[k].length > WIN) S.win[k].shift(); });
    S.alarms = collectAlarms();

    const statLabel = pcsP === null ? '--' : (Math.abs(pcsP) < 3 ? '待机' : (pcsP < 0 ? '充电中' : '放电中'));

    host.innerHTML = '';
    /* 顶部信息 */
    const bar = el('div', 'dt-bar');
    const st = byId('stationName');
    bar.appendChild(el('b', '', (st && st.textContent && st.textContent !== '--') ? st.textContent : '储能电站'));
    bar.appendChild(el('span', 'dt-time', '数据更新时间 ' + tt + '　·　电价：尖' + pNow.sharp.toFixed(3) + ' / 峰' + pNow.peak.toFixed(3) + ' / 平' + pNow.flat.toFixed(3) + ' / 谷' + pNow.valley.toFixed(3) + ' / 深谷' + pNow.deep.toFixed(3) + ' 元·kWh⁻¹（config/ai-prices.json，与 AI 助手页同源）'));
    const btn = el('button', 'mq-btn', '电价与额定参数');
    btn.addEventListener('click', toggleTariff);
    bar.appendChild(btn);
    host.appendChild(bar);

    /* 额定参数可改（存本地）；电价只读，统一在 config/ai-prices.json 里改 */
    const tf = el('div', 'dt-tariff hidden');
    tf.id = 'dtTariff';
    tf.innerHTML = '<div class="dt-tf-grid"></div>';
    const tfGrid = tf.querySelector('.dt-tf-grid');
    [['cabPower', '装机功率(kW)'], ['cabCapacity', '装机容量(kWh)']].forEach(function ([k, label]) {
      const l = el('label', 'dt-tf');
      l.appendChild(el('span', '', label));
      const inp = el('input');
      inp.type = 'number'; inp.step = '0.01'; inp.value = cfg[k];
      inp.addEventListener('change', function () { cfg[k] = parseFloat(inp.value) || 0; saveCfg(); render(); });
      l.appendChild(inp);
      tfGrid.appendChild(l);
    });
    [['尖电价', pNow.sharp], ['峰电价', pNow.peak], ['平电价', pNow.flat], ['谷电价', pNow.valley], ['深谷电价', pNow.deep]]
      .forEach(function ([label, v]) {
        const l = el('label', 'dt-tf');
        l.appendChild(el('span', '', label));
        l.appendChild(el('b', '', v.toFixed(3)));
        tfGrid.appendChild(l);
      });
    host.appendChild(tf);

    /* KPI 行 */
    const kpis = el('div', 'dt-kpis');
    [['总装机功率', cfg.cabPower, 'kW'], ['总装机容量', cfg.cabCapacity, 'kWh'],
     ['总充电量', totChg, 'kWh'], ['总放电量', totDis, 'kWh'],
     ['今日充电量', dayChg, 'kWh'], ['今日放电量', dayDis, 'kWh'],
     ['累计收益', profit, '元', 'money']
    ].forEach(function ([label, v, unit, cls]) {
      const c = el('div', 'dt-kpi' + (cls ? ' ' + cls : ''));
      c.appendChild(el('span', '', label));
      c.appendChild(el('b', '', f(v, cls === 'money' ? 2 : (Math.abs(v) >= 1000 ? 1 : (Math.abs(v) >= 100 ? 1 : 2)))));
      c.appendChild(el('u', '', unit));
      kpis.appendChild(c);
    });
    host.appendChild(kpis);

    /* 三列主体 */
    const grid = el('div', 'dt-grid');

    /* 左列：两条曲线（充放电曲线可切实时 / 历史） */
    const colL = el('div', 'dt-col');
    const chipHtml = '<div class="dt-chips">'
      + [['live', '实时'], ['today', '今日'], ['yesterday', '昨日'], ['days3', '近3天']].map(function (c) {
        return '<button data-range="' + c[0] + '"' + (histMode === c[0] ? ' class="on"' : '') + '>' + c[1] + '</button>';
      }).join('') + '</div>';
    const histNote = (histMode === 'live')
      ? RANGE_TITLE.live
      : (RANGE_TITLE[histMode] + '（服务端保留 3 天）'
        + (histLoading ? '　加载中…' : (histData && histData.labels.length === 0 ? '　暂无数据' : '')));
    const pChart1 = panel('充放电曲线', 'SOC(%) · 储能功率(kW)', 'dtChart1', histNote, chipHtml);
    pChart1.querySelectorAll('.dt-chips button').forEach(function (b) {
      b.addEventListener('click', function () { loadHistory(b.dataset.range); });
    });
    colL.appendChild(pChart1);
    colL.appendChild(panel('功率曲线', '关口功率 · 储能功率 · 负荷(kW)', 'dtChart2', ''));
    grid.appendChild(colL);

    /* 中列：实时状态 + 分时电量 + 收益 */
    const colM = el('div', 'dt-col');
    const pState = el('section', 'dt-panel');
    pState.appendChild(el('div', 'dt-ptitle', '实时状态数据'));
    const ringBox = el('div', 'dt-rings');
    [['实时状态', statLabel, null], ['SOC', soc, '%'], ['转换效率', eff, '%'], ['SOH', soh, '%']]
      .forEach(function ([label, v, unit]) {
        const r = el('div', 'dt-ring');
        r.innerHTML = '<b>' + (unit ? (v === null ? '--' : Number(v).toFixed(1)) : v) + '</b>'
          + (unit ? '<i>' + unit + '</i>' : '') + '<span>' + label + '</span>';
        if (unit || label === '实时状态') r.classList.add('on');
        ringBox.appendChild(r);
      });
    pState.appendChild(ringBox);
    const al = el('div', 'dt-alarms');
    al.innerHTML = S.alarms.length
      ? S.alarms.slice(0, 8).map(a => '<span class="dt-alarm">' + a + '</span>').join('')
      : '<span class="dt-ok">实时告警：当前无告警</span>';
    pState.appendChild(al);
    colM.appendChild(pState);

    const pTou = el('section', 'dt-panel');
    pTou.appendChild(el('div', 'dt-ptitle', '累计电量（分时）'));
    const touBox = el('div', 'dt-tou');
    [['充电量', chgTou, money(chgTou)], ['放电量', disTou, money(disTou)]].forEach(function ([t, obj, m]) {
      const b = el('div', 'dt-tou-col');
      b.appendChild(el('b', '', t));
      [['尖', 'tip'], ['峰', 'peak'], ['平', 'flat'], ['谷', 'valley'], ['深谷', 'deep']].forEach(function ([n, k]) {
        const r = el('div', 'dt-kv');
        r.appendChild(el('span', '', n));
        r.appendChild(el('b', '', f(obj[k], 1)));
        b.appendChild(r);
      });
      b.appendChild(el('div', 'dt-kv sum', '<span>合计</span><b>' + f(touTotal(obj), 1) + '</b>'));
      b.appendChild(el('div', 'dt-kv money', '<span>折合电费</span><b>' + f(m, 2) + ' 元</b>'));
      touBox.appendChild(b);
    });
    pTou.appendChild(touBox);
    colM.appendChild(pTou);

    const pMoney = el('section', 'dt-panel');
    pMoney.appendChild(el('div', 'dt-ptitle', estimatedMoney
      ? '收益信息（放电×加权放价 − 充电×加权充价 − 放电×' + (RC.cfg.om || 0).toFixed(2) + ' 度电成本；与 AI 助手页同一算法）'
      : '收益信息（按电表分时电量折算，已含度电成本）'));
    const mg = el('div', 'dt-money');
    [['累计收益', profit], ['放电收入', income], ['充电总支出', expense], ['昨日收益', yesterdayRevenue()]].forEach(function ([k, v]) {
      const r = el('div', 'dt-kv');
      r.appendChild(el('span', '', k));
      r.appendChild(el('b', '', v === null ? '--' : f(v, 2) + ' 元'));
      mg.appendChild(r);
    });
    pMoney.appendChild(mg);
    colM.appendChild(pMoney);
    grid.appendChild(colM);

    /* 右列：两个统计图 */
    const colR = el('div', 'dt-col');
    const dRows = dailyRows();
    const dToday = dRows.filter(function (d) { return d.today && !Number(d.dis || d.idis); })[0];
    colR.appendChild(panel('收益趋势统计',
      dRows.length ? '每日收益估算（元）' : '累计收益估算（元，按累计电量 × 加权电价）',
      'dtChartPay',
      dRows.length
        ? '按日电量 × 加权电价估算（放电 55% 尖 + 45% 峰、充电 55% 深谷 + 45% 谷，扣 0.03 度电成本）；带 ＊ 为当日实时累计'
          + (dToday ? '；今日尚未放电，暂为负值属正常' : '')
        : '柱上数字即数值，鼠标悬停不再弹提示框'));
    colR.appendChild(panel('充放电量统计', '今日充 / 放电量（kWh）', 'dtChartCycle', '纵轴从 0 起，柱长即为数值比例'));
    grid.appendChild(colR);

    host.appendChild(grid);
    loadDaily();      // 每日收益（服务端按天汇总，60 秒内不重复请求）

    /* 图表 */
    setTimeout(function () {
      if (histMode === 'live') {
        drawLine('dtChart1', 'chart1', [
          { name: 'SOC(%)', data: S.win.soc, axis: 0, color: '#2ee6c8' },
          { name: '储能功率(kW)', data: S.win.pcs, axis: 1, color: '#ffb020' }
        ]);
      } else if (histData) {
        drawLine('dtChart1', 'chart1', [
          { name: 'SOC(%)', data: histData.soc, axis: 0, color: '#2ee6c8' },
          { name: '储能功率(kW)', data: histData.p, axis: 1, color: '#ffb020' }
        ], histData.labels);
      }
      drawLine('dtChart2', 'chart2', [
        { name: '关口功率', data: S.win.grid, axis: 0, color: '#7aa2ff' },
        { name: '储能功率', data: S.win.pcs, axis: 0, color: '#2ee6c8' },
        { name: '负荷', data: S.win.load, axis: 0, color: '#b48cff' }
      ]);
      /* 收益趋势：服务端有按天电量就画每日柱，否则退回"累计收益"单柱 */
      const days = dailyRows();
      if (days.length) {
        drawBar('dtChartPay', 'chartPay', '收益(元)',
          days.map(function (d) { return +dayRevenue(d).toFixed(2); }),
          days.map(function (d) { return d.day + (d.today ? '＊' : ''); }),
          '#2ee6c8');
      } else {
        drawBar('dtChartPay', 'chartPay', '收益(元)', [profit === null ? 0 : +profit.toFixed(2)], ['累计收益'], '#2ee6c8');
      }
      drawBar('dtChartCycle', 'chartCycle', '电量(kWh)', [dayChg || 0, dayDis || 0], ['今日充电', '今日放电'], '#7aa2ff');
    }, 30);
    if (scroller) scroller.scrollTop = keepTop;      // 重绘后恢复滚动位置
  }

  /* 图表容器节点缓存：每次重绘复用同一个节点，ECharts 实例就不会挂到被删掉的旧节点上（否则图表会闪/变空） */
  const chartNodes = {};
  function panel(title, sub, canvasId, note, actions) {
    const s = el('section', 'dt-panel');
    const h = el('div', 'dt-ptitle');
    h.appendChild(el('b', '', title));
    if (sub) h.appendChild(el('em', '', sub));
    if (actions) h.appendChild(el('div', 'dt-panelops', actions));
    s.appendChild(h);
    let c = chartNodes[canvasId];
    if (!c) { c = el('div', 'dt-chart'); c.id = canvasId; chartNodes[canvasId] = c; }
    s.appendChild(c);
    if (note) s.appendChild(el('div', 'dt-note', note));
    return s;
  }
  const charts = {};
  function bindChart(key, node) {
    if (charts[key] && charts[key].getDom() !== node) { try { charts[key].dispose(); } catch (_) {} charts[key] = null; }
    if (!charts[key]) charts[key] = echarts.init(node);
    return charts[key];
  }
  function drawLine(id, key, series, labels) {
    const node = byId(id);
    if (!node || typeof echarts === 'undefined') return;
    bindChart(key, node);
    charts[key].setOption({
      grid: { left: 46, right: 46, top: 26, bottom: 24 },
      tooltip: { trigger: 'axis', confine: true, backgroundColor: 'rgba(6,18,20,.92)', borderColor: 'rgba(46,230,200,.35)', textStyle: { color: '#cfeee8', fontSize: 11 } },
      legend: { show: true, right: 6, top: 0, textStyle: { color: '#6f9a94', fontSize: 10 }, itemWidth: 12, itemHeight: 8 },
      xAxis: { type: 'category', data: labels || S.win.t, axisLine: { lineStyle: { color: 'rgba(46,230,200,.25)' } }, axisLabel: { color: '#6b9490', fontSize: 9 } },
      yAxis: [
        { type: 'value', scale: true, axisLabel: { color: '#6b9490', fontSize: 9 }, splitLine: { lineStyle: { color: 'rgba(46,230,200,.08)', type: 'dashed' } } },
        { type: 'value', scale: true, axisLabel: { color: '#6b9490', fontSize: 9 }, splitLine: { show: false } }
      ],
      series: series.map(s => ({
        name: s.name, type: 'line', smooth: true, symbol: 'none', yAxisIndex: s.axis,
        data: s.data, lineStyle: { width: 1.6, color: s.color },
        areaStyle: { color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: s.color + '55' }, { offset: 1, color: s.color + '00' }]) }
      }))
    }, true);
  }
  function drawBar(id, key, unit, data, labels, color) {
    const node = byId(id);
    if (!node || typeof echarts === 'undefined') return;
    bindChart(key, node);
    charts[key].setOption({
      grid: { left: 48, right: 16, top: 28, bottom: 24 },
      /* 柱图不要浮动提示框：它会飘出画布盖住标题（用户反馈字被挡），数值直接标在柱顶 */
      tooltip: { show: false },
      xAxis: { type: 'category', data: labels, axisLine: { lineStyle: { color: 'rgba(46,230,200,.25)' } }, axisLabel: { color: '#6b9490', fontSize: 10 } },
      /* 纵轴必须从 0 起：柱图的长度就是数值本身，截断基线会让 506 与 463 看起来差了十倍 */
      yAxis: { type: 'value', name: unit, nameTextStyle: { color: '#6f9a94', fontSize: 10 }, min: 0, axisLabel: { color: '#6b9490', fontSize: 9 }, splitLine: { lineStyle: { color: 'rgba(46,230,200,.08)', type: 'dashed' } } },
      series: [{
        type: 'bar', data: data, barWidth: '38%',
        label: {
          show: true, position: 'top', color: '#cfeee8', fontSize: 10,
          formatter: function (p) { return Number(p.value).toLocaleString('zh-CN', { maximumFractionDigits: 2 }); }
        },
        itemStyle: { color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: color }, { offset: 1, color: 'rgba(46,230,200,.15)' }]) }
      }]
    }, true);
  }

  function toggleTariff() { const t = byId('dtTariff'); if (t) t.classList.toggle('hidden'); }
  function resize() { Object.keys(charts).forEach(k => charts[k].resize()); }

  let timer = null;
  function open() {
    const ov = byId('overviewView'), gv = byId('gaoteView'), dv = byId('detailView');
    if (ov) ov.classList.add('hidden');
    if (gv) gv.classList.add('hidden');
    if (dv) dv.classList.remove('hidden');
    render();
    if (timer) clearInterval(timer);
    timer = setInterval(function () {
      if (dv && !dv.classList.contains('hidden')) { render(); resize(); }
    }, 5000);
  }
  function hide() { const dv = byId('detailView'); if (dv) dv.classList.add('hidden'); if (timer) { clearInterval(timer); timer = null; } }

  return { open, hide, render, resize, cfg: () => cfg };
})();
