/* Foglalás-előzmény és látogatások (026_booking_hist.sql; a tulaj kérése, 2026.12.20). Csak a tulaj látja.

   Foglalások: minden foglalás és zárás, amit valaha láttunk (a lemondott is, „lemondva” jellel), a tulaj mezőivel:
   kategória, név, létszám, honnan, miért, megjegyzés, valódi érkezés és távozás (az ajtónaplóból becsülve vagy
   kézzel). Kézi bejegyzés: közvetlen foglalás, saját használat, karbantartás. A kézi „vendég” a fűtésnek is számít.
   Látogatások: a naptár szerint üres időben járt emberek (alapból személyzet: takarító, tulaj, karbantartó).
   Statisztika: éjszakák forrásonként, előre foglalás, lemondások, érkezési idők.

   F27BookHist.openPanel({ sb })                                                                            */
(function (root) {
  'use strict';
  var CAT = { vendeg: 'Vendég', sajat: 'Saját használat', karbantartas: 'Karbantartás', zaras: 'Zárás', egyeb: 'Egyéb' };
  var WHO = { szemelyzet: 'Személyzet', takarito: 'Takarító', tulaj: 'Tulaj', karbantarto: 'Karbantartó', vendeg: 'Vendég', hamis: 'Hamis jel', ismeretlen: 'Ismeretlen' };
  var SRC = { airbnb: 'Airbnb', booking: 'Booking', kezi: 'Kézi' };
  var PHASE = { jovobeli: 'jövőbeli', folyamatban: 'most', lezajlott: 'lezajlott', lemondva: 'lemondva' };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function day(d) { if (!d) return ''; var p = d.split('-'); return Number(p[1]) + '.' + Number(p[2]) + '.'; }
  function dt(iso) {
    if (!iso) return '';
    var d = new Date(iso); if (isNaN(d)) return '';
    return d.toLocaleDateString('hu-HU', { month: 'numeric', day: 'numeric', timeZone: 'Europe/Budapest' }) + ' ' +
      d.toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Budapest' });
  }
  function hm(iso) { var d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Budapest' }); }
  // datetime-local <-> ISO (a böngésző helyi ideje; a lakás és a tulaj is Budapesten van)
  function toLocal(iso) {
    if (!iso) return ''; var d = new Date(iso); if (isNaN(d)) return '';
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function fromLocal(v) { if (!v) return null; var d = new Date(v); return isNaN(d) ? null : d.toISOString(); }
  function missing(err) {
    var c = (err && err.code) || '', m = (err && err.message) || '';
    return c === 'PGRST205' || c === '42P01' || /does not exist|Could not find the table/i.test(m);
  }
  function median(a) { if (!a.length) return null; a = a.slice().sort(function (x, y) { return x - y; }); var i = a.length >> 1; return a.length % 2 ? a[i] : (a[i - 1] + a[i]) / 2; }

  var CSS = '' +
    '.f27h-ov{position:fixed;inset:0;z-index:9000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(20,28,48,.55);backdrop-filter:blur(3px)}' +
    '.f27h-card{position:relative;max-width:620px;width:100%;max-height:calc(100% - 24px);overflow:auto;background:#fffaf0;border:3px solid #1e2a44;border-radius:22px;box-shadow:0 8px 0 #1e2a44,0 18px 40px rgba(0,0,0,.35);padding:20px 18px 16px;font:600 14px/1.45 Nunito,system-ui,sans-serif;color:#1e2a44}' +
    '.f27h-card h2{font:400 26px/1.1 "Quest Display","Lilita One",Nunito,sans-serif;margin:0 40px 8px 0;letter-spacing:.5px}' +
    '.f27h-x{position:absolute;top:10px;right:10px;width:36px;height:36px;border-radius:50%;border:2.5px solid #1e2a44;background:#fff;font:900 18px Nunito,sans-serif;cursor:pointer}' +
    '.f27h-tabs{display:flex;gap:6px;margin:4px 0 10px;flex-wrap:wrap}.f27h-tabs button{appearance:none;border:2.5px solid #1e2a44;border-radius:12px;background:#fff;font:800 13px Nunito,sans-serif;padding:6px 12px;cursor:pointer;color:#1e2a44}' +
    '.f27h-tabs button[aria-selected="true"]{background:#ffd23f}' +
    '.f27h-btn{appearance:none;border:2.5px solid #1e2a44;border-radius:12px;background:#ffd23f;color:#1e2a44;font:800 13px Nunito,sans-serif;padding:6px 12px;cursor:pointer;box-shadow:0 3px 0 #1e2a44;margin:4px 6px 4px 0}' +
    '.f27h-btn.sec{background:#fff}.f27h-btn.red{background:#ff8a7a}.f27h-btn[disabled]{opacity:.5;cursor:default}' +
    '.f27h-row{border:2px solid #1e2a44;border-radius:14px;background:#fff;margin:6px 0;overflow:hidden}' +
    '.f27h-row>button{appearance:none;border:0;background:none;width:100%;text-align:left;display:flex;gap:8px;align-items:center;padding:8px 10px;cursor:pointer;font:inherit;color:inherit}' +
    '.f27h-row .d{font-weight:900;white-space:nowrap}.f27h-row .m{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.85}' +
    '.f27h-b{display:inline-block;border-radius:999px;padding:1px 8px;font:800 11px Nunito,sans-serif;border:1.5px solid #1e2a44;white-space:nowrap}' +
    '.f27h-b.jovobeli{background:#cfe8ff}.f27h-b.folyamatban{background:#a8e6a1}.f27h-b.lezajlott{background:#eee}.f27h-b.lemondva{background:#ffd3c4;text-decoration:line-through}' +
    '.f27h-f{display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:4px 10px 10px}.f27h-f label{display:flex;flex-direction:column;font:800 11px Nunito,sans-serif;letter-spacing:.3px;gap:2px}' +
    '.f27h-f label.w{grid-column:1/-1}.f27h-f input,.f27h-f select,.f27h-f textarea{font:600 14px Nunito,sans-serif;border:2px solid #1e2a44;border-radius:10px;padding:5px 8px;background:#fffdf7;color:#1e2a44;min-width:0}' +
    '.f27h-f .hint{font:600 11px Nunito,sans-serif;opacity:.7;grid-column:1/-1}.f27h-f .act{grid-column:1/-1}' +
    '.f27h-note{font-size:12px;opacity:.8}.f27h-err{color:#b3261e;font-weight:800}.f27h-ok{color:#1f7a3a;font-weight:800}' +
    '.f27h-st{width:100%;border-collapse:collapse;margin:6px 0}.f27h-st td,.f27h-st th{border-bottom:1.5px dashed #c9bfa8;padding:4px 6px;text-align:left}.f27h-st th{font:800 12px Nunito,sans-serif}' +
    '@media (max-width:520px){.f27h-f{grid-template-columns:1fr}.f27h-card{padding:16px 12px 12px}}';

  function overlay(html) {
    if (!document.getElementById('f27h-css')) { var s = document.createElement('style'); s.id = 'f27h-css'; s.textContent = CSS; document.head.appendChild(s); }
    var ov = document.createElement('div');
    ov.className = 'f27h-ov';
    ov.innerHTML = '<div class="f27h-card" role="dialog" aria-modal="true" aria-label="Foglalás-előzmény">' + html + '</div>';
    document.body.appendChild(ov);
    return ov;
  }

  function openPanel(o) {
    var sb = o.sb, tab = 'books', books = [], visits = [], openId = null, adding = false, msg = '', msgOk = false;
    var ov = overlay('<button class="f27h-x" type="button" aria-label="Bezárás">✕</button><h2>Foglalás-előzmény</h2>' +
      '<div class="f27h-tabs" role="tablist"><button role="tab" data-t="books">Foglalások</button><button role="tab" data-t="visits">Látogatások</button>' +
      '<button role="tab" data-t="stats">Statisztika</button></div><div class="f27h-body"><p>Betöltés...</p></div>');
    var body = ov.querySelector('.f27h-body');
    function close() { ov.remove(); document.removeEventListener('keydown', onKey, true); }
    function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } }
    document.addEventListener('keydown', onKey, true);
    ov.querySelector('.f27h-x').addEventListener('click', close);
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    [].forEach.call(ov.querySelectorAll('.f27h-tabs button'), function (b) { b.addEventListener('click', function () { tab = b.getAttribute('data-t'); openId = null; adding = false; render(); }); });
    setTimeout(function () { var x = ov.querySelector('.f27h-x'); if (x) x.focus(); }, 30);

    function load() {
      return Promise.all([
        sb.from('booking_hist_v').select('*').order('start_date', { ascending: false }).limit(500),
        sb.from('presence_visits').select('*').order('start_at', { ascending: false }).limit(300)
      ]).then(function (r) {
        if (r[0].error) { msg = missing(r[0].error) ? 'Hiányzik az előzmény táblája: futtasd a 026-os migrációt (Actions > Supabase séma futtatása).' : 'Az előzmény most nem érhető el.'; books = []; msgOk = false; }
        else books = r[0].data || [];
        visits = r[1].error ? [] : r[1].data || [];
        render();
      }, function () { msg = 'Az előzmény most nem érhető el.'; msgOk = false; render(); });
    }

    function sel(name, map, v, blank) {
      var h = '<select name="' + name + '">' + (blank ? '<option value="">' + esc(blank) + '</option>' : '');
      Object.keys(map).forEach(function (k) { h += '<option value="' + k + '"' + (k === v ? ' selected' : '') + '>' + esc(map[k]) + '</option>'; });
      return h + '</select>';
    }

    function bookForm(b) {
      var kezi = b.source === 'kezi';
      return '<form class="f27h-f" data-id="' + esc(b.id) + '">' +
        (kezi ? '<label>ÉRKEZÉS NAPJA<input type="date" name="start_date" value="' + esc(b.start_date) + '" required></label><label>TÁVOZÁS NAPJA<input type="date" name="end_date" value="' + esc(b.end_date) + '" required></label>' : '') +
        '<label>KATEGÓRIA' + sel('category', CAT, b.category || '', 'automatikus (' + (CAT[b.cat] || 'nincs') + ')') + '</label>' +
        '<label>LÉTSZÁM<input type="number" min="0" max="20" name="guests" value="' + esc(b.guests == null ? '' : b.guests) + '"></label>' +
        '<label>KI FOGLALT<input name="guest_name" maxlength="80" value="' + esc(b.guest_name) + '" placeholder="név (csak neked látszik)"></label>' +
        '<label>HONNAN<input name="channel" maxlength="60" value="' + esc(b.channel) + '" placeholder="pl. Airbnb, közvetlen, ismerős"></label>' +
        '<label class="w">MIÉRT<input name="reason" maxlength="120" value="' + esc(b.reason) + '" placeholder="pl. turista, üzleti út, vízszerelő"></label>' +
        '<label>VALÓDI ÉRKEZÉS<input type="datetime-local" name="arrived_at" value="' + esc(toLocal(b.arrived_at)) + '"></label>' +
        '<label>VALÓDI TÁVOZÁS<input type="datetime-local" name="left_at" value="' + esc(toLocal(b.left_at)) + '"></label>' +
        '<span class="hint">' + (b.arrived_src === 'ajto' || b.left_src === 'ajto' ? 'Az érkezés és a távozás az ajtónaplóból becsült (az első nyitás 14:30 után, illetve a távozás napján reggel); javíthatod. ' : '') +
        (b.first_seen ? 'Először láttuk: ' + esc(dt(b.first_seen)) + (b.lead_days != null ? ' (' + b.lead_days + ' nappal előtte)' : '') + '. ' : '') +
        ((b.changes || []).length ? 'Módosult ' + b.changes.length + ' alkalommal. ' : '') + (b.cancelled_at ? 'Lemondva: ' + esc(dt(b.cancelled_at)) + '. ' : '') + '</span>' +
        '<label class="w">MEGJEGYZÉS<textarea name="note" rows="2" maxlength="500">' + esc(b.note) + '</textarea></label>' +
        '<div class="act"><button class="f27h-btn" type="submit">Mentés</button>' + (kezi ? '<button class="f27h-btn red" type="button" data-del="1">Törlés</button>' : '') + '</div></form>';
    }

    function addForm() {
      return '<form class="f27h-f" data-new="1">' +
        '<label>ÉRKEZÉS NAPJA<input type="date" name="start_date" required></label><label>TÁVOZÁS NAPJA<input type="date" name="end_date" required></label>' +
        '<label>KATEGÓRIA' + sel('category', CAT, 'vendeg') + '</label><label>LÉTSZÁM<input type="number" min="0" max="20" name="guests"></label>' +
        '<label>KI<input name="guest_name" maxlength="80"></label><label>HONNAN<input name="channel" maxlength="60" placeholder="pl. közvetlen"></label>' +
        '<label class="w">MIÉRT<input name="reason" maxlength="120"></label><label class="w">MEGJEGYZÉS<textarea name="note" rows="2" maxlength="500"></textarea></label>' +
        '<span class="hint">A „Vendég” kategória a fűtésnek is számít (a kályha előfűt, a bojler bekapcsol), mint egy Airbnb- vagy Booking-foglalás. A többi csak felírás.</span>' +
        '<div class="act"><button class="f27h-btn" type="submit">Felvétel</button><button class="f27h-btn sec" type="button" data-cancel="1">Mégse</button></div></form>';
    }

    function render() {
      [].forEach.call(ov.querySelectorAll('.f27h-tabs button'), function (b) { b.setAttribute('aria-selected', b.getAttribute('data-t') === tab ? 'true' : 'false'); });
      var h = msg ? '<p class="' + (msgOk ? 'f27h-ok' : 'f27h-err') + '" role="status">' + esc(msg) + '</p>' : '';
      if (tab === 'books') {
        h += '<p class="f27h-note">Minden foglalás és zárás, amit a naptárakban valaha láttunk (2026.12.20 óta semmi nem törlődik). Koppints egy sorra a részletekhez.</p>';
        h += adding ? addForm() : '<button class="f27h-btn" type="button" data-add="1">+ Kézi bejegyzés</button>';
        books.forEach(function (b) {
          var who = b.guest_name || (b.reason ? b.reason : '') || CAT[b.cat] || (b.kind === 'blocked' ? 'zárt' : 'vendég');
          h += '<div class="f27h-row"><button type="button" data-open="' + esc(b.id) + '" aria-expanded="' + (openId === b.id) + '">' +
            '<span class="d">' + day(b.start_date) + ' - ' + day(b.end_date) + '</span><span>' + b.nights + ' éj</span>' +
            '<span class="f27h-b">' + esc(SRC[b.source] || b.source) + '</span><span class="m">' + esc(who) + (b.arrived_at ? ' · érk. ' + esc(hm(b.arrived_at)) : '') + '</span>' +
            '<span class="f27h-b ' + esc(b.phase) + '">' + esc(PHASE[b.phase] || b.phase) + '</span></button>' + (openId === b.id ? bookForm(b) : '') + '</div>';
        });
        if (!books.length && !msg) h += '<p>Még nincs bejegyzés.</p>';
      } else if (tab === 'visits') {
        h += '<p class="f27h-note">Akik a naptár szerint üres időben jártak bent (és vendégcsere napján a vendégek ablakán kívül). Alapból személyzet: takarító, te vagy a karbantartó; a takarító több részletben is jöhet. Fűtést nem indít. Ha tudod, ki volt, állítsd be.</p>';
        visits.forEach(function (v) {
          var kinds = Object.keys(v.kinds || {}).map(function (k) { return k + (v.kinds[k] > 1 ? ' ×' + v.kinds[k] : ''); }).join(', ');
          h += '<div class="f27h-row"><button type="button" data-vopen="' + v.id + '" aria-expanded="' + (openId === 'v' + v.id) + '">' +
            '<span class="d">' + esc(dt(v.start_at)) + (v.end_at !== v.start_at ? ' - ' + esc(hm(v.end_at)) : '') + '</span>' +
            '<span class="f27h-b">' + esc(WHO[v.who] || v.who) + (v.who_src === 'kezi' ? ' ✓' : '') + '</span><span class="m">' + esc([kinds].concat(v.tags || []).filter(Boolean).join(' · ')) + '</span></button>' +
            (openId === 'v' + v.id ? '<form class="f27h-f" data-vid="' + v.id + '"><label>KI VOLT' + sel('who', WHO, v.who) + '</label><label class="w">MEGJEGYZÉS<input name="note" maxlength="200" value="' + esc(v.note) + '" placeholder="pl. mosás, ruhaszárítás"></label><div class="act"><button class="f27h-btn" type="submit">Mentés</button></div></form>' : '') + '</div>';
        });
        if (!visits.length) h += '<p>Még nincs látogatás felírva.</p>';
      } else {
        h += stats();
      }
      body.innerHTML = h;
    }

    function stats() {
      var live = books.filter(function (b) { return b.status !== 'lemondva' && b.cat === 'vendeg'; });
      var by = {};
      live.forEach(function (b) { (by[b.source] = by[b.source] || []).push(b); });
      var h = '<table class="f27h-st"><tr><th>Forrás</th><th>Vendégkör</th><th>Éj összesen</th><th>Átlag éj</th><th>Medián éj</th><th>Előre foglalva (medián nap)</th></tr>';
      Object.keys(by).forEach(function (s) {
        var a = by[s], n = a.map(function (b) { return b.nights; }), lead = a.filter(function (b) { return b.lead_days != null; }).map(function (b) { return b.lead_days; });
        var sum = n.reduce(function (x, y) { return x + y; }, 0), md = median(lead);
        h += '<tr><td>' + esc(SRC[s] || s) + '</td><td>' + a.length + '</td><td>' + sum + '</td><td>' + (a.length ? (sum / a.length).toFixed(1) : '') + '</td><td>' + median(n) + '</td><td>' + (md == null ? 'nincs adat' : Math.round(md)) + '</td></tr>';
      });
      h += '</table>';
      var canc = books.filter(function (b) { return b.status === 'lemondva'; }).length;
      var arr = live.filter(function (b) { return b.arrived_at; }).map(function (b) { return day(b.start_date) + ' ' + hm(b.arrived_at) + ' (' + (SRC[b.source] || b.source) + ')'; });
      h += '<p>Lemondott: <b>' + canc + '</b>. Kézi bejegyzés: <b>' + books.filter(function (b) { return b.source === 'kezi'; }).length + '</b>.</p>';
      h += '<p>Valódi érkezések (ajtónapló vagy kézi): ' + (arr.length ? esc(arr.join(', ')) : 'még nincs') + '.</p>';
      h += '<p class="f27h-note">Az „előre foglalva” csak 2026.12.20 óta pontos (akkortól tudjuk, mikor jelent meg egy foglalás). A korábbi foglalások egy része elveszett; kézzel pótolhatod.</p>';
      return h;
    }

    function formData(f) {
      var d = {};
      [].forEach.call(f.elements, function (el) { if (el.name) d[el.name] = el.value; });
      return d;
    }
    function done(res, ok) {
      if (res.error) { msg = 'Nem sikerült menteni: ' + (res.error.message || 'hiba'); msgOk = false; render(); return; }
      msg = ok; msgOk = true; openId = null; adding = false; load();
    }

    body.addEventListener('click', function (e) {
      var t = e.target.closest('button'); if (!t) return;
      if (t.getAttribute('data-add')) { adding = true; msg = ''; msgOk = false; render(); return; }
      if (t.getAttribute('data-cancel')) { adding = false; render(); return; }
      if (t.hasAttribute('data-open')) { var id = t.getAttribute('data-open'); openId = openId === id ? null : id; msg = ''; msgOk = false; render(); return; }
      if (t.hasAttribute('data-vopen')) { var vid = 'v' + t.getAttribute('data-vopen'); openId = openId === vid ? null : vid; msg = ''; msgOk = false; render(); return; }
      if (t.getAttribute('data-del')) {
        var f = t.closest('form'); if (!f) return;
        if (!confirm('Törlöd ezt a kézi bejegyzést?')) return;
        sb.from('booking_hist').delete().eq('id', f.getAttribute('data-id')).eq('source', 'kezi').then(function (r) { done(r, 'Törölve.'); });
      }
    });
    body.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = e.target, d = formData(f);
      var clean = function (v) { v = (v || '').trim(); return v ? v : null; };
      if (f.getAttribute('data-vid')) {
        sb.from('presence_visits').update({ who: d.who, who_src: 'kezi', note: clean(d.note), updated_at: new Date().toISOString() })
          .eq('id', Number(f.getAttribute('data-vid'))).then(function (r) { done(r, 'Mentve.'); });
        return;
      }
      var row = { category: clean(d.category), guest_name: clean(d.guest_name), channel: clean(d.channel), reason: clean(d.reason), note: clean(d.note),
        guests: d.guests === '' || d.guests == null ? null : Number(d.guests), updated_at: new Date().toISOString() };
      if (f.getAttribute('data-new')) {
        if (!d.start_date || !d.end_date || d.end_date < d.start_date) { msg = 'Az érkezés és a távozás napja kell (a távozás nem lehet korábban).'; msgOk = false; render(); return; }
        var id = 'kezi:' + (root.crypto && root.crypto.randomUUID ? root.crypto.randomUUID() : String(Date.now()));
        row.id = id; row.source = 'kezi'; row.kind = row.category === 'vendeg' ? 'reservation' : 'blocked';
        row.start_date = d.start_date; row.end_date = d.end_date; row.first_seen = new Date().toISOString(); row.last_seen = row.first_seen;
        sb.from('booking_hist').insert(row).then(function (r) { done(r, 'Felvéve.'); });
        return;
      }
      var b = books.filter(function (x) { return x.id === f.getAttribute('data-id'); })[0]; if (!b) return;
      if ((d.arrived_at || '') !== toLocal(b.arrived_at)) { row.arrived_at = fromLocal(d.arrived_at); row.arrived_src = row.arrived_at ? 'kezi' : null; }
      if ((d.left_at || '') !== toLocal(b.left_at)) { row.left_at = fromLocal(d.left_at); row.left_src = row.left_at ? 'kezi' : null; }
      if (b.source === 'kezi') {
        if (!d.start_date || !d.end_date || d.end_date < d.start_date) { msg = 'Az érkezés és a távozás napja kell.'; msgOk = false; render(); return; }
        row.start_date = d.start_date; row.end_date = d.end_date; row.kind = row.category === 'vendeg' ? 'reservation' : 'blocked';
      }
      sb.from('booking_hist').update(row).eq('id', b.id).then(function (r) { done(r, 'Mentve.'); });
    });
    load();
  }

  root.F27BookHist = { openPanel: openPanel };
})(window);
