/* Gázfűtés: mikor mi történt (O2B, a tulaj kérése, 2026.12.28).
 *
 * Forrás: heat_log (a termosztát minden változása, különben 5 percenként egy sor) és heat_daily (napi üzemidő).
 * "Egy nap": a mért hőfok vonala, a kért hőfok szaggatva, narancs sávban a fűtés; alatta ugyanaz szövegesen.
 * "Napok": naponta mennyit fűtött; egy oszlopra koppintva az a nap nyílik meg.
 * Kiesésnél (40 percnél hosszabb szünet a naplóban) nincs vonal, és a lista kimondja.
 */
(function (root) {
  'use strict';
  var H = 3600000, GAP = 40 * 60000, W = 340, X0 = 6, X1 = 304, Y0 = 12, Y1 = 142;
  var DN = ['vas.', 'hétfő', 'kedd', 'szerda', 'csüt.', 'péntek', 'szo.'], DS = ['V', 'H', 'K', 'Sze', 'Cs', 'P', 'Szo'], MN = ['jan.', 'febr.', 'márc.', 'ápr.', 'máj.', 'jún.', 'júl.', 'aug.', 'szept.', 'okt.', 'nov.', 'dec.'];
  function f(x) { return x.toFixed(1).replace('.', ',') + '°'; }
  function p2(n) { return ('0' + n).slice(-2); }
  function hm(t) { var d = new Date(t); return p2(d.getHours()) + ':' + p2(d.getMinutes()); }
  function dur(ms) { var m = Math.max(1, Math.round(ms / 60000)), h = Math.floor(m / 60); return h ? h + ' ó ' + (m % 60) + ' p' : m + ' p'; }
  function day0(t, n) { var d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + (n || 0)).getTime(); }
  // A látott időszak: 0 = az elmúlt 24 óra, -1 = tegnap, -2 = tegnapelőtt (naptári nap)
  function span(off, now) { return off ? [day0(now, off), day0(now, off + 1)] : [now - 24 * H, now]; }
  function name(off, now) { var d = new Date(day0(now, off)); return !off ? 'Elmúlt 24 óra' : (off === -1 ? 'Tegnap' : DN[d.getDay()].replace(/^./, function (c) { return c.toUpperCase(); })) + ', ' + MN[d.getMonth()] + ' ' + d.getDate() + '.'; }

  // sorok: [{t, room, goal, heat}] időrendben, az első lehet az időszak előtti utolsó állapot
  function build(rows, a, b, live) {
    var seg = [], i, r, n, end, runs = [], ev = [], cur = null, last = null, sum = 0;
    rows = rows.filter(function (x) { return x.t < b; });
    for (i = 0; i < rows.length; i++) {
      r = rows[i]; n = rows[i + 1]; end = n ? n.t : live ? b : Math.min(b, r.t + 6 * 60000);
      var hole = end - r.t > GAP; if (hole) { if (r.t + 6 * 60000 < b && end > a) ev.push({ k: 'gap', t: Math.max(a, r.t), e: Math.min(b, end) }); end = r.t; }
      if (last && last.goal !== r.goal && r.t >= a && !last.hole) ev.push({ k: 'goal', t: r.t, from: last.goal, to: r.goal });
      var s = Math.max(a, r.t), e = Math.min(b, end);
      if (e > s || hole && r.t >= a) seg.push({ t: s, e: Math.max(s, e), room: r.room, goal: r.goal, heat: r.heat, hole: hole });
      if (r.heat) { if (!cur) { cur = { k: 'run', t: r.t, r0: r.room, max: r.room, cut: !last || r.t < a }; runs.push(cur); } cur.e = end; cur.on = !n && live && !hole; if (hole) cur = null; } else cur = null;
      if (runs.length && !hole) { var q = runs[runs.length - 1]; q.max = Math.max(q.max, r.room); }
      last = { goal: r.goal, hole: hole };
    }
    runs = runs.filter(function (x) { return x.e > a; }); runs.forEach(function (x) { sum += Math.min(b, x.e) - Math.max(a, x.t); });
    return { seg: seg, runs: runs, ev: ev.concat(runs).sort(function (x, y) { return y.t - x.t || (x.k === 'goal') - (y.k === 'goal'); }), sum: sum, starts: runs.filter(function (x) { return x.t >= a && !x.cut; }).length };
  }
  function at(m, t) { for (var i = m.seg.length - 1; i >= 0; i--) if (m.seg[i].t <= t) return t <= m.seg[i].e + 1000 ? m.seg[i] : null; return null; }
  function read(m, t) {
    var s = at(m, t); return '<b>' + hm(t) + '</b> ' + (s ? 'mért <b>' + f(s.room) + '</b>, kért <b>' + f(s.goal) + '</b>, ' + (s.heat ? 'fűtött' : 'nem fűtött') : 'nincs adat');
  }
  function dayHtml(st, now) {
    var sp = span(st.off, now), a = sp[0], b = sp[1], m = build(st.rows, a, b, !st.off && st.live), h = '', i, lo = 99, hi = -99;
    st.m = m; st.a = a; st.b = b;
    h += '<div class="hcnav"><button type="button" class="btn sm" data-hc="prev" aria-label="Előző nap"' + (st.min && day0(now, st.off - 1) < st.min ? ' disabled' : '') + '>‹</button><b>' + name(st.off, now) + '</b><button type="button" class="btn sm" data-hc="next" aria-label="Következő nap"' + (st.off ? '' : ' disabled') + '>›</button></div>';
    if (st.busy && !m.seg.length) return h + '<div class="hcread">Betöltés…</div>';
    if (st.err) return h + '<div class="hcread">A napló most nem jött le. Próbáld újra később.</div>';
    if (!m.seg.length) return h + '<div class="hcread">Erről az időszakról nincs mérés.</div>';
    m.seg.forEach(function (s) { lo = Math.min(lo, s.room, s.goal); hi = Math.max(hi, s.room, s.goal); });
    lo = Math.floor(lo * 2 - .2) / 2; hi = Math.ceil(hi * 2 + .2) / 2; if (hi - lo < 1) hi = lo + 1;
    var x = function (t) { return X0 + (t - a) / (b - a) * (X1 - X0); }, y = function (v) { return Y1 - 8 - (v - lo) / (hi - lo) * (Y1 - 8 - Y0); }, n1 = function (v) { return v.toFixed(1); };
    var g = '', step = hi - lo > 4 ? 2 : hi - lo > 2 ? 1 : .5;
    m.runs.forEach(function (r) { var u = x(Math.max(a, r.t)), w = Math.max(1.5, x(Math.min(b, r.e)) - u); g += '<rect class="hr" x="' + n1(u) + '" y="' + Y0 + '" width="' + n1(w) + '" height="' + (Y1 - Y0) + '"/><rect class="hb" x="' + n1(u) + '" y="' + (Y1 - 5) + '" width="' + n1(w) + '" height="5"/>'; });
    for (var v = Math.ceil(lo / step) * step; v <= hi + .01; v += step) g += '<path class="gr" d="M' + X0 + ' ' + n1(y(v)) + 'H' + X1 + '"/><text class="ax" x="' + (X1 + 5) + '" y="' + n1(y(v) + 4) + '">' + f(v) + '</text>';
    for (var d = new Date(a), t = new Date(d.getFullYear(), d.getMonth(), d.getDate()), k = 0; k < 14; k++) {
      var tt = new Date(t.getFullYear(), t.getMonth(), t.getDate(), k * 6).getTime(); if (tt < a || tt > b) continue;
      var mid = !new Date(tt).getHours() && tt > a && tt < b, xx = x(tt);
      g += '<path class="' + (mid ? 'mn' : 'tk') + '" d="M' + n1(xx) + ' ' + (mid ? Y0 : Y1) + 'V' + (Y1 + 4) + '"/><text class="ax" text-anchor="' + (xx < 20 ? 'start' : xx > X1 - 16 ? 'end' : 'middle') + '" x="' + n1(xx < 20 ? X0 : xx > X1 - 16 ? X1 : xx) + '" y="' + (Y1 + 17) + '">' + (mid ? 'éjfél' : p2(new Date(tt).getHours()) + ':00') + '</text>';
    }
    var line = function (key) { var p = '', prev = null; m.seg.forEach(function (s) { p += (prev && !prev.hole ? 'L' : 'M') + n1(x(s.t)) + ' ' + n1(y(prev && !prev.hole ? prev[key] : s[key])) + 'L' + n1(x(s.t)) + ' ' + n1(y(s[key])) + 'L' + n1(x(s.e)) + ' ' + n1(y(s[key])); prev = s; }); return p; };
    g += '<path class="lg" d="' + line('goal') + '"/><path class="lr" d="' + line('room') + '"/>';
    var z = m.seg[m.seg.length - 1]; if (!z.hole) g += '<circle class="end" cx="' + n1(x(z.e)) + '" cy="' + n1(y(z.room)) + '" r="4"/>';
    // "most" + óra: a jobb szél a mostani pillanat (a tulaj, 2027.01.02: minden időtengelyes ábrán)
    if (!st.off) g += '<g class="most"><path d="M' + X1 + ' ' + (Y0 - 9) + 'V' + Y1 + '"/><rect x="' + (X1 - 41) + '" y="-15" width="77" height="19" rx="6"/><text text-anchor="middle" x="' + (X1 - 2.5) + '" y="-1">most ' + hm(b) + '</text></g>';
    // a kijelölt időpont: a grafikon újrarajzolása nélkül frissíthető (húzás közben az elem nem cserélődhet ki)
    st.mark = function () {
      var sel = st.sel && st.sel >= a && st.sel <= b ? st.sel : null, sg = sel && at(m, sel);
      return { read: sel ? read(m, sel) : m.runs.length ? '<b>' + dur(m.sum) + '</b> fűtés, <b>' + m.starts + '</b> indulás' : 'Nem fűtött',
        g: sel ? '<path class="cx" d="M' + n1(x(sel)) + ' ' + Y0 + 'V' + Y1 + '"/>' + (sg ? '<circle class="end" cx="' + n1(x(sel)) + '" cy="' + n1(y(sg.room)) + '" r="4"/>' : '') : '' };
    };
    var mk = st.mark(); g += '<g class="sl">' + mk.g + '</g>';
    var tot = dur(m.sum) + ' fűtés, ' + m.starts + ' indulás';
    h += '<div class="hcread" role="status">' + mk.read + '</div>';
    h += '<svg class="hcsvg" viewBox="0 -16 ' + W + ' 180" tabindex="0" role="img" aria-label="' + name(st.off, now) + ': ' + tot + '. Nyilakkal léptethető, a részletek a lista alatt.">' + g + '</svg>';
    h += '<div class="hckey"><span><i class="kk1"></i>mért hőfok</span><span><i class="kk2"></i>kért hőfok</span><span><i class="kk3"></i>fűtött</span></div>';
    var L = m.ev, max = st.all ? L.length : 5;
    if (L.length) {
      h += '<ul class="hclist">' + L.slice(0, max).map(function (e) {
        var u = e.k === 'run' ? hm(e.t) + (e.on ? ' óta' : '-' + hm(e.e)) : e.k === 'gap' ? hm(e.t) + '-' + hm(e.e) : hm(e.t);
        var w = e.k === 'run' ? (e.on ? 'fűt, ' : 'fűtött ') + dur(e.e - e.t) : e.k === 'gap' ? 'nem jött adat' : 'kért hőfok';
        var q = e.k === 'run' ? f(e.r0) + ' → ' + f(e.max) : e.k === 'goal' ? f(e.from) + ' → ' + f(e.to) : '';
        return '<li><button type="button" data-hc="ev" data-t="' + Math.round(Math.max(a, e.k === 'goal' ? e.t : (Math.max(a, e.t) + Math.min(b, e.e)) / 2)) + '"><i class="' + e.k + '"></i><span class="u">' + u + '</span><span class="w">' + w + '</span><span class="q">' + q + '</span></button></li>';
      }).join('') + '</ul>';
      if (L.length > 5) h += '<button type="button" class="hcall" data-hc="all" aria-expanded="' + !!st.all + '">' + (st.all ? 'Kevesebb' : 'Mind a ' + L.length + ' esemény') + '</button>';
      if (m.runs.length) h += '<p class="hcnote">Fűtésnél a hőfok: induláskor → a legmelegebb a következő indulásig.</p>';
    }
    return h;
  }
  function daysHtml(st, now, days) {
    var N = 7, a = [], i, top = 1, by = {}; (days || []).forEach(function (r) { by[r.day] = r; });
    if ((days || []).length > 7) N = 14;
    for (i = N - 1; i >= 0; i--) { var d = new Date(day0(now, -i)), k = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()), r = by[k]; a.push({ off: -i, d: d, r: r }); if (r) top = Math.max(top, r.on_s / 3600); }
    var bw = (W - 4) / N, w = Math.min(24, bw - 6), g = '';
    a.forEach(function (o, i) {
      var cx = 2 + bw * (i + .5), hh = o.r ? Math.max(2, o.r.on_s / 3600 / top * 96) : 0, part = o.r && o.off && o.r.cov_s < 72000;
      if (o.r) g += '<path class="db' + (part ? ' part' : '') + '" d="M' + (cx - w / 2).toFixed(1) + ' 130v' + -(hh - Math.min(4, hh)).toFixed(1) + 'q0 -' + Math.min(4, hh).toFixed(1) + ' 4 -' + Math.min(4, hh).toFixed(1) + 'h' + (w - 8).toFixed(1) + 'q4 0 4 ' + Math.min(4, hh).toFixed(1) + 'V130z"/><text class="hcv" text-anchor="middle" x="' + cx.toFixed(1) + '" y="' + (130 - hh - 6).toFixed(1) + '">' + (o.r.on_s < 3570 ? Math.round(o.r.on_s / 60) + ' p' : (o.r.on_s / 3600).toFixed(1).replace('.', ',') + (N > 7 ? '' : ' ó')) + '</text>';
      g += '<text class="ax" text-anchor="middle" x="' + cx.toFixed(1) + '" y="146">' + (o.off ? DS[o.d.getDay()] : 'ma') + '</text><text class="ax" text-anchor="middle" x="' + cx.toFixed(1) + '" y="160">' + o.d.getDate() + '.</text>';
      if (o.r) g += '<rect class="hit" data-hc="day" data-off="' + o.off + '" tabindex="0" role="button" aria-label="' + name(o.off, now).replace('Elmúlt 24 óra', 'Ma') + ': ' + dur(o.r.on_s * 1000) + ' fűtés, ' + o.r.starts + ' indulás" x="' + (cx - bw / 2).toFixed(1) + '" y="0" width="' + bw.toFixed(1) + '" height="164"/>';
    });
    var part = a.some(function (o) { return o.r && o.off && o.r.cov_s < 72000; });
    return '<div class="hcread">Naponta ennyi órát fűtött</div><svg class="hcsvg days" viewBox="0 0 ' + W + ' 164"><path class="gr" d="M2 130H' + (W - 2) + '"/>' + g + '</svg><p class="hcnote">Koppints egy napra a részletekért.' + (part ? ' A halvány napot csak részben mértük.' : '') + '</p>';
  }
  function html(st, days, now) {
    now = now || Date.now(); var t = st.tab || 'day';
    return '<div class="hc"><div class="hctab" role="group" aria-label="Nézet"><button type="button" data-hc="tab" data-v="day" aria-pressed="' + (t === 'day') + '">Egy nap</button><button type="button" data-hc="tab" data-v="days" aria-pressed="' + (t === 'days') + '">Napok</button></div>' + (t === 'day' ? dayHtml(st, now) : daysHtml(st, now, days)) + '</div>';
  }
  // képernyő-koordináta > időpont
  function timeAt(st, svg, cx) { var r = svg.getBoundingClientRect(), v = (cx - r.left) / r.width * W; return Math.round(st.a + Math.max(0, Math.min(1, (v - X0) / (X1 - X0))) * (st.b - st.a)); }
  root.O2BHeatChart = { html: html, span: span, build: build, timeAt: timeAt };
})(typeof window !== 'undefined' ? window : globalThis);
