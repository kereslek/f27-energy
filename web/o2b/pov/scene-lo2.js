// O2B porszívó-szem: a lenti szint többi szobája (R1): étkező, háló, előszoba, fürdő, kamra, konyha.
// Méretek és bútorok az alaprajzból (o2b-scene.js, FLOORS.lo), ami a tulaj fotói szerint készült. x = kelet, z = dél, y = fel, méter.
// A nappali a scene.js-ben van; itt csak annyi látszik belőle, amennyi az üvegajtón át.
import * as THREE from 'three';

const H = 3.1;
export const LO2ROOMS = [
  { id: 'etkezo', n: 'Étkező', x0: 0, z0: 6.2, x1: 4.7, z1: 11.12, c: '#b39a78' },
  { id: 'halo', n: 'Hálószoba', x0: 0, z0: 11.12, x1: 4.45, z1: 14.4, c: '#8ca58f' },
  { id: 'furdo_lent', n: 'Fürdő', x0: 4.95, z0: 5.8, x1: 6.95, z1: 7.37, c: '#a7b0b3' },
  { id: 'eloszoba', n: 'Előszoba', x0: 4.7, z0: 7.37, x1: 6.87, z1: 11.05, c: '#aeb29f' },
  { id: 'kamra', n: 'Kamra', x0: 6.87, z0: 7.45, x1: 8.1, z1: 8.37, c: '#9a9e95' },
  { id: 'konyha', n: 'Konyha', x0: 6.87, z0: 8.37, x1: 9.55, z1: 11.05, c: '#c2c6c0' }
];
// szobánként egy kis kör, ezen jár a robot a mozgóképben és akkor, ha nincs friss nyomvonal; mellé Pamutka helye és póza
export const ROOMPATH = {
  etkezo: { pts: [[4.3, 8.1], [3.6, 8.16], [2.9, 8.16], [2.2, 8.14], [1.65, 8.2], [1.0, 8.6], [1.15, 9.2], [2.0, 9.45], [3.3, 9.45], [4.1, 9.0]], cat: [0.95, 8.05, 'sit'] },
  halo: { pts: [[3.6, 11.5], [3.55, 12.4], [3.3, 13.0], [2.95, 13.75], [2.2, 13.95], [1.4, 13.85], [2.2, 14.0], [3.05, 13.3], [3.1, 12.2], [2.6, 11.72], [1.5, 11.62], [1.1, 11.6], [2.3, 11.55]], cat: [3.98, 12.85, 'sit'] },
  furdo_lent: { pts: [[5.78, 8.1], [5.8, 7.7], [5.84, 7.25], [5.9, 6.95], [5.72, 6.86], [5.62, 7.0], [5.72, 7.5]], cat: null },
  eloszoba: { pts: [[5.85, 7.75], [5.78, 8.4], [5.8, 9.2], [5.95, 9.75], [6.2, 9.95], [6.25, 9.6], [6.1, 9.0], [6.05, 8.2]], cat: [5.75, 10.5, 'sit'] },
  kamra: { pts: [[6.0, 7.9], [6.6, 7.92], [7.12, 7.94], [7.3, 8.04], [7.12, 8.12], [6.5, 8.02]], cat: null },
  konyha: { pts: [[6.3, 10.0], [7.0, 10.35], [7.7, 10.6], [8.35, 10.58], [8.68, 10.2], [8.6, 9.6], [8.1, 9.4], [7.9, 9.8], [7.3, 10.25]], cat: [8.25, 9.95, 'sit'] },
  // az emeleté (scene-up.js)
  kagylo: { pts: [[1.65, 4.2], [1.0, 3.95], [0.9, 3.4], [0.9, 2.6], [1.0, 1.8], [1.02, 1.05], [0.85, 0.72], [0.66, 0.95], [0.66, 1.8], [0.85, 2.5], [0.92, 3.15], [1.0, 3.7]], cat: [1.05, 2.0, 'groom'] },
  gyerek: { pts: [[3.3, 4.3], [3.35, 4.0], [3.35, 3.0], [3.35, 2.1], [3.25, 1.6], [3.05, 1.7], [2.95, 2.2], [3.0, 2.9], [3.05, 3.7]], cat: [2.76, 2.3, 'lie'] },
  eloter: { pts: [[3.0, 6.42], [2.55, 6.28], [2.0, 6.1], [1.6, 5.65], [1.72, 5.2], [2.4, 5.3], [3.2, 5.2], [3.7, 5.6], [3.75, 6.2]], cat: [2.9, 5.7, 'sit'] },
  furdo_fent: { pts: [[4.85, 6.4], [5.2, 6.3], [5.62, 6.2], [5.7, 6.32], [5.45, 6.42], [5.1, 6.46]], cat: null }
};
export const LO2CFG = {
  raysGain: 0, flareGain: 0.25, rug: [2.25, 8.12, 1.3, 1.38], wins: [[4.45, 1.6, 12.8], [8.42, 1.6, 11.05]], rays: [4.4, 1.7, 12.8],
  rooms: LO2ROOMS, plan: { w: 9.55, d: 14.4 },
  furn: [[1.74, 7.2, 0.96, 1.9], [0.05, 7.05, 0.45, 1.6], [0.1, 8.68, 0.8, 0.8], [0.1, 9.6, 2.7, 1.35], [0.06, 11.2, 0.62, 3.2], [0.72, 12.1, 1.96, 1.4], [3.2, 13.6, 1.0, 0.6], [4.98, 8.75, 0.45, 2.1], [6.35, 8.55, 0.45, 0.95], [4.98, 5.85, 0.92, 0.9], [6.3, 6.3, 0.6, 0.6], [6.95, 8.45, 2.6, 0.65], [6.95, 9.12, 0.65, 0.95], [8.95, 9.12, 0.55, 1.88], [6.95, 7.45, 1.15, 0.3]]
};

