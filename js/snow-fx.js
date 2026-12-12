/* 雪花特效 —— 三个三维页共用（东明 / 洙边 / 峻涌）
 *
 * 天气来自 Open-Meteo（/solar/weather、/junyong/pv/weather 同源），后端把 WMO 天气码
 * 原样透出成 code。这里只做两件事：
 *   1. isSnow(w)：判定"该下雪还是该下雨"——雪码直接认；气温 ≤1.5℃ 且有降水也算雪
 *      （山东冬天常见 0℃ 上下飘雨夹雪，天气码有时仍报雨）。
 *   2. create(T, opt)：造一片合批的雪花（一个 InstancedMesh、一次 draw call），
 *      每片是"十字交叉的两块面"，任何角度都有面积，不用逐帧朝相机。
 *
 * 纯视觉，不承载任何数据、不产生任何文字。下雨时仍走原来的雨丝，两者互斥。
 */
(function () {
  'use strict';

  /* WMO：71 小/73 中/75 大 雪、77 米雪、85 小阵雪、86 大阵雪。56/57/66/67 是冻雨，不算。 */
  var SNOW_CODES = { 71: 1, 73: 1, 75: 1, 77: 1, 85: 1, 86: 1 };

  function isSnow(w) {
    if (!w) return false;
    if (SNOW_CODES[Number(w.code)]) return true;
    var t = Number(w.temp), p = Number(w.precip);
    return isFinite(t) && isFinite(p) && t <= 1.5 && p > 0;
  }

  /* 十字片：XY 面 + ZY 面各一个四边形，共 12 个顶点（带 uv，好贴柔化圆点） */
  function crossGeo(T, size) {
    var h = (size || .42) * .5;
    var v = [
      -h, -h, 0, h, -h, 0, h, h, 0, -h, -h, 0, h, h, 0, -h, h, 0,
      0, -h, -h, 0, -h, h, 0, h, h, 0, -h, -h, 0, h, h, 0, h, -h
    ];
    var uv = [
      0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1,
      0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1
    ];
    var g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(v, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    return g;
  }

  /* 雪片贴图：柔和圆底 + 六角细枝。缩小时糊成一个光点，飘到近处才看得出是雪花 */
  var _tex = null;
  function dotTexture(T) {
    if (_tex) return _tex;
    var s = 96, cv = document.createElement('canvas');
    cv.width = cv.height = s;
    var x = cv.getContext('2d');
    var cx = s / 2, cy = s / 2;
    var gr = x.createRadialGradient(cx, cy, 0, cx, cy, cx);
    gr.addColorStop(0, 'rgba(255,255,255,.95)');
    gr.addColorStop(.30, 'rgba(255,255,255,.55)');
    gr.addColorStop(.72, 'rgba(255,255,255,.12)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gr;
    x.beginPath(); x.arc(cx, cy, cx, 0, Math.PI * 2); x.fill();
    /* 六条主枝 + 每条两根小分叉 */
    x.lineCap = 'round';
    var R = cx * .74, i, d, a, bx, by, bl;
    for (i = 0; i < 6; i++) {
      a = i * Math.PI / 3 - Math.PI / 2;
      x.strokeStyle = 'rgba(255,255,255,.62)';
      x.lineWidth = s * .030;
      x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); x.stroke();
      bx = cx + Math.cos(a) * R * .60; by = cy + Math.sin(a) * R * .60; bl = R * .28;
      x.strokeStyle = 'rgba(255,255,255,.46)';
      x.lineWidth = s * .022;
      for (d = 0; d < 2; d++) {
        var aa = a + (d ? -1 : 1) * Math.PI / 3;
        x.beginPath(); x.moveTo(bx, by);
        x.lineTo(bx + Math.cos(aa) * bl, by + Math.sin(aa) * bl); x.stroke();
      }
    }
    _tex = new T.CanvasTexture(cv);
    _tex.needsUpdate = true;
    return _tex;
  }

  function create(T, o) {
    o = o || {};
    var N = o.count || 240;
    var ax = o.areaX || 80, az = o.areaZ || 70, top = o.top || 30;
    var tex = dotTexture(T);
    var mat = new T.MeshBasicMaterial({
      color: o.color === undefined ? 0xf4fcff : o.color,   /* 极淡的青白，夜里不至于死白一片 */
      map: tex,
      alphaMap: tex,
      transparent: true,
      opacity: o.opacity === undefined ? .9 : o.opacity,
      depthWrite: false,          /* 半透明片不写深度，免得互相切出硬边 */
      side: T.DoubleSide          /* 关键：十字片从背面看也必须可见 */
    });
    var mesh = new T.InstancedMesh(crossGeo(T, o.size), mat, N);
    mesh.visible = false;
    mesh.frustumCulled = false;   /* 位置每帧改，包围盒不跟着走 */
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);

    var bx = [], yy = [], bz = [], vy = [], ph = [], am = [], sp = [];
    var m = new T.Matrix4(), p = new T.Vector3(), q = new T.Quaternion(),
      s = new T.Vector3(1, 1, 1), up = new T.Vector3(0, 1, 0);
    for (var i = 0; i < N; i++) {
      bx[i] = (Math.random() - .5) * ax;
      yy[i] = Math.random() * top + 1;
      bz[i] = (Math.random() - .5) * az;
      vy[i] = .7 + Math.random() * .9;            /* 米/秒：比雨慢一个量级，才是"飘" */
      ph[i] = Math.random() * Math.PI * 2;
      am[i] = .5 + Math.random() * 1.1;           /* 横向摆幅 */
      sp[i] = (Math.random() - .5) * .9;          /* 自转：十字片翻面时明暗微变，像雪片 */
      m.makeTranslation(bx[i], yy[i], bz[i]);
      mesh.setMatrixAt(i, m);
    }

    var on = false, off = 0, half = ax * .5;

    return {
      mesh: mesh,
      setOn: function (v) {
        on = !!v;
        mesh.visible = on;
        if (on) mesh.instanceMatrix.needsUpdate = true;
      },
      isOn: function () { return on; },
      /* dt 秒、t 秒、wind 米/秒（风大时整片雪斜着走）、cam 相机位置（离镜头太近的片会挪走） */
      update: function (dt, t, wind, cam) {
        if (!on) return;
        off = (off + (Number(wind) || 0) * dt * .09) % half;
        for (var i = 0; i < N; i++) {
          yy[i] -= vy[i] * dt;
          if (yy[i] < .4) {                        /* 落地回绕，顺手换个横向位置，避免整列重复 */
            yy[i] = top;
            bx[i] = (Math.random() - .5) * ax;
          }
          /* 贴脸的大雪片会糊住半个画面，6 米内直接换到远处 */
          if (cam) {
            var cx0 = bx[i] - cam.x, cy0 = yy[i] - cam.y, cz0 = bz[i] - cam.z;
            if (cx0 * cx0 + cy0 * cy0 + cz0 * cz0 < 36) {
              yy[i] = top * (.55 + Math.random() * .45);
              bx[i] = (Math.random() - .5) * ax;
              bz[i] = (Math.random() - .5) * az;
            }
          }
          var x = bx[i] + Math.sin(t * .55 + ph[i]) * am[i] + off;
          var z = bz[i] + Math.cos(t * .41 + ph[i] * 1.3) * am[i] * .5;
          if (x > half) x -= ax; else if (x < -half) x += ax;
          p.set(x, yy[i], z);
          q.setFromAxisAngle(up, ph[i] + t * sp[i]);
          m.compose(p, q, s);
          mesh.setMatrixAt(i, m);
        }
        mesh.instanceMatrix.needsUpdate = true;
      }
    };
  }

  window.SnowFX = { create: create, isSnow: isSnow };
})();
