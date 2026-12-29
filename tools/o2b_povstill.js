// Állóképek a 3D szobákból (ellenőrzés): node tools/o2b_povstill.js <day|night> <mappa> <szoba[:mp,mp]> ...   Előtte: (cd web && python3 -m http.server 8765)
const {chromium}=require('playwright'),fs=require('fs');const UP=['kagylo','gyerek','eloter','furdo_fent'];
(async()=>{const [,,l,dir,...rooms]=process.argv;fs.mkdirSync(dir,{recursive:true});const b=await chromium.launch();
for(const q of rooms){const [r,ts]=q.split(':'),p=await b.newPage({viewport:{width:640,height:360}});p.on('pageerror',e=>console.log(r,'HIBA',e.message));p.on('console',m=>m.type()==='error'&&console.log(r,m.text().slice(0,300)));
const t=(ts||'1,5,9').split(',').map(Number);await p.goto(`http://localhost:8765/o2b/pov/index.html?r=${UP.includes(r)?'R2':'R1'}&room=${r}&still=1&nograin=1&t=${t[0]}&q=0.5&light=${l}&alt=${l==='day'?32:-20}&az=200&cloud=0.3&lamps=C2,C3,C4`);await p.waitForFunction('window.__still',{timeout:90000});
for(const x of t){const d=await p.evaluate(t=>{window.__renderAt(t);return document.getElementById('gl').toDataURL('image/jpeg',.9)},x);fs.writeFileSync(`${dir}/${r}-${l}-${x}.jpg`,Buffer.from(d.split(',')[1],'base64'))}await p.close()}
await b.close();console.log('kész')})();