export function buildLo2(C) {
  const { scene, room, add, mesh, bx, rbox, std, phys, tex, cv, rnd, aoBlob, rectLight, installReflector, regL, regM, MAT, T } = C;
  const B = (x, z, w, d, y, h, m, cast = true) => add(bx(x, z, w, d, y, h, m, cast));
  const cyl = (x, y, z, r0, r1, h, m, seg = 24) => add(mesh(new THREE.CylinderGeometry(r0, r1, h, seg), m, [x, y, z]));
  const ball = (x, y, z, r, m) => add(mesh(new THREE.SphereGeometry(r, 24, 16), m, [x, y, z]));

  // ---------- textúrák ----------
  function tileTex(base, line, n, marks) { // padlócsempe: n × n darab egy képen, laponként kicsit más árnyalat
    const S = 1024, q = S / n, [c, g] = cv(S, S), [cb, gb] = cv(S, S);
    g.fillStyle = line; g.fillRect(0, 0, S, S); gb.fillStyle = '#000'; gb.fillRect(0, 0, S, S);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = i * q + 3, y = j * q + 3, w = q - 6, v = (rnd() - 0.5) * 16; const col = base.map(k => Math.round(k + v));
      g.fillStyle = `rgb(${col})`; g.fillRect(x, y, w, w); gb.fillStyle = '#e4e4e4'; gb.fillRect(x, y, w, w);
      g.save(); g.beginPath(); g.rect(x, y, w, w); g.clip();
      for (let k = 0; k < 90; k++) { g.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(40,36,30,0.05)'; g.beginPath(); g.ellipse(x + rnd() * w, y + rnd() * w, 4 + rnd() * 40, 2 + rnd() * 16, rnd() * 3, 0, 7); g.fill(); }
      if (marks) for (let k = 0; k < 2; k++) { g.strokeStyle = 'rgba(120,118,116,0.35)'; g.lineWidth = 1 + rnd() * 2; g.beginPath(); let a = x + rnd() * w, b = y; g.moveTo(a, b); for (let t = 0; t < 7; t++) { a += (rnd() - 0.5) * 50; b += w / 6; g.lineTo(a, b); } g.stroke(); }
      g.restore();
    }
    return [tex(c), tex(cb, null, false)];
  }
  function spineTex() {
    const [c, g] = cv(512, 256); g.fillStyle = '#2b1d14'; g.fillRect(0, 0, 512, 256);
    for (let r = 0; r < 2; r++) { let x = 4; while (x < 505) { const w = 8 + rnd() * 20, h = 80 + rnd() * 34; g.fillStyle = ['#7a2f2f', '#2f4a6a', '#d8c8a0', '#3c5b3e', '#c47a3a', '#e9e3d6'][Math.floor(rnd() * 6)]; g.fillRect(x, r * 128 + 122 - h, w, h); x += w + 1; } }
    return tex(c);
  }
  const [pqC, pqB, pqR] = T.parquetTex();
  pqC.rotation = pqB.rotation = pqR.rotation = Math.PI / 4;
  const [ktC, ktB] = tileTex([196, 192, 184], '#8f8b84', 4, false), [btC, btB] = tileTex([222, 221, 217], '#a3a09a', 4, true);
  const fake = 'fake';
  const M = {
    wall: std({ color: '#e2dfd9', roughness: 0.93, env: 0.2, emissive: '#fff4e4', emissiveIntensity: 0.12, bumpMap: T.plasterTex(), bumpScale: 0.5 }),
    ceil: std({ color: '#f4f2ee', roughness: 0.95, env: 0.2, emissive: '#fff4e4', emissiveIntensity: 0.2 }),
    sage: std({ color: '#93a98c', roughness: 0.9, env: 0.15, emissive: '#dfeeda', emissiveIntensity: 0.05 }),
    floor: phys({ map: pqC, bumpMap: pqB, bumpScale: 0.8, roughnessMap: pqR, roughness: 0.52, clearcoat: 0.3, clearcoatRoughness: 0.3, env: 0.6 }),
    ktile: phys({ map: ktC, bumpMap: ktB, bumpScale: 0.8, roughness: 0.42, clearcoat: 0.3, clearcoatRoughness: 0.25, env: 0.45 }),
    btile: phys({ map: btC, bumpMap: btB, bumpScale: 0.6, roughness: 0.25, clearcoat: 0.4, clearcoatRoughness: 0.15, env: 0.5 }),
    rug: phys({ map: T.rugTex('blue'), roughness: 1, sheen: 0.6, env: 0.15 }),
    shaker: std({ color: '#c6cccc', roughness: 0.48, env: 0.45 }), shakerIn: std({ color: '#b6bdbd', roughness: 0.55, env: 0.35 }),
    marble: std({ color: '#ece9e3', roughness: 0.25, env: 0.6 }), white: MAT.white, black: MAT.black, steel: MAT.steel, oak: MAT.oak, glass: MAT.glass,
    velvet: phys({ color: '#2f6f47', roughness: 0.85, sheen: 1, sheenColor: new THREE.Color('#7ec295'), sheenRoughness: 0.4 }),
    cream: phys({ color: '#e9e0d0', roughness: 0.95, sheen: 1, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: 0.6 }),
    taupe: phys({ color: '#9a8770', roughness: 0.95, sheen: 0.7, sheenColor: new THREE.Color('#d8c8b0') }),
    linen: phys({ color: '#f1ede4', roughness: 0.95, sheen: 0.6, sheenColor: new THREE.Color('#ffffff') }),
    terra: phys({ color: '#a8593b', roughness: 0.95, sheen: 0.7, sheenColor: new THREE.Color('#e2a184') }),
    mat: std({ color: '#7d5a40', roughness: 1, env: 0.1 }), mirror: std({ color: '#b9c2c9', roughness: 0.03, metalness: 1, env: 1.4 }),
    wood: std({ color: '#5d4029', roughness: 0.55, env: 0.4 }), spines: std({ map: spineTex(), roughness: 0.7 }),
    sheer: regM(fake, std({ color: '#fbf8f2', roughness: 0.9, transparent: true, opacity: 0.6, side: THREE.DoubleSide, emissive: '#fff3dd', emissiveIntensity: 0.1 }), 'emissiveIntensity'),
    skyP: new THREE.MeshBasicMaterial({ map: T.skyTex(), toneMapped: true, side: THREE.DoubleSide })
  };
  M.skyP.color.setScalar(2.4); regM(fake, M.wall, 'emissiveIntensity'); regM(fake, M.ceil, 'emissiveIntensity'); regM(fake, M.sage, 'emissiveIntensity');

  // ---------- padló ----------
  function fl(x0, z0, x1, z1, m, s) {
    const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0), uv = g.attributes.uv, p = g.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (p.getX(i) + (x0 + x1) / 2) / s, (p.getY(i) - (z0 + z1) / 2) / s);
    const o = mesh(g, m, [(x0 + x1) / 2, 0, (z0 + z1) / 2], false, true); o.rotation.x = -Math.PI / 2; return add(o);
  }
  const floors = [fl(-0.1, 0, 4.7, 14.5, M.floor, 0.84), fl(4.7, 7.37, 6.88, 11.1, M.floor, 0.84), fl(4.9, 5.75, 7.0, 7.37, M.btile, 1.2), fl(6.88, 7.4, 8.15, 8.37, M.ktile, 1.32), fl(6.88, 8.37, 9.6, 11.1, M.ktile, 1.32)];
  installReflector([M.floor, M.ktile, M.btile], floors, 4.75, 7.25, 9.9, 14.6);
  const sill = std({ color: '#b08a5c', roughness: 0.5, env: 0.4 });
  B(5.4, 7.33, 0.8, 0.09, 0, 0.012, sill, false); B(6.84, 7.6, 0.09, 0.6, 0, 0.012, sill, false); B(6.84, 8.9, 0.09, 1.8, 0, 0.012, sill, false); B(2.95, 11.08, 1.35, 0.1, 0, 0.012, sill, false);

  // ---------- falak ----------
  const W = (x0, z0, x1, z1, y0 = 0, y1 = H, m = M.wall) => B(x0, z0, x1 - x0, z1 - z0, y0, y1 - y0, m);
  const door = (ax, a, b, c0, c1, top = 2.1) => ax === 'x' ? W(a, c0, b, c1, top) : W(c0, a, c1, b, top);     // a nyílás fölötti fal
  W(-0.2, -0.2, 0, 14.6); W(4.4, -0.2, 4.6, 6.2);                                                  // nyugati fal; a nappali keleti fala
  W(0, 6.2, 1.45, 6.35); W(3.1, 6.2, 4.95, 6.35); door('x', 1.45, 3.1, 6.2, 6.35, 2.35);            // nappali / étkező
  W(0, 11.05, 2.95, 11.2); W(4.3, 11.05, 4.95, 11.2); door('x', 2.95, 4.3, 11.05, 11.2, 2.2);       // étkező / háló
  W(4.45, 6.35, 4.95, 7.65); W(4.45, 8.65, 4.95, 11.05); door('z', 7.65, 8.65, 4.45, 4.95, 2.2);    // étkező / előszoba (vastag fal)
  W(4.45, 11.2, 4.65, 12.0); W(4.45, 13.6, 4.65, 14.6); W(4.45, 12.0, 4.65, 13.6, 0, 0.45); W(4.45, 12.0, 4.65, 13.6, 2.75);   // a háló keleti fala, magas ablak
  W(-0.2, 14.4, 4.65, 14.6);
  W(4.95, 5.6, 7.15, 5.8); W(6.95, 5.8, 7.15, 7.45);                                                // fürdő
  W(4.95, 7.3, 5.4, 7.45); W(6.2, 7.3, 6.95, 7.45); door('x', 5.4, 6.2, 7.3, 7.45);
  W(6.95, 7.3, 8.3, 7.45); W(8.1, 7.45, 8.3, 8.45); W(6.95, 8.3, 9.75, 8.45);                        // kamra, a konyha északi fala
  W(6.8, 7.45, 6.95, 7.6); W(6.8, 8.2, 6.95, 8.9); W(6.8, 10.7, 6.95, 11.05); door('z', 7.6, 8.2, 6.8, 6.95); door('z', 8.9, 10.7, 6.8, 6.95, 2.4);
  W(9.55, 8.45, 9.75, 11.25);
  W(4.95, 11.05, 5.4, 11.25); W(6.7, 11.05, 7.85, 11.25); W(9.0, 11.05, 9.55, 11.25); door('x', 5.4, 6.7, 11.05, 11.25, 2.75); W(7.85, 11.05, 9.0, 11.25, 0, 0.9); W(7.85, 11.05, 9.0, 11.25, 2.5);
  B(-0.2, -0.2, 9.95, 14.8, H, 0.1, M.ceil);

  // lábazat és ajtótokok
  const sk = (x, z, w, d) => B(x, z, w, d, 0, 0.1, MAT.skirt, false);
  sk(0, 6.35, 1.4, 0.02); sk(3.15, 6.35, 1.3, 0.02); sk(0, 6.35, 0.02, 3.2); sk(4.43, 6.35, 0.02, 1.25); sk(4.43, 8.7, 0.02, 0.45); sk(2.8, 11.03, 0.1, 0.02);
  sk(0.7, 11.2, 2.2, 0.02); sk(0.7, 14.38, 3.75, 0.02); sk(4.43, 11.2, 0.02, 3.2);
  sk(4.95, 7.45, 0.4, 0.02); sk(6.25, 7.45, 0.55, 0.02); sk(4.95, 11.03, 0.4, 0.02); sk(6.75, 11.03, 0.1, 0.02); sk(6.78, 8.25, 0.02, 0.6); sk(4.95, 8.7, 0.02, 0.06);
  sk(6.95, 11.03, 2.6, 0.02);
  const caseX = (a, b, z, d, h = 2.1) => { B(a - 0.07, z, 0.07, d, 0, h + 0.07, M.white, false); B(b, z, 0.07, d, 0, h + 0.07, M.white, false); B(a - 0.07, z, b - a + 0.14, d, h, 0.07, M.white, false); };
  const caseZ = (a, b, x, w, h = 2.1) => { B(x, a - 0.07, w, 0.07, 0, h + 0.07, M.white, false); B(x, b, w, 0.07, 0, h + 0.07, M.white, false); B(x, a - 0.07, w, b - a + 0.14, h, 0.07, M.white, false); };
  caseX(1.45, 3.1, 6.18, 0.19, 2.35); caseX(2.95, 4.3, 11.03, 0.19, 2.2); caseZ(7.65, 8.65, 4.43, 0.54, 2.2); caseX(5.4, 6.2, 7.28, 0.19); caseZ(7.6, 8.2, 6.78, 0.19); caseZ(8.9, 10.7, 6.78, 0.19, 2.4);
  function leaf(px, pz, ang, w, glass, h = 2.18) {                       // ajtólap: kazettás vagy üveges
    const g = new THREE.Group(), p = (o) => g.add(o); g.position.set(px, 0, pz); g.rotation.y = ang;
    if (glass) { p(bx(0, -0.02, w, 0.045, 0, 0.42, M.white)); p(bx(0, -0.02, w, 0.045, h - 0.1, 0.1, M.white)); p(bx(0, -0.02, 0.09, 0.045, 0, h, M.white)); p(bx(w - 0.09, -0.02, 0.09, 0.045, 0, h, M.white)); for (const y of [0.95, 1.5]) p(bx(0, -0.015, w, 0.03, y, 0.035, M.white)); p(mesh(new THREE.PlaneGeometry(w - 0.16, h - 0.5), M.glass, [w / 2, h / 2 + 0.2, 0], false, false)); }
    else { p(bx(0, -0.022, w, 0.045, 0.008, h, M.white)); for (const s of [-1, 1]) for (const [y, k] of [[0.14, 0.62], [0.9, 0.42], [1.42, 0.62]]) p(mesh(new THREE.BoxGeometry(w - 0.22, k, 0.012), M.white, [w / 2, y + k / 2, s * 0.028])); }
    for (const s of [-1, 1]) p(mesh(new THREE.BoxGeometry(0.11, 0.018, 0.018), M.steel, [w - 0.1, 1.02, s * 0.06])); room.add(g);
  }
  leaf(1.45, 6.2, 1.35, 0.8, true, 2.3); leaf(3.1, 6.2, Math.PI - 1.35, 0.8, true, 2.3); leaf(2.97, 11.2, -1.45, 0.66, false); leaf(4.28, 11.2, Math.PI + 1.45, 0.66, false);
  leaf(4.45, 7.67, Math.PI - 0.12, 0.92, false); leaf(5.42, 7.3, 1.4, 0.76, false, 2.05); leaf(6.8, 7.62, Math.PI - 0.15, 0.56, false, 2.05);

  // ---------- fények ----------
  const pl = (c, i, x, y, z, d = 0, cat = 'ceil') => { const l = new THREE.PointLight(c, i, d, 2); l.position.set(x, y, z); scene.add(l); return regL(cat, l); };
  { const h = new THREE.HemisphereLight('#ffffff', '#8b7a66', 0.62); scene.add(h); regL('hemi', h); }
  const sun = new THREE.DirectionalLight('#ffc98f', 5.0); sun.position.set(12, 5, 12); sun.target.position.set(4.8, 0, 10.5); scene.add(sun, sun.target);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; Object.assign(sun.shadow.camera, { left: -6.5, right: 6.5, top: 6.5, bottom: -6.5, near: 0.3, far: 20 }); sun.shadow.radius = 3;
  regL('win', rectLight('#dbe8ff', 3.2, 1.6, 2.2, [4.42, 1.6, 12.8], [2.2, 0.7, 12.8]));            // háló ablaka
  regL('win', rectLight('#dbe8ff', 3.4, 1.15, 1.6, [8.42, 1.7, 11.0], [8.2, 0.6, 9.4]));            // konyhaablak
  regL('win', rectLight('#dbe8ff', 1.9, 1.6, 2.2, [2.27, 1.2, 6.3], [2.27, 0.5, 9]));               // a nappali fénye az üvegajtón át
  regL('win', rectLight('#dbe8ff', 1.6, 1.1, 0.5, [6.05, 2.45, 11.0], [6.0, 0.3, 9]));              // a bejárat felülvilágítója
  pl('#e8eeff', 0.9, 5.95, 2.2, 6.75, 3.2, 'win'); pl('#e8eeff', 0.5, 7.5, 2.0, 7.9, 1.8, 'win');   // az ablaktalan fürdő és kamra: nappali szórt fény
  pl('#ffd49c', 2.6, 0.45, 1.3, 7.85, 0, 'c2'); pl('#ffe8c8', 1.6, 1.6, 2.3, 9.9, 0, 'stair');

  // ---------- kint, ablakok ----------
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(5, 4.5), M.skyP); sky.position.set(6.5, 1.7, 13.85); sky.rotation.y = -Math.PI / 2; scene.add(sky);
  const sky2 = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 4.5), M.skyP); sky2.position.set(8.9, 1.7, 13.4); sky2.rotation.y = Math.PI; scene.add(sky2);
  { const s3 = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 3.1), M.skyP); s3.position.set(2.2, 1.7, -0.3); scene.add(s3); }
  { const x = 4.48, z0 = 12.0, z1 = 13.6, y0 = 0.45, y1 = 2.75, t = 0.07; for (const y of [y0, y1 - t, 1.9]) B(x, z0, 0.08, z1 - z0, y, t, M.white, false); for (const z of [z0, (z0 + z1) / 2 - t / 2, z1 - t]) B(x, z, 0.08, t, y0, y1 - y0, M.white, false); B(4.4, z0 - 0.05, 0.12, 1.7, y0 - 0.04, 0.04, M.white, false); }
  { const z = 11.1, x0 = 7.85, x1 = 9.0, y0 = 0.9, y1 = 2.5, t = 0.06; for (const y of [y0, y1 - t]) B(x0, z, x1 - x0, 0.08, y, t, M.white, false); for (const x of [x0, (x0 + x1) / 2 - t / 2, x1 - t]) B(x, z, t, 0.08, y0, y1 - y0, M.white, false); B(x0 - 0.05, 10.93, 1.25, 0.16, 0.86, 0.04, M.white, false); }
  // a nappali az üvegajtó mögött: ablakfal, kanapé, szőnyeg, TV-pult (csak a sziluett)
  W(0, -0.2, 1.15, 0); W(3.8, -0.2, 4.4, 0); B(1.15, -0.1, 2.65, 0.1, 0, 0.35, M.white); for (const x of [1.95, 2.9]) B(x, -0.1, 0.1, 0.1, 0, 2.6, M.white); W(1.15, -0.2, 3.8, 0, 2.6);
  B(0.15, 2.0, 0.95, 2.5, 0, 0.44, M.linen); B(0.12, 2.0, 0.25, 2.5, 0.3, 0.5, M.linen); B(1.2, 1.95, 2.3, 3.0, 0, 0.012, M.cream, false); B(4.05, 1.7, 0.35, 3.8, 0.3, 0.38, M.white);

  // ================== ÉTKEZŐ ==================
  { const o = mesh(new THREE.BoxGeometry(2.6, 0.012, 2.75), M.rug, [2.25, 0.006, 8.12], false, true); add(o); }
  // élfás tölgyasztal fekete U-lábakkal
  { const s = new THREE.Shape(), z0 = 7.2, z1 = 9.1; s.moveTo(1.74, z0); for (let i = 0; i <= 10; i++) s.lineTo(1.74 - Math.sin(i * 1.7) * 0.03, z0 + (z1 - z0) * i / 10); for (let i = 10; i >= 0; i--) s.lineTo(2.7 + Math.sin(i * 1.3 + 1) * 0.035, z0 + (z1 - z0) * i / 10); s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: false }); g.rotateX(Math.PI / 2); add(mesh(g, M.oak, [0, 0.77, 0])); }
  for (const z of [7.32, 8.92]) { B(1.84, z, 0.06, 0.06, 0, 0.72, M.black); B(2.54, z, 0.06, 0.06, 0, 0.72, M.black); B(1.84, z, 0.76, 0.06, 0, 0.05, M.black); }
  aoBlob(2.22, 8.15, 1.6, 2.4, 0.55);
  function chair(x, z, ry) {                                              // szürke kagylószék, vékony fekete lábakkal
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; const m = MAT.grey; m.side = THREE.DoubleSide;
    g.add(mesh(rbox(0.46, 0.1, 0.44, 0.045), m, [0, 0.45, 0])); const b = mesh(new THREE.SphereGeometry(0.27, 36, 18, 0, Math.PI * 2, 0, Math.PI / 2.4), m, [0, 0.5, 0.12]); b.scale.set(1, 0.95, 0.9); b.rotation.x = -Math.PI / 2 + 0.1; g.add(b);
    for (const [lx, lz] of [[-0.17, -0.15], [0.17, -0.15], [-0.17, 0.15], [0.17, 0.15]]) { const l = mesh(new THREE.CylinderGeometry(0.013, 0.01, 0.46, 10), M.black, [lx * 1.1, 0.22, lz * 1.1]); l.rotation.set(lz * 0.5, 0, -lx * 0.5); g.add(l); }
    room.add(g); aoBlob(x, z, 0.65, 0.65, 0.45);
  }
  chair(1.4, 7.76, -Math.PI / 2); chair(1.42, 8.56, -Math.PI / 2 + 0.12); chair(3.05, 7.76, Math.PI / 2); chair(3.08, 8.56, Math.PI / 2 - 0.1); chair(2.23, 6.93, Math.PI); chair(2.23, 9.36, 0);
  // fekete üvegajtós tálaló, két fehér lámpa (C2), fekvő tükör
  B(0.03, 7.05, 0.42, 1.6, 0.1, 0.72, M.black); for (const z of [7.1, 8.52]) B(0.08, z, 0.34, 0.06, 0, 0.1, M.black);
  for (const z of [7.12, 7.88]) { B(0.45, z, 0.012, 0.7, 0.16, 0.6, std({ color: '#39414a', roughness: 0.08, env: 1.4 }), false); B(0.462, z + (z < 7.5 ? 0.62 : 0.05), 0.014, 0.03, 0.4, 0.14, M.steel, false); }
  aoBlob(0.3, 7.85, 0.9, 1.9, 0.6);
  for (const z of [7.25, 8.45]) { cyl(0.25, 0.9, z, 0.05, 0.07, 0.16, M.white); regM('c2', add(mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.24, 24, 1, true), std({ color: '#f5f0e6', side: THREE.DoubleSide, emissive: '#ffdca8', emissiveIntensity: 1.5 }), [0.25, 1.09, z], false)).material, 'emissiveIntensity'); }
  B(0.005, 7.1, 0.04, 1.5, 1.3, 0.8, M.black); B(0.045, 7.17, 0.006, 1.36, 1.37, 0.66, M.mirror, false);
  // krém füles fotel a lépcső melletti sarokban
  { const p = (w, h, d, x, y, z, m = M.cream, r = 0.06) => add(mesh(rbox(w, h, d, r), m, [x, y, z])); p(0.66, 0.22, 0.6, 0.55, 0.29, 9.07); p(0.6, 0.14, 0.5, 0.56, 0.45, 9.07); p(0.18, 0.95, 0.72, 0.2, 0.6, 9.07); for (const z of [8.75, 9.39]) { p(0.66, 0.42, 0.14, 0.52, 0.42, z); p(0.26, 0.4, 0.09, 0.34, 0.84, z); }
    for (const [x, z] of [[0.26, 8.8], [0.8, 8.8], [0.26, 9.34], [0.8, 9.34]]) cyl(x, 0.09, z, 0.022, 0.014, 0.18, M.wood, 12); aoBlob(0.55, 9.07, 1.1, 1.0, 0.6); }
  // fehér lépcső, alatta fekete beépített szekrény, fehér korlát; a fokok alatti sor a lépcsőfény (C4)
  const stairM = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd59a').multiplyScalar(2.2) }); regM('stair', stairM);
  for (let i = 0; i < 12; i++) { const x = 0.1 + (11 - i) * 0.225, h = (i + 1) * 0.25; B(x, 9.68, 0.225, 1.3, 0, h, M.white); B(x - 0.012, 9.66, 0.25, 1.34, h - 0.028, 0.03, M.oak, false); B(x + 0.226, 9.8, 0.004, 1.05, h - 0.045, 0.012, stairM, false); if (h < 2.6) cyl(x + 0.11, h + 0.42, 9.71, 0.012, 0.012, 0.84, M.white, 8); }
  { const o = mesh(new THREE.BoxGeometry(3.6, 0.05, 0.05), M.white, [1.6, 2.25, 9.71]); o.rotation.z = -Math.atan2(0.25, 0.225); add(o); }
  B(0.1, 9.63, 1.25, 0.05, 0, 1.85, M.black); B(0.72, 9.622, 0.012, 0.01, 0.05, 1.75, M.steel, false); B(0.76, 9.61, 0.02, 0.02, 0.9, 0.16, M.steel, false); aoBlob(1.45, 9.62, 3.0, 0.5, 0.5);
  // radiátor a termosztát mellett; a vakajtó a keleti falon
  const rad = (x0, z0, n, ax, y0 = 0.13, h = 0.56) => { for (let i = 0; i < n; i++) ax === 'x' ? B(x0 + i * 0.056, z0, 0.042, 0.08, y0, h, M.white) : B(x0, z0 + i * 0.056, 0.08, 0.042, y0, h, M.white); if (ax === 'x') { cyl(x0 + n * 0.056 + 0.02, 0.07, z0 + 0.04, 0.009, 0.009, 0.16, M.steel, 8); } else cyl(x0 + 0.04, 0.07, z0 + n * 0.056 + 0.02, 0.009, 0.009, 0.16, M.steel, 8); };
  rad(3.4, 6.39, 14, 'x'); B(4.42, 6.55, 0.03, 0.12, 1.32, 0.09, M.white, false);
  for (const z of [9.17, 10.02]) { B(4.41, z, 0.04, 0.82, 0.02, 2.18, M.white, false); for (const [y, k] of [[0.14, 0.62], [0.9, 0.42], [1.42, 0.62]]) B(4.396, z + 0.11, 0.016, 0.6, y, k, M.white, false); }

  // ================== HÁLÓSZOBA ==================
  // szimmetrikus szekrényfal, középen zsályazöld fülke
  B(0, 11.2, 0.62, 0.8, 0.07, 2.63, M.white); B(0, 13.6, 0.62, 0.8, 0.07, 2.63, M.white); B(0.04, 11.2, 0.54, 0.8, 0, 0.07, M.black, false); B(0.04, 13.6, 0.54, 0.8, 0, 0.07, M.black, false);
  B(0, 12.0, 0.62, 1.6, 2.05, 0.65, M.white); B(0, 12.0, 0.05, 1.6, 0, 2.05, M.sage, false);
  for (const z of [11.2, 11.6, 13.6, 14.0]) { B(0.62, z + 0.012, 0.014, 0.376, 0.09, 2.58, M.white, false); B(0.63, z + (z === 11.2 || z === 13.6 ? 0.34 : 0.04), 0.016, 0.018, 0.95, 0.24, M.black, false); }
  // franciaágy kárpitozott kerettel
  { const p = (w, h, d, x, y, z, m, r = 0.05) => add(mesh(rbox(w, h, d, r), m, [x, y, z])); p(1.84, 0.26, 1.42, 1.78, 0.24, 12.8, M.taupe); p(0.14, 1.0, 1.46, 0.78, 0.52, 12.8, M.taupe); p(1.74, 0.2, 1.36, 1.78, 0.46, 12.8, M.linen, 0.08); p(1.2, 0.09, 1.44, 2.12, 0.57, 12.8, M.linen, 0.04); p(0.62, 0.07, 1.48, 2.42, 0.61, 12.8, M.terra, 0.03);
    for (const z of [12.45, 13.15]) p(0.4, 0.16, 0.6, 1.1, 0.63, z, M.linen, 0.07);
    for (const [x, z] of [[0.95, 12.2], [2.6, 12.2], [0.95, 13.4], [2.6, 13.4]]) cyl(x, 0.06, z, 0.03, 0.022, 0.12, M.black, 12); aoBlob(1.75, 12.8, 2.6, 2.1, 0.75); }
  // állítható íróasztal, monitor, szék; radiátor; függönyök; papucs
  B(3.2, 13.6, 1.0, 0.6, 0.72, 0.035, M.oak); for (const x of [3.27, 4.05]) { B(x, 13.86, 0.08, 0.08, 0.03, 0.69, M.black); B(x, 13.62, 0.08, 0.56, 0, 0.03, M.black); } B(3.43, 14.18, 0.6, 0.03, 0.9, 0.36, MAT.tv); B(3.7, 14.16, 0.06, 0.06, 0.75, 0.2, M.black);
  { const g = new THREE.Group(); g.position.set(3.72, 0, 13.28); for (let i = 0; i < 5; i++) { const a = i * 1.2566, o = mesh(new THREE.BoxGeometry(0.28, 0.025, 0.035), M.black, [Math.cos(a) * 0.14, 0.07, Math.sin(a) * 0.14]); o.rotation.y = -a; g.add(o); g.add(mesh(new THREE.SphereGeometry(0.028, 12, 8), M.black, [Math.cos(a) * 0.27, 0.028, Math.sin(a) * 0.27])); } g.add(mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.36, 12), M.steel, [0, 0.26, 0])); g.add(mesh(rbox(0.46, 0.08, 0.44, 0.035), MAT.felt, [0, 0.48, 0])); g.add(mesh(rbox(0.42, 0.5, 0.05, 0.025), MAT.felt, [0, 0.82, -0.2])); room.add(g); aoBlob(3.72, 13.28, 0.8, 0.8, 0.5); }
  rad(4.34, 12.2, 22, 'z', 0.1, 0.32);
  function curtainZ(z0, z1, m) { const w = z1 - z0, g = new THREE.PlaneGeometry(w, 2.72, 40, 1), p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) / w * Math.PI * 8) * 0.03); g.computeVertexNormals(); const o = mesh(g, m, [4.3, 1.4, (z0 + z1) / 2], true, true); o.rotation.y = -Math.PI / 2; add(o); }
  curtainZ(11.62, 12.05, M.linen); curtainZ(13.55, 13.98, M.linen); M.linen.side = THREE.DoubleSide; B(4.29, 11.55, 0.025, 2.5, 2.77, 0.025, M.black, false);
  for (const [x, z, r] of [[2.98, 12.55, 0.2], [2.99, 12.7, -0.15]]) { const o = add(mesh(rbox(0.25, 0.045, 0.095, 0.02), MAT.grey, [x, 0.024, z])); o.rotation.y = r; }

  // ================== ELŐSZOBA ==================
  B(4.95, 8.75, 0.45, 2.1, 0.06, 2.4, M.white); B(4.98, 8.78, 0.4, 2.04, 0, 0.06, M.black, false); for (let i = 0; i < 4; i++) { B(5.4, 8.762 + i * 0.525, 0.016, 0.5, 0.08, 2.36, M.white, false); B(5.416, 8.762 + i * 0.525 + (i % 2 ? 0.04 : 0.44), 0.014, 0.018, 1.0, 0.18, M.black, false); } aoBlob(5.3, 9.8, 0.9, 2.4, 0.5);
  // zöld bársony pad, alatta cipők
  add(mesh(rbox(0.42, 0.12, 0.95, 0.045), M.velvet, [6.55, 0.41, 9.02])); for (const [x, z] of [[6.38, 8.6], [6.72, 8.6], [6.38, 9.44], [6.72, 9.44]]) cyl(x, 0.17, z, 0.016, 0.012, 0.35, M.black, 10); aoBlob(6.55, 9.02, 0.7, 1.2, 0.5);
  const shoe = (x, z, r, c, c2 = '#f2f0ea') => { const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = r; for (const k of [-0.055, 0.055]) { g.add(mesh(rbox(0.27, 0.03, 0.09, 0.012), std({ color: c2, roughness: 0.7 }), [0, 0.016, k])); g.add(mesh(rbox(0.26, 0.055, 0.085, 0.026), std({ color: c, roughness: 0.75 }), [0, 0.055, k])); g.add(mesh(rbox(0.12, 0.06, 0.082, 0.026), std({ color: c, roughness: 0.75 }), [-0.065, 0.095, k])); } room.add(g); };
  shoe(6.56, 8.78, Math.PI, '#2c4a6e'); shoe(6.57, 9.05, Math.PI + 0.08, '#e8e6e0', '#ffffff'); shoe(6.55, 9.3, Math.PI - 0.1, '#7d4a2c', '#2a1c12'); shoe(5.62, 10.86, 0.15, '#3b3b40');
  B(5.55, 10.42, 0.8, 0.5, 0, 0.016, M.mat, false);
  // kétszárnyú bejárati ajtó, fölötte felülvilágító; fogas és táskák
  for (const x of [5.41, 6.06]) { B(x, 11.06, 0.63, 0.05, 0.01, 2.17, M.white); for (const [y, k] of [[0.16, 0.6], [0.92, 0.4], [1.46, 0.58]]) { B(x + 0.1, 11.045, 0.43, 0.018, y, k, M.white, false); B(x + 0.14, 11.038, 0.35, 0.012, y + 0.05, k - 0.1, M.white, false); } }
  B(5.4, 11.12, 1.3, 0.04, 0, 2.2, M.white);
  B(5.33, 11.02, 0.07, 0.06, 0, 2.8, M.white, false); B(6.7, 11.02, 0.07, 0.06, 0, 2.8, M.white, false); B(5.4, 11.03, 1.3, 0.05, 2.18, 0.08, M.white, false); B(5.4, 11.04, 1.3, 0.04, 2.68, 0.07, M.white, false); add(mesh(new THREE.PlaneGeometry(1.3, 0.42), M.glass, [6.05, 2.47, 11.08], false, false)).rotation.y = Math.PI;
  B(6.1, 11.015, 0.13, 0.03, 1.02, 0.02, M.steel, false); B(6.07, 11.025, 0.04, 0.02, 0.9, 0.24, M.steel, false);

  // ================== FÜRDŐ ==================
  const dado = std({ color: '#eceae5', roughness: 0.18, env: 0.6 });
  B(4.95, 5.8, 2.0, 0.012, 0, 2.2, dado, false); B(4.95, 5.8, 0.012, 1.5, 0, 2.2, dado, false); B(6.938, 5.8, 0.012, 1.5, 0, 2.2, dado, false); B(4.95, 7.288, 0.38, 0.012, 0, 2.2, dado, false); B(6.27, 7.288, 0.68, 0.012, 0, 2.2, dado, false);
  { const gm = std({ color: '#b9b6b0', roughness: 0.8 }); for (const y of [0.3, 0.6, 0.9, 1.2, 1.5, 1.8, 2.1]) { B(4.95, 5.811, 2.0, 0.003, y, 0.004, gm, false); B(4.961, 5.8, 0.003, 1.5, y, 0.004, gm, false); B(6.934, 5.8, 0.003, 1.5, y, 0.004, gm, false); } for (let i = 1; i < 4; i++) { B(4.95 + i * 0.6, 5.811, 0.004, 0.003, 0, 2.2, gm, false); if (i < 3) { B(4.961, 5.8 + i * 0.6, 0.003, 0.004, 0, 2.2, gm, false); B(6.934, 5.8 + i * 0.6, 0.003, 0.004, 0, 2.2, gm, false); } } }
  B(4.97, 5.82, 0.92, 0.9, 0, 0.05, M.white); { const g1 = mesh(new THREE.PlaneGeometry(0.9, 1.95), M.glass, [5.89, 1.02, 6.27], false, false); g1.rotation.y = Math.PI / 2; add(g1); for (const [z, y, d, h] of [[5.82, 0.05, 0.9, 0.025], [5.82, 1.98, 0.9, 0.025], [5.82, 0.05, 0.025, 1.95], [6.695, 0.05, 0.025, 1.95]]) B(5.878, z, 0.025, d, y, h, M.black, false); }
  cyl(5.05, 1.5, 6.27, 0.01, 0.01, 1.1, M.black, 8); cyl(5.2, 2.05, 6.27, 0.1, 0.1, 0.015, M.black, 24);
  // mosdó tölgy szekrénnyel, mosógép (fölötte a gázkazán fekete szekrényben), fekete fali WC, törölközőszárító
  B(6.0, 5.83, 0.5, 0.38, 0.3, 0.52, M.oak); B(5.99, 5.82, 0.52, 0.4, 0.82, 0.05, M.white); cyl(6.25, 0.95, 5.88, 0.012, 0.012, 0.18, M.black, 8); B(6.02, 5.815, 0.46, 0.012, 1.15, 0.7, M.mirror, false);
  B(6.34, 6.3, 0.58, 0.6, 0.02, 0.83, M.white); { const r = add(mesh(new THREE.TorusGeometry(0.17, 0.03, 14, 40), M.steel, [6.335, 0.45, 6.6], false)); r.rotation.y = Math.PI / 2; const d = add(mesh(new THREE.CircleGeometry(0.16, 32), std({ color: '#1c2228', roughness: 0.05, env: 1.4 }), [6.333, 0.45, 6.6], false)); d.rotation.y = -Math.PI / 2; B(6.33, 6.32, 0.012, 0.56, 0.73, 0.1, std({ color: '#dfe2e4', roughness: 0.4 }), false); } aoBlob(6.6, 6.6, 0.9, 0.9, 0.6);
  B(6.42, 6.3, 0.5, 0.6, 1.4, 0.95, M.black);
  { const g = new THREE.Group(); g.position.set(5.2, 0.34, 7.08); const o = mesh(rbox(0.5, 0.26, 0.35, 0.12), M.black, [0.02, 0, 0]); g.add(o); g.add(mesh(rbox(0.46, 0.03, 0.34, 0.014), M.black, [0.03, 0.145, 0])); room.add(g); aoBlob(5.22, 7.06, 0.7, 0.5, 0.45); }
  for (let i = 0; i < 9; i++) B(6.88, 6.93, 0.02, 0.33, 0.45 + i * 0.11, 0.022, M.black, false); B(6.86, 6.95, 0.05, 0.28, 0.95, 0.45, M.linen, false);
  add(mesh(rbox(0.38, 0.03, 0.55, 0.014), MAT.grey, [6.08, 0.017, 6.36]));

  // ================== KAMRA ==================
  for (let i = 0; i < 5; i++) B(6.98, 7.46, 1.1, 0.3, 0.12 + i * 0.42, 0.025, M.oak, false); for (const x of [6.96, 8.06]) B(x, 7.46, 0.025, 0.3, 0, 2.0, M.oak);
  { const cs = ['#c98a4a', '#d9d2c4', '#6d8f6a', '#b0483c', '#4a6b8a', '#e2b85a']; for (let i = 0; i < 4; i++) { let x = 7.02; while (x < 7.95) { const w = 0.07 + rnd() * 0.13, h = 0.12 + rnd() * 0.18; if (rnd() > 0.45) B(x, 7.5, w, 0.2, 0.145 + i * 0.42, h, std({ color: cs[Math.floor(rnd() * 6)], roughness: 0.7 }), false); else { cyl(x + 0.05, 0.145 + i * 0.42 + h / 2, 7.6, 0.045, 0.045, h, std({ color: cs[Math.floor(rnd() * 6)], roughness: 0.25, env: 0.8 }), 18); cyl(x + 0.05, 0.145 + i * 0.42 + h + 0.01, 7.6, 0.046, 0.046, 0.02, M.steel, 18); } x += w + 0.04; } }
    B(7.72, 7.85, 0.34, 0.42, 0, 0.26, std({ color: '#b98f5c', roughness: 0.9 })); for (let i = 0; i < 6; i++) cyl(7.78 + (i % 2) * 0.12, 0.15, 7.92 + Math.floor(i / 2) * 0.12, 0.04, 0.04, 0.3, std({ color: '#cfe3ee', roughness: 0.1, transparent: true, opacity: 0.6, env: 1 }), 14); aoBlob(7.9, 8.05, 0.7, 0.7, 0.5); }

  // ================== KONYHA ==================
  // C alakban: északi pult, félsziget, keleten magas oszlopok; kazettás (shaker) ajtók fekete fogantyúval
  const toe = std({ color: '#55595a', roughness: 0.6 });
  function shX(x, z, w, y, h, s, hd = true) { B(x + 0.006, s > 0 ? z : z - 0.018, w - 0.012, 0.018, y, h, M.shaker, false); B(x + 0.065, s > 0 ? z + 0.0181 : z - 0.0191, w - 0.13, 0.001, y + 0.06, h - 0.12, M.shakerIn, false); if (hd) B(x + w / 2 - 0.06, s > 0 ? z + 0.03 : z - 0.045, 0.12, 0.012, y + h - 0.05, 0.012, M.black, false); }
  function shZ(x, z, d, y, h, s, hd = true) { B(s > 0 ? x : x - 0.018, z + 0.006, 0.018, d - 0.012, y, h, M.shaker, false); B(s > 0 ? x + 0.0181 : x - 0.0191, z + 0.065, 0.001, d - 0.13, y + 0.06, h - 0.12, M.shakerIn, false); if (hd) B(s > 0 ? x + 0.03 : x - 0.045, z + d / 2 - 0.06, 0.012, 0.12, y + h - 0.05, 0.012, M.black, false); }
  B(6.95, 8.45, 2.6, 0.58, 0.1, 0.78, M.shaker); B(6.95, 8.45, 2.6, 0.53, 0, 0.1, toe, false); B(6.95, 8.45, 2.6, 0.65, 0.88, 0.04, M.oak); for (const [x, w] of [[7.62, 0.45], [8.07, 0.45], [8.52, 0.42]]) shX(x, 9.03, w, 0.12, 0.74, 1);
  B(6.95, 8.45, 2.6, 0.015, 0.92, 0.56, M.marble, false); B(6.95, 8.45, 2.0, 0.34, 1.48, 0.9, M.shaker); for (let i = 0; i < 4; i++) shX(6.95 + i * 0.5, 8.79, 0.5, 1.5, 0.86, 1, false);
  B(8.25, 8.56, 0.55, 0.46, 0.92, 0.012, M.black, false); B(7.45, 8.58, 0.5, 0.4, 0.921, 0.01, M.black, false); aoBlob(8.2, 9.0, 2.9, 0.5, 0.5);
  B(6.98, 9.03, 0.58, 1.02, 0.1, 0.78, M.shaker); B(6.98, 9.03, 0.53, 0.97, 0, 0.1, toe, false); B(6.95, 9.03, 0.66, 1.08, 0.88, 0.04, M.oak); shZ(7.56, 9.1, 0.45, 0.12, 0.74, 1); shZ(7.56, 9.55, 0.48, 0.12, 0.74, 1); shX(6.98, 10.05, 0.58, 0.12, 0.74, 1, false); aoBlob(7.4, 9.7, 1.0, 1.4, 0.5);
  B(9.0, 9.1, 0.55, 1.9, 0.1, 2.3, M.shaker); B(9.05, 9.1, 0.5, 1.9, 0, 0.1, toe, false); for (const [z, d] of [[9.12, 0.66], [9.8, 0.64], [10.46, 0.53]]) { if (z < 9.5) { shZ(9.0, z, d, 0.12, 0.62, -1); B(8.978, z + 0.04, 0.02, d - 0.08, 0.8, 0.56, M.black, false); B(8.95, z + 0.1, 0.014, d - 0.2, 1.28, 0.014, M.steel, false); B(8.978, z + 0.04, 0.02, d - 0.08, 1.42, 0.32, M.black, false); shZ(9.0, z, d, 1.8, 0.56, -1, false); } else { shZ(9.0, z, d, 0.12, 0.76, -1); shZ(9.0, z, d, 0.92, 1.44, -1, false); } } aoBlob(9.1, 10.0, 0.7, 2.2, 0.5);
  rad(7.95, 10.94, 17, 'x', 0.13, 0.5);
  // háromágú lámpa; Pamutka tálkái a radiátornál; morzsák
  B(7.6, 9.6, 1.0, 0.03, 2.95, 0.02, M.black, false); for (const [x, y] of [[7.7, 2.1], [8.1, 2.05], [8.5, 2.0]]) { cyl(x, (y + 2.95) / 2 + 0.1, 9.62, 0.003, 0.003, 2.85 - y, M.black, 6); cyl(x, y + 0.09, 9.62, 0.03, 0.09, 0.18, M.black, 24); }
  const bowl = (x, z, c, f) => { const o = add(mesh(new THREE.CylinderGeometry(0.075, 0.09, 0.045, 32), std({ color: c, roughness: 0.3, env: 0.7 }), [x, 0.028, z])); void o; cyl(x, 0.051, z, 0.066, 0.066, 0.004, f, 28); }; B(7.38, 10.74, 0.5, 0.26, 0, 0.006, std({ color: '#7f8c92', roughness: 0.9 }), false);
  bowl(7.5, 10.87, '#f2efe8', std({ color: '#8a5a34', roughness: 1 })); bowl(7.74, 10.87, '#d9e4e8', std({ color: '#bcd6e2', roughness: 0.03, env: 1.6 })); for (let i = 0; i < 9; i++) ball(7.5 + (rnd() - 0.5) * 0.09, 0.056, 10.87 + (rnd() - 0.5) * 0.09, 0.008, std({ color: '#6e4526', roughness: 1 }));

  // ---------- por, morzsa a padlón ----------
  const crumbs = [];
  for (const r of LO2ROOMS) { const n = Math.round((r.x1 - r.x0) * (r.z1 - r.z0) * 9); for (let i = 0; i < n; i++) { const o = mesh(new THREE.SphereGeometry(0.0015 + rnd() * 0.0028, 5, 4), std({ color: r.id === 'konyha' ? (rnd() > 0.4 ? '#b98a4e' : '#6e4a28') : rnd() > 0.4 ? '#e6dfd2' : '#9a8f80', roughness: 1 }), [r.x0 + 0.2 + rnd() * (r.x1 - r.x0 - 0.4), 0.003, r.z0 + 0.2 + rnd() * (r.z1 - r.z0 - 0.4)], false, false); add(o); crumbs.push(o); } }
  // itt nincs fénykéve és lebegő por (a scene.js ezeket a neveket várja)
  const beams = new THREE.Group(), dust = new THREE.Group(); scene.add(beams, dust);
  return { sun, SUND: new THREE.Vector3().subVectors(sun.target.position, sun.position).normalize(), beams, dust, dustM: { uniforms: { t: { value: 0 }, k: { value: 1 } } }, sky, crumbs, obst: [] };
}
