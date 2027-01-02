/* Hőmérő-grafikonok (F27, a tulaj kérése, 2026.12.29): a hat hőmérő mindegyikéhez egy ablak: mi történt, mi változott,
   és mi várható a következő 12 órában, milyen sávban. Használat: F27Thermo.open({ pink, get, onDevice }).
   A get() friss adatot ad: { now, live: {pink: °C}, stage, rows, fc, wx: [{ms,t,sw}], wins: [{p,a,b}], cook: [{a,b}], demo }.
   rows, fc: thermo_chart() (041_thermo_chart.sql). Előrejelzés: nagy szoba = a kályha-szabályzó hőmérleg-modellje;
   a többi = mérésekből tanult óránkénti becslés. M: hőmérő > 1-12 óra > [együtthatók, [10%, 90%] hiba, átlagos hiba],
   a tools/thermo_fit.py adja (a hibát mindig nem látott napokon mérve); a sorrend ott: X(). */
(function (root) {
  'use strict';
  var H = 3600000, TZ = 'Europe/Budapest';
  var M = {"1":[[[-0.0,0.0,0.0,-0.0,0.0,0.0,0.0,0.0,0.0],[-0.1,0.1],0.07],[[-0.02777,0.08493,0.0219,-0.01373,0.03026,0.00317,0.02333,0.02365,0.00881],[-0.17,0.18],0.134],[[-0.01878,0.09112,0.03058,-0.02266,0.04712,0.00562,0.0391,0.03517,-0.00209],[-0.24,0.23],0.18],[[0.00057,0.07413,0.02858,-0.02425,0.0477,0.00666,0.04003,0.03493,-0.01467],[-0.32,0.25],0.222],[[0.01923,0.07411,0.03398,-0.03189,0.05945,0.00975,0.05161,0.04392,-0.03119],[-0.35,0.32],0.26],[[0.04541,0.06415,0.04585,-0.04443,0.06569,0.01339,0.05807,0.04602,-0.05618],[-0.41,0.35],0.298],[[0.05931,0.06173,0.05407,-0.05311,0.07588,0.01749,0.06879,0.05381,-0.07189],[-0.48,0.43],0.333],[[0.07731,0.06032,0.06378,-0.06243,0.08496,0.0207,0.07981,0.06099,-0.09144],[-0.54,0.48],0.366],[[0.09098,0.05848,0.0728,-0.07192,0.09369,0.02304,0.09197,0.06636,-0.1083],[-0.59,0.52],0.396],[[0.11782,0.0664,0.08028,-0.08151,0.10133,0.02463,0.10657,0.06804,-0.13308],[-0.64,0.58],0.424],[[0.15366,0.0817,0.08601,-0.09066,0.1081,0.02688,0.12241,0.06677,-0.1628],[-0.68,0.62],0.45],[[0.1879,0.1048,0.09011,-0.0993,0.11465,0.02943,0.14093,0.06186,-0.19114],[-0.71,0.65],0.475]],"2":[[[-0.0,0.0,0.0,-0.0,0.0,0.0,0.0,0.0,0.0,-0.0],[-0.1,0.1],0.067],[[-0.05678,0.18358,0.02047,-0.02771,0.03317,0.01081,0.0615,0.09208,0.02973,-0.00074],[-0.16,0.16],0.109],[[-0.08176,0.23865,0.02965,-0.04266,0.05151,0.01774,0.10825,0.13497,0.04623,-0.00246],[-0.22,0.22],0.146],[[-0.10216,0.30175,0.03554,-0.05708,0.06838,0.02503,0.1659,0.16555,0.0617,-0.00507],[-0.27,0.26],0.177],[[-0.12581,0.32338,0.04692,-0.07294,0.08647,0.03428,0.23213,0.19073,0.07525,-0.00775],[-0.31,0.3],0.21],[[-0.14628,0.35389,0.05799,-0.08807,0.10296,0.04455,0.30649,0.20226,0.08616,-0.01093],[-0.37,0.34],0.24],[[-0.16747,0.35626,0.07279,-0.1034,0.12085,0.05761,0.3843,0.20825,0.09703,-0.01368],[-0.43,0.37],0.267],[[-0.18469,0.36348,0.08616,-0.1181,0.13687,0.06983,0.46275,0.20626,0.10636,-0.01667],[-0.47,0.42],0.295],[[-0.25074,0.32863,0.12659,-0.15712,0.15306,0.10332,0.6793,0.27398,0.14812,-0.03438],[-0.51,0.45],0.317],[[-0.27032,0.31516,0.14789,-0.17415,0.16755,0.11897,0.77687,0.26052,0.1583,-0.03848],[-0.58,0.47],0.34],[[-0.29008,0.29014,0.17085,-0.19078,0.18213,0.13556,0.87019,0.24581,0.16895,-0.04197],[-0.63,0.5],0.361],[[-0.30954,0.29448,0.19213,-0.206,0.19411,0.15437,0.96327,0.21668,0.17524,-0.04502],[-0.67,0.51],0.381]],"3":[[[0.10418,0.11501,0.0027,-0.02169,0.04936,0.01233,0.23498,0.3011,0.03729],[-0.45,0.42],0.281],[[0.20728,0.2083,0.00315,-0.04385,0.1011,0.0235,0.6102,0.4769,0.0746],[-0.72,0.69],0.437],[[0.31401,0.26346,0.00564,-0.0667,0.15646,0.03469,1.08703,0.55768,0.11122],[-0.96,0.92],0.565],[[0.41485,0.30606,0.00804,-0.08786,0.20966,0.04597,1.64011,0.51733,0.14438],[-1.13,1.18],0.685],[[0.53166,0.3385,0.02097,-0.08887,0.16876,0.06449,2.49755,0.45684,0.25974],[-1.27,1.33],0.77],[[0.59896,0.39342,0.02231,-0.1027,0.20134,0.07237,3.16569,0.17607,0.28791],[-1.31,1.45],0.837],[[0.64933,0.46055,0.01963,-0.11292,0.22591,0.07652,3.81671,-0.16133,0.31139],[-1.31,1.56],0.881],[[0.69381,0.49953,0.02019,-0.12476,0.24808,0.08279,4.42132,-0.44062,0.33464],[-1.45,1.63],0.927],[[0.72985,0.53091,0.02148,-0.13707,0.26903,0.09426,4.98255,-0.7266,0.35156],[-1.53,1.74],0.964],[[0.77861,0.51646,0.02993,-0.15099,0.28832,0.10768,5.4988,-0.92424,0.37404],[-1.53,1.77],1.008],[[0.82198,0.48964,0.04222,-0.16389,0.3066,0.12338,5.9752,-1.13992,0.3912],[-1.63,1.84],1.037],[[0.87026,0.45105,0.05733,-0.17587,0.32155,0.14087,6.41266,-1.33079,0.4096],[-1.64,1.85],1.067]],"4":[[[0.0,0.0,0.0,-0.0,0.0,-0.0,0.0,0.0,0.0,0.0],[-0.1,0.1],0.038],[[0.07292,0.01612,0.01939,-0.01413,0.00719,-0.0018,0.00916,0.02445,0.00599,0.02805],[-0.1,0.1],0.067],[[0.11708,0.00658,0.02841,-0.02814,0.00977,-0.00161,0.01299,0.05206,0.00325,0.05228],[-0.12,0.14],0.087],[[0.17805,0.05095,0.05188,-0.03986,0.02115,-0.00306,0.0321,0.06355,0.00974,0.07161],[-0.15,0.18],0.104],[[0.21078,0.0659,0.06729,-0.05114,0.02723,-0.00266,0.0459,0.07692,0.01004,0.08585],[-0.17,0.21],0.121],[[0.24192,0.07148,0.08355,-0.06274,0.03375,-0.00189,0.06215,0.08891,0.00925,0.09997],[-0.2,0.23],0.137],[[0.26574,0.07559,0.10484,-0.07442,0.0409,-0.00089,0.08138,0.09928,0.00753,0.1118],[-0.22,0.26],0.152],[[0.2871,0.08657,0.12351,-0.08671,0.04785,1e-05,0.10252,0.10847,0.0049,0.12329],[-0.24,0.29],0.166],[[0.3037,0.11488,0.14027,-0.09919,0.05464,0.00149,0.12489,0.11604,0.0017,0.13301],[-0.26,0.32],0.18],[[0.3183,0.17234,0.15039,-0.11165,0.06081,0.00384,0.14877,0.12154,-0.00199,0.14254],[-0.29,0.34],0.193],[[0.33402,0.22677,0.1584,-0.12456,0.06707,0.00703,0.17336,0.12583,-0.00532,0.15212],[-0.3,0.35],0.206],[[0.35151,0.25509,0.1677,-0.13796,0.07302,0.00945,0.19939,0.12928,-0.00837,0.16229],[-0.33,0.37],0.219]],"12":[[[0.0,0.0,-0.0,-0.0,-0.0,0.0,0.0,-0.0,0.0],[-0.2,0.2],0.121],[[0.0,0.0,-0.0,-0.0,-0.0,0.0,0.0,-0.0,0.0],[-0.2,0.3],0.219],[[0.0,0.0,-0.0,-0.0,-0.0,0.0,0.0,0.0,0.0],[-0.3,0.39],0.293],[[0.0,0.0,-0.0,-0.0,-0.0,0.0,0.0,0.0,0.0],[-0.32,0.4],0.361],[[0.0,0.0,-0.0,-0.0,-0.0,0.0,0.0,0.0,0.0],[-0.4,0.6],0.428],[[0.02905,0.10461,-0.02215,-0.06593,-0.07376,0.05308,0.04378,0.06159,0.09308],[-0.28,0.87],0.482],[[0.02508,0.08771,-0.0195,-0.0823,-0.09695,0.0651,0.03879,0.08988,0.11436],[-0.32,0.87],0.533],[[0.05397,0.06948,-0.01648,-0.08506,-0.08401,0.07221,0.04323,0.09927,0.12276],[-0.36,0.94],0.567],[[0.04137,0.05308,-0.01248,-0.09789,-0.09163,0.07585,0.05212,0.1194,0.12716],[-0.41,1.03],0.586],[[0.0407,0.03467,-0.0069,-0.11077,-0.10309,0.07646,0.06312,0.13511,0.14067],[-0.55,0.59],0.599],[[0.05058,0.02534,-0.00325,-0.12111,-0.11696,0.07996,0.07582,0.14208,0.16156],[-0.56,0.65],0.614],[[0.06028,0.02723,-0.0033,-0.12811,-0.12706,0.08937,0.09194,0.14201,0.17979],[-0.66,0.73],0.633]],"13":[[[0.0,-0.0,-0.0,-0.0,0.0,0.0,-0.0,-0.0,0.0],[0.0,0.0],0.055],[[0.0,-0.0,-0.0,-0.0,0.0,0.0,0.0,-0.0,0.0],[0.0,0.0],0.061],[[0.0,-0.0,-0.0,-0.0,0.0,0.0,-0.0,-0.0,0.0],[0.0,0.0],0.085],[[0.0,-0.0,-0.0,-0.0,0.0,0.0,-0.0,-0.0,0.0],[0.0,0.0],0.089],[[0.0,-0.0,-0.0,-0.0,0.0,0.0,-0.0,-0.0,0.0],[0.0,0.0],0.099],[[0.0,-0.0,-0.0,-0.0,0.0,0.0,-0.0,-0.0,0.0],[0.0,0.0],0.109],[[0.0,-0.0,-0.0,-0.0,0.0,0.0,-0.0,-0.0,0.0],[0.0,0.0],0.119],[[0.0,-0.0,-0.0,-0.0,0.0,0.0,-0.0,0.0,0.0],[0.0,0.0],0.131],[[0.0,-0.0,-0.0,-0.0,0.0,0.0,-0.0,0.0,0.0],[0.0,0.0],0.141],[[0.0,-0.0,-0.0,-0.0,0.0,0.0,-0.0,0.0,0.0],[0.0,0.0],0.153],[[0.0,0.0,-0.0,-0.0,0.0,0.0,-0.0,0.0,0.0],[0.0,0.0],0.159],[[0.0,-0.0,-0.0,-0.0,0.0,0.0,-0.0,0.0,0.0],[0.0,0.0],0.174]]};
  var NB = { '1': ['12'], '12': ['1'], '2': ['1', '3'], '3': ['2'], '4': ['2', '1'], '13': ['1'] };
  var ORDER = ['1', '2', '3', '4', '12', '13'];
  // a szabályzó előrejelzésének mért hibasávja óránként (az éles naplóból 1-5 óra, utána a hosszabb visszamérésből)
  var FCQ = [[-.26, .26], [-.36, .3], [-.43, .3], [-.52, .32], [-.6, .34], [-.62, .37], [-.64, .4], [-.66, .43], [-.68, .46], [-.7, .48], [-.71, .5], [-.72, .52]];
  var S = {
    '1': { n: 'Kis szoba', s: 'Kis szoba', w: ['8'], gas: true, weak: true, d: 'A kanapéágy fölött, kb. 1,2 m magasan mér. Itt a gázkonvektor fűt.' },
    '2': { n: 'Nagy szoba', s: 'Nagy szoba', w: ['9', '10'], stove: true, d: 'Ezt a hőfokot tartja a kályha-szabályzó. A kályha hője 3-6 óra késéssel érkezik.' },
    '3': { n: 'Kályha mögött', s: 'Kályha', w: [], stove: true, d: 'A kályha „töltöttségi szintje”: 27° alatt lemerült, 30° fölött van benne tartalék hő.' },
    '4': { n: 'Fürdő', s: 'Fürdő', w: [], stove: true, d: 'A kályha felőli fal melegíti, ezért lassan követi a nagy szobát.' },
    '12': { n: 'Kis szoba, polc', s: 'Polc', w: ['8'], gas: true, weak: true, d: '2,4 m magasan, a gázkonvektor fölött: elsőként mutatja, ha feltekerik a gázt. Melegebb, mint lent.' },
    '13': { n: 'Konyha', s: 'Konyha', w: ['7'], cook: true, weak: true, d: 'A hűtő fölött, 2 m magasan. Csak egész fokot jelent.' }
  };
  var WN = { '7': 'konyhaablak', '8': 'kis szobai ablak', '9': 'bal utcai ablak', '10': 'jobb utcai ablak' };
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function f1(v) { return (Math.round(v * 10) / 10).toFixed(1).replace('.', ',').replace('-', '\u2212'); }
  function sg(v) { var r = Math.round(v * 10) / 10; return r === 0 ? '0,0' : (r > 0 ? '+' : '') + f1(r); }
  var DF = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  function bp(ms) { var o = {}; DF.formatToParts(ms).forEach(function (p) { o[p.type] = p.value; }); return { d: o.year + '-' + o.month + '-' + o.day, h: +o.hour % 24, m: +o.minute, hm: String(+o.hour % 24).padStart(2, '0') + ':' + o.minute }; }
  function when(ms, now) { var a = bp(ms); return (a.d === bp(now).d ? '' : a.d === bp(now - 24 * H).d ? 'tegnap ' : a.d === bp(now + 24 * H).d ? 'holnap ' : a.d.slice(5).replace('-', '.') + '. ') + a.hm; }
  function mean(a) { return a.reduce(function (s, x) { return s + x; }, 0) / a.length; }

  // ---- számolás ------------------------------------------------------------------------------------------
  function series(D, p) {
    var out = [];
    (D.rows || []).forEach(function (r) { var t = Date.parse(r.t); if (typeof r[p] === 'number' && t <= D.now) out.push([t, r[p]]); });
    if (D.live && D.live[p] != null) out.push([D.now, D.live[p]]);
    return out;
  }
  function at(s, ms) { var v = null; for (var i = 0; i < s.length && s[i][0] <= ms + 1000; i++) v = s[i]; return v && ms - v[0] < 5 * H ? v[1] : null; }
  function lerp(a, h) { var i = Math.max(0, Math.min(a.length - 1, Math.floor(h))), j = Math.min(a.length - 1, i + 1); return a[i] + (a[j] - a[i]) * Math.max(0, Math.min(1, h - i)); }
  // a tulaj időzítője a 3. fokozatot 4, 8, 12, 16, 20, 22 és 23:59 órakor lekapcsolja: addig hány óra?
  function timerH(now) { var b = bp(now), x = b.h + b.m / 60, T = [4, 8, 12, 16, 20, 22, 23.98, 28]; for (var i = 0; i < T.length; i++) if (T[i] > x + .02) return T[i] - x; return 4; }
  // várható visszavételek [hány óra múlva, melyik fokozatra]: a 3-asat a tulaj időzítője, a 2-esnél többet a szabályzó
  // veszi vissza 1-esre, a kézi bekapcsolás utáni 4 órás türelem leteltével (ha addigra a szoba a célsávban van)
  function plan(D, stage) {
    var out = [], hand = 0;
    if (stage === 3) out.push([timerH(D.now), 2]);
    if (stage >= 2) { (D.rows || []).forEach(function (r) { if (r.h === 'on') hand = Date.parse(r.t); }); var k = hand ? Math.max(.5, 4 - (D.now - hand) / H) : 1; if (out.length && k <= out[0][0]) out = []; out.push([k, 1]); }
    return out;
  }
  function stageAt(D, stage, h) { plan(D, stage).forEach(function (q) { if (h >= q[0]) stage = Math.min(stage, q[1]); }); return stage; }
  function kwAt(D, stage, h) { return stageAt(D, stage, h) * 1.04; }
  function predict(D, p, stage) {
    var s = series(D, p), y0 = s.length ? s[s.length - 1][1] : null;
    if (y0 == null || D.now - s[s.length - 1][0] > 5 * H) return null;
    var line = [y0], q, src = 'm', h;
    if (p === '2' && D.fc && D.fc.off && D.fc.three && D.now - Date.parse(D.fc.t) < 2 * H) {
      // a fokozatok hatása összeadódik: 1 kW hatása = (3-as - KI) / 3; a 3. fokozat az időzítő után már nem fűt
      var off = [NaN].concat(D.fc.off), th = [NaN].concat(D.fc.three), age = (D.now - Date.parse(D.fc.t)) / H, dr = plan(D, stage);
      off[0] = th[0] = 2 * off[1] - off[2]; th[0] = off[0];
      var eff = off.map(function (o, i) { return (th[i] - o) / 3; }), d0 = y0 - lerp(off, age);
      for (h = 1; h <= 12; h++) {
        var tail = off[12] + (off[12] - off[11]) * Math.max(0, h + age - 12), base = h + age <= 12 ? lerp(off, h + age) : tail;
        var v = base + stage * lerp(eff, h);
        dr.reduce(function (from, q) { if (h > q[0]) v -= (from - q[1]) * lerp(eff, h - q[0]); return q[1]; }, stage);
        line.push(v + d0 * Math.pow(.8, h));
      }
      q = FCQ; src = 'fc';
    } else {
      if (!M || !M[p]) return null;
      var last24 = s.filter(function (x) { return x[0] > D.now - 24 * H; }).map(function (x) { return x[1]; }), y3 = at(s, D.now - 3 * H);
      var pw = (D.rows || []).filter(function (r) { return Date.parse(r.t) > D.now - 6 * H && typeof r.w === 'number'; }).map(function (r) { return Math.min(3.2, r.w / 1000); });
      var wx = D.wx && D.wx.length ? D.wx : [{ ms: D.now, t: 5, sw: 0 }], fw = function (x) { return wx.reduce(function (a, b) { return Math.abs(b.ms - x) < Math.abs(a.ms - x) ? b : a; }); };
      var raw = [0], sumT = 0, sumS = 0, sumK = 0;
      for (h = 1; h <= 12; h++) {
        var o = fw(D.now + h * H), K = [], c = M[p][h - 1][0];
        sumT += o.t; sumS += o.sw || 0;
        for (var j = 0; j < 4; j++) K.push(kwAt(D, stage, h - 1 + j / 4)); sumK += mean(K);
        var f = [1, y3 == null ? 0 : y0 - y3, last24.length ? y0 - mean(last24) : 0, y0 - 21, (sumT / h - y0) / 10, sumS / h / 100, sumK / h, pw.length ? mean(pw) : 0];
        NB[p].forEach(function (n) { var b = at(series(D, n), D.now); f.push(b == null ? 0 : b - y0); });
        raw.push(f.reduce(function (a, x, i) { return a + x * (c[i] || 0); }, 0));
      }
      for (h = 1; h <= 12; h++) line.push(y0 + (h < 12 ? (raw[h - 1] + 2 * raw[h] + raw[h + 1]) / 4 : raw[h]));
      q = M[p].map(function (x) { return x[1]; });
    }
    var min = p === '13' ? .5 : .1, lo = [y0], hi = [y0], a = 0, b = 0;
    for (h = 1; h <= 12; h++) { a = Math.min(a, q[h - 1][0], -min); b = Math.max(b, q[h - 1][1], min); lo.push(line[h] + a); hi.push(line[h] + b); }
    return { line: line, lo: lo, hi: hi, src: src };
  }
  var CAP = Date.now() < Date.UTC(2027, 0, 5, 9) ? 23.5 : 23;   // 01.05. 10:00-ig a mostani vendégnek 23,5 (stove/index.ts WARM_STAY)
  function analyze(D, p) {
    var s = series(D, p), now = D.now, cur = s.length ? s[s.length - 1][1] : null, st = D.stage || 0;
    var A = { p: p, s: s, cur: cur, now: now, stage: st, P: predict(D, p, st), plan: plan(D, st), alt: null, cap: null };
    if (S[p].stove && A.P) { var o = st > 0 ? 0 : 1, x = predict(D, p, o); if (x) A.alt = { line: x.line, txt: st > 0 ? 'ha most kikapcsolná valaki' : 'ha 1-es fokozaton menne' }; }
    // 23 °C-nál a szabályzó visszaveszi a kályhát: afölé nem rajzolunk jóslatot (ami már fölötte van, az marad)
    if (p === '2' && A.P && st > 0 && cur < CAP) A.P.line.forEach(function (v, i) { if (v > CAP) { if (A.cap == null) A.cap = i; A.P.line[i] = CAP; A.P.hi[i] = CAP + .3; A.P.lo[i] = Math.min(A.P.lo[i], CAP - .3); } });
    var y3 = at(s, now - 3 * H); A.d3 = cur != null && y3 != null ? cur - y3 : null;
    var d = s.filter(function (x) { return x[0] > now - 24 * H; }); A.lo = d.length ? Math.min.apply(null, d.map(function (x) { return x[1]; })) : null; A.hi = d.length ? Math.max.apply(null, d.map(function (x) { return x[1]; })) : null;
    // célsáv (csak a nagy szoba): múlt a naplóból, jövő a mostani eltolással
    var R = D.rows || [], L = R[R.length - 1]; A.band = [];
    if (p === '2') {
      R.forEach(function (r) { if (r.v && r.b) A.band.push([Date.parse(r.t), r.b[0], r.b[1]]); });
      if (L && L.v && L.b) { var bs = function (ms) { var h = bp(ms).h; return h >= 22 || h < 6 ? 20 : 21; }, of = L.b[0] - bs(Date.parse(L.t)); for (var m = now; m <= now + 12 * H; m += H / 4) { var z = bs(m) + of; A.band.push([m, z, z + .5]); } }
    }
    // mi történt
    var E = [], prev = null, gl = 0;
    R.forEach(function (r) {
      var t = Date.parse(r.t);
      if (prev && typeof r.s === 'number' && typeof prev.s === 'number' && r.s !== prev.s) {
        var th = bp(t), x = th.h + th.m / 60, tm = prev.s === 3 && r.s === 2 && [4, 8, 12, 16, 20, 22, 0].some(function (q) { return x >= q && x < q + .6; });
        // a tulaj szabálya (2026.12.29): ami nem időzítő és nem a szabályzó, az alapból a vendég
        var who = tm ? 'időzítő' : !r.h && prev.a && prev.a !== 'none' ? 'szabályzó' : r.v ? 'a vendég' : 'kézzel';
        if (S[p].stove) E.push({ k: 'stove', t: t, up: r.s > prev.s, txt: r.s === 0 ? 'Kályha KI' : 'Kályha ' + (prev.s === 0 ? 'BE, ' : '') + r.s + '-es fokozat', who: who });
      }
      if (r.g) { if (S[p].gas && prev && !prev.g && t - gl > 3 * H) E.push({ k: 'gas', t: t, up: true, txt: 'Feltekerték a gázkonvektort', who: 'a polci hőmérőből látszik' }); gl = t; }
      prev = r;
    });
    A.wins = (D.wins || []).filter(function (w) { return S[p].w.indexOf(w.p) >= 0; });
    A.wins.forEach(function (w) { var min = Math.round(((w.b || now) - w.a) / 60000); if (min >= 5) E.push({ k: 'win', t: w.a, txt: 'Nyitva: ' + WN[w.p], who: w.b ? min + ' perc' : min + ' perce, még nyitva' }); });
    if (S[p].cook) (D.cook || []).forEach(function (c) { E.push({ k: 'cook', t: c.a, up: true, txt: 'Főztek', who: Math.round((c.b - c.a) / 60000) + ' perc' }); });
    E.sort(function (a, b) { return b.t - a.t; });
    E.forEach(function (e) { var a = at(s, e.t), end = Math.min(now, e.t + 4 * H), b = at(s, end); if (a != null && b != null && now - e.t > H) { e.eff = b - a; e.eh = Math.round((end - e.t) / H); } });
    A.ev = E; return A;
  }
  function story(A) {
    var P = A.P, p = A.p, out = [];
    if (!P) return ['Most nincs elég friss mérés az előrejelzéshez.'];
    var rng = function (h) { return f1(P.lo[h]) + ' és ' + f1(P.hi[h]) + '°'; }, d = P.line[6] - A.cur;
    out.push('<b>' + when(A.now + 6 * H, A.now) + ' körül kb. ' + f1(P.line[6]) + '°</b> (10-ből 8-szor ' + rng(6) + ' közé esik). ' + (Math.abs(d) < .15 ? 'Nagyjából marad, ahol van.' : d > 0 ? 'Melegszik.' : 'Hűl.'));
    if (p === '2' || p === '3') {
      A.plan.forEach(function (q) { out.push(q[1] === 2 ? 'A 3. fokozatot ' + when(A.now + q[0] * H, A.now) + '-kor kikapcsolja a tulaj időzítője.' : when(A.now + q[0] * H, A.now) + ' után a szabályzó várhatóan visszaveszi 1-esre.'); });
      if (A.plan.length) out.push('Az előrejelzés ezekkel a visszavételekkel számol.');
      if (A.cap != null) out.push('<b>' + when(A.now + A.cap * H, A.now) + ' körül elérné a ' + String(CAP).replace('.', ',') + '°-os plafont</b>: ott a szabályzó magától visszaveszi a kályhát.');
    }
    if (p === '2') { var lo = Math.min.apply(null, P.line); if (lo < 20.05) out.push('20° közelébe hűlne: ha vendég van bent, a szabályzó előtte bekapcsolja az 1-es fokozatot.'); if (A.stage === 0) out.push('Az előrejelzés kikapcsolt kályhával számol; ha a szabályzó közben bekapcsol, melegebb lesz.'); }
    if (p === '3') { var e = P.line.findIndex(function (v, i) { return i && v < 27; }); if (A.cur >= 27 && e > 0) out.push('<b>' + when(A.now + e * H, A.now) + ' körül merül le</b> (27° alá).'); else if (A.cur < 27) out.push(A.stage ? 'Most tölt fel: a szoba 3-6 órával később érzi meg.' : 'Lemerült, tartalék hő alig van benne.'); }
    if (S[p].weak) out.push(p === '13' ? 'Ez a hőmérő csak egész fokot küld, ezért itt a becslés durva.' : 'Itt a gázkonvektor gombja dönt, azt pedig előre nem látjuk: ha tekernek rajta, a becslés elromlik.');
    return out;
  }

  // ---- rajz ----------------------------------------------------------------------------------------------
  function chart(A, D, W, back) {
    var phone = W < 480, HT = phone ? 254 : 288, L = 34, R = 10, T = 30, BT = 20, a = A.now - back * H, b = A.now + 12 * H;
    var lanes = (S[A.p].stove ? 1 : 0) + (S[A.p].gas ? 1 : 0) + (S[A.p].w.length ? 1 : 0), LH = 15, lab = '', plotB = HT - BT;
    var X = function (t) { return L + (t - a) / (b - a) * (W - L - R); };
    var s = A.s.filter(function (x) { return x[0] >= a; }), vals = s.map(function (x) { return x[1]; });
    if (A.P) vals = vals.concat(A.P.lo, A.P.hi); if (A.alt) vals = vals.concat(A.alt.line);
    var bd = A.band.filter(function (x) { return x[0] >= a; }); bd.forEach(function (x) { vals.push(x[1], x[2]); });
    if (!vals.length) return { html: '<p class="th-none">Még nincs mérés ebből a hőmérőből.</p>' };
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), mid = (lo + hi) / 2, sp = Math.max(2, hi - lo) * 1.12; lo = mid - sp / 2; hi = mid + sp / 2;
    var Y = function (v) { return T + (hi - v) / (hi - lo) * (plotB - T); }, n = function (v) { return v.toFixed(1); }, o = '';
    var pth = function (q) { return q.map(function (x, i) { return (i ? 'L' : 'M') + n(X(x[0])) + ' ' + n(Y(x[1])); }).join(''); };
    var step = sp > 9 ? 2 : sp > 3.4 ? 1 : .5;
    o += '<rect x="' + n(X(A.now)) + '" y="' + T + '" width="' + n(X(b) - X(A.now)) + '" height="' + (plotB - T) + '" fill="#f3f6fc"/>';
    for (var v = Math.ceil(lo / step) * step; v <= hi; v += step) o += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + n(Y(v)) + '" y2="' + n(Y(v)) + '" stroke="#e3e7ef"/><text x="' + (L - 5) + '" y="' + n(Y(v) + 3.5) + '" text-anchor="end">' + (step < 1 ? f1(v) : Math.round(v)) + '°</text>';
    var tick = (back + 12) > 40 ? 12 : phone || back > 20 ? 6 : 3, e0 = Math.ceil(a / H) * H;
    for (var t = e0; t <= b; t += H) { var hh = bp(t).h; if (hh % tick) continue; o += '<line x1="' + n(X(t)) + '" x2="' + n(X(t)) + '" y1="' + T + '" y2="' + plotB + '" stroke="' + (hh ? '#eef0f5' : '#cfd5e2') + '"/>'; if (X(t) > L + 8 && X(t) < W - R - 10) o += '<text x="' + n(X(t)) + '" y="' + (HT - 5) + '" text-anchor="middle">' + (hh ? hh + ':00' : 'éjfél') + '</text>'; }
    if (bd.length) { var seg = [[bd[0]]]; for (var i = 1; i < bd.length; i++) { if (bd[i][0] - bd[i - 1][0] > 2 * H) seg.push([]); seg[seg.length - 1].push(bd[i]); }
      seg.forEach(function (g) { var u = [], d = []; g.forEach(function (x, i) { if (i) { u.push([x[0], g[i - 1][2]]); d.push([x[0], g[i - 1][1]]); } u.push([x[0], x[2]]); d.push([x[0], x[1]]); }); o += '<path class="th-band" d="' + pth(u) + pth(d.reverse()).replace('M', 'L') + 'Z" fill="#3aa655" fill-opacity=".2"/>'; }); }
    if (A.p === '3') [[27, 'lemerült alatta'], [30, 'tele fölötte']].forEach(function (g) { if (g[0] > lo && g[0] < hi) o += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + n(Y(g[0])) + '" y2="' + n(Y(g[0])) + '" stroke="#3aa655" stroke-dasharray="2 4"/>', lab += '<text x="' + (L + 4) + '" y="' + n(Y(g[0]) - 4) + '" class="th-g">' + g[1] + '</text>'; });
    if (A.p === '2' && hi > CAP) o += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + n(Y(CAP)) + '" y2="' + n(Y(CAP)) + '" stroke="#c4361f" stroke-dasharray="2 4"/>', lab += '<text x="' + (L + 4) + '" y="' + n(Y(CAP) - 4) + '" class="th-r">' + String(CAP).replace('.', ',') + '° plafon</text>';
    var fut = function (l) { return l.map(function (x, h) { return [A.now + h * H, x]; }); };
    if (A.P) o += '<path d="' + pth(fut(A.P.hi)) + pth(fut(A.P.lo).reverse()).replace('M', 'L') + 'Z" fill="#257de0" fill-opacity=".17"/>';
    if (A.alt) o += '<path d="' + pth(fut(A.alt.line)) + '" fill="none" stroke="#6b7280" stroke-width="1.6" stroke-dasharray="1.5 4" stroke-linecap="round"/>';
    if (s.length) { var g = [[s[0]]]; for (i = 1; i < s.length; i++) { if (s[i][0] - s[i - 1][0] > 3 * H) g.push([]); g[g.length - 1].push(s[i]); } o += g.map(function (q) { return '<path d="' + pth(q) + '" fill="none" stroke="#257de0" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>'; }).join(''); }
    if (A.P) o += '<path class="th-fc" d="' + pth(fut(A.P.line)) + '" fill="none" stroke="#257de0" stroke-width="2.4" stroke-dasharray="6 5" stroke-linecap="round"/>';
    o += '<line x1="' + n(X(A.now)) + '" x2="' + n(X(A.now)) + '" y1="' + (T - 8) + '" y2="' + plotB + '" stroke="#1e2a44" stroke-width="3"/>';
    // "most" + óra a vonal tetején (a tulaj, 2027.01.02: minden időtengelyes ábrán)
    var nx = Math.max(L + 40, Math.min(W - R - 40, X(A.now)));
    o += '<g class="th-most"><rect x="' + n(nx - 40) + '" y="1" width="80" height="21" rx="7" fill="#1e2a44"/><text x="' + n(nx) + '" y="16" text-anchor="middle">most ' + bp(A.now).hm + '</text></g>';
    if (A.cur != null) o += '<circle cx="' + n(X(A.now)) + '" cy="' + n(Y(A.cur)) + '" r="5" fill="#257de0" stroke="#fff" stroke-width="2"/>';
    A.ev.forEach(function (e) { var y = at(A.s, e.t); if (e.t < a || y == null || e.k === 'win') return; o += '<circle cx="' + n(X(e.t)) + '" cy="' + n(Y(y)) + '" r="4" fill="' + ({ stove: '#f47230', gas: '#6a4ce2', cook: '#f47230' }[e.k]) + '" stroke="#fff" stroke-width="1.5"/>'; });
    o += lab;
    o += '<g class="th-cur" style="display:none"><line y1="' + T + '" y2="' + plotB + '" stroke="#1e2a44" stroke-dasharray="3 3"/><circle r="4.5" fill="#fff" stroke="#1e2a44" stroke-width="2"/></g>';
    var svg = '<svg class="th-svg" width="' + W + '" height="' + HT + '" viewBox="0 0 ' + W + ' ' + HT + '" role="img" aria-label="' + esc(S[A.p].n) + ': az elmúlt ' + back + ' óra és a következő 12 óra">' + o + '</svg>';
    // sávok a grafikon alatt, ugyanazon az időtengelyen
    var row = function (name, inner) { return '<div class="th-lane"><span>' + name + '</span><svg width="' + W + '" height="' + LH + '" aria-hidden="true"><rect x="' + L + '" y="2" width="' + (W - L - R) + '" height="' + (LH - 4) + '" rx="3" fill="#eef1f6"/>' + inner + '<line x1="' + n(X(A.now)) + '" x2="' + n(X(A.now)) + '" y1="0" y2="' + LH + '" stroke="#1e2a44" stroke-width="3"/></svg></div>'; };
    var bar = function (x0, x1, c, op) { x0 = Math.max(a, x0); x1 = Math.min(b, x1); return x1 <= x0 ? '' : '<rect x="' + n(X(x0)) + '" y="2" width="' + Math.max(2, X(x1) - X(x0)).toFixed(1) + '" height="' + (LH - 4) + '" fill="' + c + '" fill-opacity="' + op + '"/>'; };
    var RW = D.rows || [], runs = function (f) { var x = ''; RW.forEach(function (r, i) { var c = f(r), t0 = Date.parse(r.t); if (c) x += bar(t0, Math.min(A.now, i + 1 < RW.length ? Math.min(Date.parse(RW[i + 1].t), t0 + 5 * H) : A.now), c[0], c[1]); }); return x; };
    var la = '';
    if (S[A.p].stove) { var fu = '', kt = A.now, ks = A.stage; if (ks) { A.plan.concat([[12, 0]]).forEach(function (q) { fu += bar(kt, A.now + q[0] * H, '#f47230', [0, .16, .3, .45][ks]); kt = A.now + q[0] * H; ks = q[1]; }); } la += row('Kályha: halvány 1-es, telt 3-as fokozat', runs(function (r) { return r.s > 0 ? ['#f47230', [0, .35, .65, 1][r.s]] : null; }) + fu); }
    if (S[A.p].gas) la += row('Gázkonvektor feltekerve (becslés)', runs(function (r) { return r.g ? ['#6a4ce2', .8] : null; }));
    if (S[A.p].w.length) la += row('Ablak nyitva', A.wins.map(function (w) { return bar(w.a, w.b || A.now, '#0f8f8a', 1); }).join(''));
    return { html: svg + la, X: X, Y: Y, a: a, b: b, W: W, L: L, R: R };
  }

  var CSS = '.th-ov{position:fixed;inset:0;z-index:8500;display:flex;align-items:center;justify-content:center;padding:14px;background:rgba(20,28,48,.5)}' +
    '.th-card{position:relative;box-sizing:border-box;width:100%;max-width:760px;max-height:100%;overflow:auto;overscroll-behavior:contain;background:#fff;border:3px solid #1e2a44;border-radius:20px;box-shadow:0 6px 0 #1e2a44;font:700 14px/1.4 Nunito,system-ui,sans-serif;color:#1e2a44}.th-card *{box-sizing:border-box}' +
    '.th-hd{position:sticky;top:0;z-index:4;background:#fff;border-bottom:2px solid #e6dcc6;padding:10px 12px 8px}.th-top{display:flex;align-items:center;gap:10px}.th-top h2{flex:1;min-width:0;margin:0;font:400 20px/1.15 "Quest Display","Lilita One","Baloo 2",sans-serif}' +
    '.th-now{font:400 28px/1 "Quest Display","Lilita One","Baloo 2",sans-serif;white-space:nowrap}.th-x{flex:none;width:44px;height:44px;padding:0;border-radius:50%;border:2.5px solid #1e2a44;background:#fff;color:#1e2a44;font:900 17px Nunito,sans-serif;cursor:pointer}' +
    '.th-tabs{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:5px;margin-top:8px}.th-tabs button,.th-rg button{border:2px solid #1e2a44;border-radius:10px;background:#fff;color:#1e2a44;font:800 12px/1.15 Nunito,sans-serif;padding:5px 2px;min-height:40px;cursor:pointer}.th-tabs b{display:block;font-size:13px}.th-tabs button[aria-pressed=true],.th-rg button[aria-pressed=true]{background:#1e2a44;color:#fff}' +
    '.th-card button:focus-visible{outline:3px solid #257de0;outline-offset:2px}' +
    '.th-b{padding:10px 12px 14px}.th-k{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.th-k div{min-width:0}.th-k small{display:block;font-weight:700;font-size:12px;color:#5b6478}.th-k strong{font:400 18px/1.2 "Quest Display","Lilita One","Baloo 2",sans-serif}' +
    '.th-bar{display:flex;align-items:center;gap:8px;margin:10px 0 4px}.th-read{flex:1;min-width:0;font-size:13px;min-height:37px;display:flex;align-items:center}.th-rg{display:flex;gap:4px}.th-rg button{min-width:46px;padding:5px 6px}' +
    '.th-svg{display:block;touch-action:pan-y;cursor:crosshair}.th-svg text{font:700 11px Nunito,sans-serif;fill:#5b6478}.th-svg .th-most text{font-size:13px;font-weight:900;fill:#fff}.th-svg .th-g,.th-svg .th-r{fill:#23703a;paint-order:stroke;stroke:#fff;stroke-width:4px;stroke-linejoin:round}.th-svg .th-r{fill:#b02f1a}' +
    '.th-lane{margin-top:5px}.th-lane span{display:block;font-size:11.5px;color:#5b6478;padding-left:34px;line-height:1.3}.th-lane svg{display:block}' +
    '.th-lg{display:flex;flex-wrap:wrap;gap:3px 14px;margin:10px 0 0;font-size:12px;color:#45507a}.th-lg i{display:inline-block;width:20px;height:0;border-top:3px solid #257de0;vertical-align:middle;margin-right:5px}.th-lg .d{border-top-style:dashed}.th-lg .r{height:10px;border:0;background:#257de02b}.th-lg .g{height:10px;border:0;background:#3aa65533}.th-lg .o{border-top:3px dotted #6b7280}' +
    '.th-card h3{margin:16px 0 4px;font:400 15px/1.2 "Quest Display","Lilita One","Baloo 2",sans-serif}.th-st{margin:0;padding:9px 11px;border-radius:12px;background:#eaf5ff}.th-st p{margin:0 0 4px}.th-st p:last-child{margin:0}' +
    '.th-ev{list-style:none;margin:0;padding:0}.th-ev li{display:grid;grid-template-columns:92px minmax(0,1fr) auto;gap:8px;align-items:baseline;padding:5px 0;border-bottom:1px solid #eceff5}.th-ev time{font-size:12.5px;color:#5b6478}.th-ev small{display:block;font-weight:600;font-size:12px;color:#5b6478}.th-ev em{font-style:normal;text-align:right;font-size:13px;white-space:nowrap}' +
    '.th-ft{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;margin-top:14px;font-size:12.5px;color:#5b6478}.th-ft p{flex:1 1 240px;margin:0}.th-ft button{border:2px solid #1e2a44;border-radius:10px;background:#fff;color:#1e2a44;font:800 13px Nunito,sans-serif;padding:8px 12px;min-height:44px;cursor:pointer}.th-none{padding:30px 0;text-align:center}' +
    '@media (max-width:520px){.th-ov{padding:0;align-items:flex-end}.th-card{border-radius:20px 20px 0 0;border-width:3px 0 0;box-shadow:none;max-height:94%;padding-bottom:env(safe-area-inset-bottom)}.th-tabs button{font-size:11px;min-height:44px}.th-ev li{grid-template-columns:78px minmax(0,1fr) auto}.th-rg button{min-height:44px;min-width:44px}}@media (max-width:350px){.th-tabs{gap:3px}.th-tabs button{font-size:10.5px;letter-spacing:-.2px;padding:5px 0}.th-tabs b{font-size:12px}}';

  function open(o) {
    if (!document.getElementById('th-css')) { var st = document.createElement('style'); st.id = 'th-css'; st.textContent = CSS; document.head.appendChild(st); }
    var pink = o.pink, back = root.innerWidth < 520 ? 12 : 24, A, D, C, from = document.activeElement, W0 = 0, readAt = 0;
    var ov = document.createElement('div'); ov.className = 'th-ov';
    ov.innerHTML = '<div class="th-card" role="dialog" aria-modal="true" aria-label="Hőmérő-grafikon"><div class="th-hd"></div><div class="th-b"></div></div>';
    var card = ov.firstChild, hd = card.firstChild, bd = card.lastChild;
    function sum() { return A.P ? 'Koppints vagy húzd az ujjad a grafikonon.' : 'Előrejelzés most nincs.'; }
    function draw() {
      D = o.get(); A = analyze(D, pink); var I = S[pink], P = A.P;
      hd.innerHTML = '<div class="th-top"><h2>' + esc(I.n) + '</h2><span class="th-now">' + (A.cur == null ? '--' : f1(A.cur) + '°') + '</span><button class="th-x" type="button" aria-label="Bezárás: hőmérő-grafikon">✕</button></div>' +
        '<div class="th-tabs" role="group" aria-label="Hőmérő választása">' + ORDER.map(function (p) { var s = series(D, p), v = s.length ? s[s.length - 1][1] : null; return '<button type="button" data-p="' + p + '" aria-pressed="' + (p === pink) + '">' + S[p].s + '<b>' + (v == null ? '--' : f1(v) + '°') + '</b></button>'; }).join('') + '</div>';
      C = null; W0 = bd.clientWidth - 24; C = chart(A, D, W0, back);
      var ev = A.ev.filter(function (e) { return e.t > A.now - Math.max(24, back) * H; }).slice(0, 7);
      bd.innerHTML = (D.demo ? '<p class="th-demo" style="margin:0 0 8px;font-size:12.5px;color:#9a3412">Demó: kitalált adat. Belépve a lakás valódi mérései látszanak.</p>' : (D.rows || []).length ? '' : '<p class="th-demo" role="status" style="margin:0 0 8px;font-size:12.5px;color:#9a3412">' + (D.err ? 'Az előzményt most nem sikerült betölteni, egy perc múlva újra próbálom.' : 'Előzmény betöltése...') + '</p>') +
        '<div class="th-k"><div><small>Elmúlt 3 óra</small><strong>' + (A.d3 == null ? '--' : sg(A.d3) + '°') + '</strong></div><div><small>24 óra alatt</small><strong>' + (A.lo == null ? '--' : f1(A.lo) + '-' + f1(A.hi) + '°') + '</strong></div><div><small>6 óra múlva kb.</small><strong>' + (P ? f1(P.line[6]) + '°' : '--') + '</strong></div></div>' +
        '<div class="th-bar"><div class="th-read" aria-live="polite">' + sum() + '</div><div class="th-rg" role="group" aria-label="Visszatekintés">' + [12, 24, 48].map(function (h) { return '<button type="button" data-h="' + h + '" aria-pressed="' + (h === back) + '">' + h + ' ó</button>'; }).join('') + '</div></div>' +
        '<div class="th-ch">' + C.html + '</div>' +
        '<div class="th-lg"><span><i></i>mért</span>' + (P ? '<span><i class="d"></i>várható</span><span><i class="r"></i>várható sáv</span>' : '') + (A.band.length ? '<span><i class="g"></i>célsáv</span>' : '') + (A.alt ? '<span><i class="o"></i>' + A.alt.txt + '</span>' : '') + '</div>' +
        '<h3>Mi várható?</h3><div class="th-st">' + story(A).map(function (x) { return '<p>' + x + '</p>'; }).join('') + '</div>' +
        '<h3>Mi történt?</h3>' + (ev.length ? '<ul class="th-ev">' + ev.map(function (e) { return '<li><time>' + when(e.t, A.now) + '</time><span>' + esc(e.txt) + '<small>' + esc(e.who) + '</small></span><em>' + (e.eff == null ? (A.now - e.t <= H ? 'most hat' : '') : sg(e.eff) + '° ' + e.eh + ' óra alatt') + '</em></li>'; }).join('') + '</ul>' : '<p style="margin:0">Az elmúlt napban semmi olyat nem láttunk, ami ezt a hőmérőt mozgatná.</p>') +
        '<div class="th-ft"><p>' + esc(I.d) + '</p>' + (o.onDevice ? '<button type="button" data-dev>Eszköz adatai</button>' : '') + '</div>';
      hd.querySelector('.th-x').addEventListener('click', close);
    }
    function read(e) {
      if (!C || !C.X || !e.target.closest) return; var svg = bd.querySelector('.th-svg'); if (!svg) return;
      var r = svg.getBoundingClientRect(), t = Math.max(C.a, Math.min(C.b, C.a + (e.clientX - r.left - C.L) / (C.W - C.L - C.R) * (C.b - C.a)));
      var v, txt, h = (t - A.now) / H;
      if (h <= 0) { v = at(A.s, t); if (v == null) return; txt = '<span><b>' + when(t, A.now) + ' · ' + f1(v) + '°</b> mért</span>'; }
      else { if (!A.P) return; v = lerp(A.P.line, h); txt = '<span><b>' + when(t, A.now) + ' · kb. ' + f1(v) + '°</b> várható, ' + f1(lerp(A.P.lo, h)) + ' és ' + f1(lerp(A.P.hi, h)) + '° között</span>'; }
      readAt = Date.now(); var g = svg.querySelector('.th-cur'), x = C.X(t); g.style.display = ''; g.firstChild.setAttribute('x1', x); g.firstChild.setAttribute('x2', x); g.lastChild.setAttribute('cx', x); g.lastChild.setAttribute('cy', C.Y(v));
      bd.querySelector('.th-read').innerHTML = txt;
    }
    function go(p) { pink = p; draw(); card.scrollTop = 0; var b = hd.querySelector('[data-p="' + p + '"]'); if (b) b.focus({ preventScroll: true }); }
    function key(e) {
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); go(ORDER[(ORDER.indexOf(pink) + (e.key === 'ArrowRight' ? 1 : 5)) % 6]); }
      else if (e.key === 'Tab') { var f = card.querySelectorAll('button'), a = f[0], z = f[f.length - 1]; if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); } }
    }
    function size() { if (Math.abs(bd.clientWidth - 24 - W0) > 2) draw(); }
    var timer = setInterval(function () { if (!document.hidden && Date.now() - readAt > 45000) { var y = card.scrollTop, f = document.activeElement, q = f && card.contains(f) ? (f.dataset.p ? '[data-p="' + f.dataset.p + '"]' : f.dataset.h ? '[data-h="' + f.dataset.h + '"]' : f.dataset.dev != null ? '[data-dev]' : '.th-x') : null; draw(); card.scrollTop = y; if (q) { f = card.querySelector(q); if (f) f.focus({ preventScroll: true }); } } }, 60000);
    function close() { clearInterval(timer); ov.remove(); document.removeEventListener('keydown', key, true); root.removeEventListener('resize', size); if (from && from.isConnected && from.focus) from.focus({ preventScroll: true }); if (api === root.F27Thermo.cur) root.F27Thermo.cur = null; }
    ov.addEventListener('click', function (e) {
      if (e.target === ov) return close(); var b = e.target.closest('button'); if (!b) return;
      if (b.dataset.p) go(b.dataset.p);
      else if (b.dataset.h) { back = +b.dataset.h; var y = card.scrollTop; draw(); card.scrollTop = y; bd.querySelector('[data-h="' + back + '"]').focus({ preventScroll: true }); }
      else if (b.dataset.dev != null) { close(); o.onDevice(pink); }
    });
    ['pointerdown', 'pointermove'].forEach(function (t) { bd.addEventListener(t, function (e) { if (e.target.closest('.th-svg')) read(e); }); });
    document.addEventListener('keydown', key, true); root.addEventListener('resize', size);
    document.body.appendChild(ov); draw(); hd.querySelector('.th-x').focus({ preventScroll: true });
    var api = { close: close, redraw: function () { var y = card.scrollTop; draw(); card.scrollTop = y; } };
    if (root.F27Thermo.cur) root.F27Thermo.cur.close(); root.F27Thermo.cur = api; return api;
  }

  // kitalált, de valószerű két nap (belépés nélkül)
  function demo(now, live, stage) {
    var rows = [], i, n = 96;
    for (i = 0; i <= n; i++) {
      var t = now - (n - i) * H / 2, b = bp(t), x = b.h + b.m / 60, w = Math.sin((x - 9) / 24 * 2 * Math.PI), k = (n - i) / n, on = i > n - 2 ? stage : x >= 16 && x < 23 ? 2 : x < 5 ? 1 : 0;
      var g = x >= 17 && x < 22, V = { '1': .5 * w + (g ? .7 : 0), '2': .55 * w, '3': 2.6 * Math.sin((x - 14) / 24 * 2 * Math.PI), '4': .3 * w, '12': .8 * w + (g ? 1.6 : 0), '13': Math.round(.8 * w) }, r = { t: new Date(t).toISOString(), s: on, w: on * 1040, o: 4 + 3 * w, g: g, v: true, b: b.h >= 22 || b.h < 6 ? [20, 20.5] : [21, 21.5], h: on ? 'on' : null };
      ORDER.forEach(function (p) { if (live[p] != null) r[p] = Math.round((live[p] + V[p] * Math.min(1, k * 8)) * 10) / 10; });
      rows.push(r);
    }
    return rows;
  }
  root.F27Thermo = { open: open, demo: demo, analyze: analyze, predict: predict, timerH: timerH, plan: plan, cur: null };
})(typeof window !== 'undefined' ? window : globalThis);
