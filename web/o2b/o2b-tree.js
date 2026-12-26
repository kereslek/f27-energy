/* O2B: a karácsonyfa (C6), a tulaj fotói szerint (2026.12.26): sűrű nordmann fenyő, hosszú csupasz csúcs bronz csillaggal,
   meleg fehér fényfüzér, fehér és arany gömbök, bordó hortenziák, kis barna szarvasok. Körbe egyforma, ezért
   minden forgatásnál ugyanaz a rajz. A fények a konnektor valódi állapota szerint égnek (.lit), lassan pislákolva.
   O2BTree.draw(el, g, x, y, s): el = SVG-elem készítő, (x, y) a törzs talppontja, s = nagyítás (1 = 30 egység / méter). */
(function (root) {
  'use strict';
  function r1(n) { return Math.round(n * 10) / 10; }
  // szintek alulról felfelé: [az alsó szél magassága, sugár, a szint magassága]
  var T = [[7, 35, 20], [16, 31.5, 19], [25, 27, 18], [34, 22, 17], [42.5, 17, 15], [50, 12, 13], [56.5, 7.5, 11]];
  var RIM = 0.36;
  function rim(t, x) { return -t[0] + RIM * t[1] * Math.sqrt(Math.max(0, 1 - (x / t[1]) * (x / t[1]))); }   // a körbefutó ágak elülső íve
  function tier(t, i) {
    var n = Math.max(5, Math.round(t[1] / 2.6)), p = [], j, x, a;
    for (j = 0; j <= n * 2; j++) {
      a = Math.PI * (1 - j / (n * 2)); x = Math.cos(a) * t[1];
      var tip = j % 2 === 0, k = tip ? 1 + ((j * 7 + i * 5) % 5) * 0.022 : 0.86;
      p.push(r1(x * k) + ',' + r1(rim(t, x * 0.995) + (tip ? 1.6 + ((j * 3 + i) % 3) * 0.5 : -1.7) - Math.abs(x / t[1]) * 1.8));
    }
    var top = -t[0] - t[2];
    return 'M' + r1(-t[1] * 0.16) + ',' + r1(top) + 'L' + p.join('L') + 'L' + r1(t[1] * 0.16) + ',' + r1(top) + 'Z';
  }
  function needles(t, i) {                        // ágak a szint felületén: világos rövid vonalak
    var s = '', n = Math.round(t[1] / 3.4), j;
    for (j = 0; j < n; j++) {
      var f = (j + 0.5) / n * 2 - 1, x = Math.sin(f * 1.35) / Math.sin(1.35) * t[1] * 0.9, y = rim(t, x) - 1;
      s += 'M' + r1(x) + ',' + r1(y) + 'L' + r1(x * 0.66) + ',' + r1(y - t[2] * (0.42 + ((j * 5 + i) % 3) * 0.06));
    }
    return s;
  }
  function on(t, f, up) { var x = f * t[1]; return [x * (1 - up * 0.55), rim(t, x) - 2.4 - up * t[2] * 0.7]; }       // pont a szint felületén
  function draw(el, g, x, y, s) {
    var o = el('g', { class: 'xt', transform: 'translate(' + r1(x) + ',' + r1(y) + ') scale(' + (s || 1) + ')' }, g), i, j, q;
    el('ellipse', { cx: 0, cy: 1, rx: 33, ry: 14, fill: '#4a3710', opacity: 0.2 }, o);
    el('ellipse', { class: 'xt-halo', cx: 0, cy: -34, rx: 62, ry: 58, fill: 'url(#warm)' }, o);
    el('path', { d: 'M-8,3 Q0,-3 8,3 M0,-1 V5', stroke: '#26221f', 'stroke-width': 2, fill: 'none', 'stroke-linecap': 'round' }, o);
    el('path', { d: 'M0,0 V-20', stroke: '#6a4a2e', 'stroke-width': 4.4 }, o);
    // hosszú, csupasz csúcs, tetején a csillag
    el('path', { d: 'M0,-62 V-83', stroke: '#6f5b34', 'stroke-width': 1.5, 'stroke-linecap': 'round' }, o);
    T.forEach(function (t, k) {
      el('path', { d: tier(t, k), fill: k % 2 ? '#2c6340' : '#275a39', stroke: '#173b26', 'stroke-width': 0.9, 'stroke-linejoin': 'round' }, o);
      el('path', { d: needles(t, k), stroke: k % 2 ? '#4d8a5c' : '#458154', 'stroke-width': 0.9, fill: 'none', 'stroke-linecap': 'round' }, o);
    });
    // díszek: [szint, hely -1..1, magasság 0..1, fajta]
    [[0, -0.72, 0.1, 'w'], [0, -0.3, 0.25, 'r'], [0, 0.12, 0.05, 'g'], [0, 0.5, 0.2, 'w'], [0, 0.82, 0.1, 'r'],
      [1, -0.55, 0.3, 'd'], [1, 0.02, 0.25, 'r'], [1, 0.62, 0.3, 'g'], [2, -0.75, 0.1, 'g'], [2, -0.18, 0.15, 'w'], [2, 0.38, 0.2, 'w'], [2, 0.8, 0.1, 'r'],
      [3, -0.5, 0.2, 'r'], [3, 0.2, 0.2, 'd'], [4, -0.25, 0.1, 'w'], [4, 0.55, 0.15, 'g'], [5, 0.1, 0.1, 'w']].forEach(function (d) {
      q = on(T[d[0]], d[1], d[2]); var X = r1(q[0]), Y = r1(q[1]);
      if (d[3] === 'r') { [[-1.3, 0.3], [1.3, 0.3], [0, -1.1]].forEach(function (c) { el('circle', { cx: r1(q[0] + c[0]), cy: r1(q[1] + c[1]), r: 1.7, fill: '#a92338' }, o); }); el('circle', { cx: X, cy: Y, r: 0.9, fill: '#d2566a' }, o); }
      else if (d[3] === 'd') el('path', { transform: 'translate(' + X + ',' + Y + ')', d: 'M-3.4,-1 h4.4 l1.2,-2.6 1.6,.5 -.8,1.2 -.6,2.2 v2.4 M-3.4,-1 v2.6 M-1.6,-.6 h2.6 M2.4,-3.6 l-.7,-1.7 M2.4,-3.6 l1.1,-1.5', stroke: '#b08a63', 'stroke-width': 1.25, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, o);
      else { el('circle', { cx: X, cy: Y, r: 2.1, fill: d[3] === 'w' ? '#f3eee2' : '#c88a3c', stroke: d[3] === 'w' ? '#b9b09c' : '#8a5a20', 'stroke-width': 0.5 }, o); el('circle', { cx: r1(q[0] - 0.7), cy: r1(q[1] - 0.7), r: 0.6, fill: '#fff', opacity: 0.85 }, o); }
    });
    // fényfüzér három csoportban, hogy ne egyszerre pislákoljon
    var L = [0, 1, 2].map(function (k) { return el('g', { class: 'xt-l l' + k }, o); }), c = 0;
    T.forEach(function (t, k) {
      var n = Math.max(2, Math.round(t[1] / 3.9));
      for (j = 0; j < n; j++) {
        q = on(t, ((j + 0.5) / n * 2 - 1) * 0.93, 0.12 + ((j * 2 + k) % 4) * 0.2);
        var lg = L[(c++ * 2 + k) % 3];
        el('circle', { class: 'h', cx: r1(q[0]), cy: r1(q[1]), r: 2.7 }, lg); el('circle', { class: 'b', cx: r1(q[0]), cy: r1(q[1]), r: 0.95 }, lg);
      }
    });
    var st = [];
    for (i = 0; i < 10; i++) { var a = -Math.PI / 2 + i * Math.PI / 5, R = i % 2 ? 2.7 : 6.4; st.push(r1(Math.cos(a) * R) + ',' + r1(-87 + Math.sin(a) * R)); }
    el('polygon', { points: st.join(' '), fill: '#b98f4c', stroke: '#6d5122', 'stroke-width': 0.9, 'stroke-linejoin': 'round' }, o);
    el('path', { d: 'M0,-93.4 V-87 M6.1,-89 L0,-87 M-6.1,-89 L0,-87 M3.8,-81.8 L0,-87 M-3.8,-81.8 L0,-87', stroke: '#e3c78d', 'stroke-width': 0.7 }, o);
    return o;
  }
  root.O2BTree = { draw: draw };
})(window);
