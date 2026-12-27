// O2B: a gázfűtés hőfokának állítása. Egy érintés nem elég, a húzás + nyomva tartás igen. Előtte: (cd web && python3 -m http.server 8765)
// Demó mód: valódi termosztáthoz nem nyúl.   node tools/o2b_heat.js <desk|phone>
const {chromium,devices}=require('playwright');const os=require('os');
(async()=>{const m=process.argv[2],b=await chromium.launch();let ok=0,bad=0;const chk=(c,t)=>{if(c)ok++;else{bad++;console.log(m,'HIBA',t)}};
const p=await(await b.newContext(m==='desk'?{viewport:{width:1440,height:900}}:devices[process.argv[3]||'iPhone 13'])).newPage();p.on('pageerror',e=>chk(0,'oldalhiba '+e.message));
await p.route('**/*',r=>{const u=r.request().url();return u.startsWith('http://localhost')&&!u.includes('config.js')?r.continue():r.abort()});
await p.goto('http://localhost:8765/o2b/?walker=0&pov=0');await p.waitForTimeout(1300);if(m!=='desk'){await p.click('#tabbar [data-tab=heat]');await p.waitForTimeout(400)}
const open=p.locator('[data-ht=open]:visible').first(),card=p.locator('.hcard:visible').first(),to=()=>p.getAttribute('#htknob','aria-valuenow');
await open.scrollIntoViewIfNeeded();await card.screenshot({path:os.tmpdir()+`/ht-${m}-card.png`});chk(/21,5°/.test(await card.textContent()),'kiinduló hőfok');
await open.click();await p.waitForTimeout(300);chk(await p.isVisible('#htbox'),'nyílik');chk(await p.isDisabled('#hthold'),'küldés tiltva, amíg nem tekerte');
const d=await p.locator('#htdial').boundingBox(),k=d.width/240,at=(t,r=92)=>{const a=(-135+(t-16)/8*270)*Math.PI/180;return[d.x+(120+r*Math.sin(a))*k,d.y+(120-r*Math.cos(a))*k]};
await p.mouse.click(...at(18));chk(await to()==='21.5','a körre koppintás ne állítson');await p.mouse.click(...at(21.5));chk(await to()==='21.5','a gombra koppintás ne állítson');
await p.mouse.move(...at(21.5));await p.mouse.down();for(const t of[21.7,21.9,22.1,22.4,22.5])await p.mouse.move(...at(t));await p.mouse.up();chk(await to()==='22.5','húzás: '+await to());
await p.screenshot({path:os.tmpdir()+`/ht-${m}.png`});const f=await p.evaluate(()=>{const r=document.getElementById('htbox').getBoundingClientRect(),e=document.getElementById('htbox');return r.top>=0&&r.bottom<=innerHeight&&r.right<=innerWidth&&e.scrollWidth<=e.clientWidth+1&&e.scrollHeight<=e.clientHeight+1});chk(f,'elfér');
await p.click('#hthold');await p.waitForTimeout(300);chk(await p.isVisible('#htbox')&&await p.isEnabled('#hthold'),'egy koppintás ne küldjön');
const h=await p.locator('#hthold').boundingBox();await p.mouse.move(h.x+h.width/2,h.y+20);await p.mouse.down();await p.waitForTimeout(900);await p.mouse.up();await p.waitForTimeout(1300);chk(await p.isEnabled('#hthold'),'rövid nyomás ne küldjön');
await p.focus('#htknob');await p.keyboard.press('ArrowDown');chk(await to()==='22','nyíl');for(let i=0;i<30;i++)await p.keyboard.press('ArrowUp');chk(await to()==='24','felső határ');for(let i=0;i<4;i++)await p.keyboard.press('ArrowDown');
await p.mouse.move(h.x+h.width/2,h.y+20);await p.mouse.down();await p.waitForTimeout(2000);await p.mouse.up();chk(!(await p.isVisible('#htbox'))&&await p.isVisible('#htp'),'küldés után kis jelzőre vált');chk(/22,0?° elküldve/.test(await p.textContent('#htp')),'jelző: elküldve');await p.screenshot({path:os.tmpdir()+`/ht-${m}-p1.png`});
await p.waitForTimeout(700);chk(/22,0?° beállítva/.test(await p.textContent('#htp')),'jelző: beállítva '+await p.textContent('#htp'));chk(/Beállítva22,0?°/.test(await card.textContent()),'a kártya követi: '+(await card.textContent()).slice(0,60));await p.waitForTimeout(2300);chk(/fűtés (megy tovább|elindult)/i.test(await p.textContent('#htp')),'jelző: fűtés '+await p.textContent('#htp'));
const q=await p.locator('#htp').boundingBox(),vw=await p.evaluate(()=>innerWidth);chk(q.x>=0&&q.x+q.width<=vw&&q.height<90,'jelző elfér');await p.screenshot({path:os.tmpdir()+`/ht-${m}-p2.png`});await p.click('#htp [data-ht=px]');chk(!(await p.isVisible('#htp')),'jelző ✕');
await p.locator('[data-ht=svc]:visible').first().click();await p.fill('#htday','2026-10-20');await p.click('[data-ht=save]');await p.waitForTimeout(300);chk(/Tisztítás óta/.test(await card.textContent()),'tisztítás napja');await card.screenshot({path:os.tmpdir()+`/ht-${m}-card2.png`});
console.log(m,'OK',ok,'HIBA',bad);await b.close()})();
