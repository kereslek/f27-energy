// Hőmérő-grafikon teszt (web/js/thermo.js). Kell: python3 -m http.server 8791 a web/ mappából, és <mappa>/fix.json
// ({now, chart: a thermo_chart() válasza, doors, wx}). Futtatás: node tools/f27_thermo_test.js desk|i13|se <mappa> [demo]
const {chromium,devices}=require('playwright');const fs=require('fs');const m=process.argv[2],S=process.argv[3],F=JSON.parse(fs.readFileSync(S+'/fix.json'));
(async()=>{const b=await chromium.launch();const c=await b.newContext(m==='desk'?{viewport:{width:1440,height:900}}:m==='se'?{...devices['iPhone SE']}:{...devices['iPhone 13']});
const p=await c.newPage();let bad=0,ok=0;const chk=(x,t)=>{x?ok++:(bad++,console.log(m,'HIBA',t))};p.on('pageerror',e=>chk(0,'oldalhiba '+e.message));
const N=Date.parse(F.now)+18*60000;await p.clock.install({time:N});
const T='A'.repeat(43),SS='B'.repeat(43);let ses=0;const now=()=>new Date(N).toISOString(),exp=new Date(N+30*864e5).toISOString();const L=F.chart.rows[F.chart.rows.length-1];
const dl=[['X5',{switch:true,cur_power:31300}],['X7',{switch:true,cur_power:18000}],['P',{switch_1:true,switch_2:true,switch_3:true}],['1',{va_temperature:223}],['2',{va_temperature:211}],['3',{va_temperature:260}],['13',{va_temperature:21,va_humidity:40}],['4',{va_temperature:235}],['12',{va_temperature:253}],['6',{doorcontact_state:false}],['7',{doorcontact_state:false}],['8',{doorcontact_state:false}],['10',{doorcontact_state:false}],['X8',{switch:true,cur_power:0}],['X9',{switch:false,cur_power:0}],['G',{}],['5',{doorcontact_state:false}],['9',{doorcontact_state:false}]].map(x=>({pink:x[0],ts:now(),online:true,status:{...x[1],_upd:Math.floor(N/1000)}}));
let fail=false;
await p.route('**/*',async r=>{const u=r.request().url(),h=r.request().headers();
 if(u.endsWith('/config.js'))return r.fulfill({contentType:'text/javascript',body:'window.F27_CONFIG={supabaseUrl:"https://x.supabase.co",supabaseKey:"k"}'});
 if(u.startsWith('http://localhost'))return r.continue();if(!u.includes('x.supabase.co'))return r.abort();
 const H={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'};
 if(r.request().method()==='OPTIONS')return r.fulfill({status:200,headers:H});
 const J=x=>r.fulfill({status:200,headers:H,contentType:'application/json',body:JSON.stringify(x)});const n=u.split('/v1/')[1].split('?')[0];
 const base={duration_s:2592000,now:now(),group:true,full:true,expires_at:exp,started:now()};
 if(n==='rpc/share_open'){if(h['x-share-session']===SS&&ses)return J({...base,ok:true});if(r.request().postDataJSON().p_ping)return J({...base,ok:true,pending:true});ses=1;return J({...base,ok:true,session:SS});}
 if(n==='rpc/thermo_chart')return fail?r.fulfill({status:500,headers:H,body:'{}'}):J(F.chart);
 if(n==='rpc/stove_target')return J({off:0.5,guest:true});if(n==='rpc/device_scales')return J([{pink:'13',meta:{va_temperature:{scale:0}}}]);
 if(n==='device_latest')return J(dl);if(n==='weather_hourly')return J(F.wx);
 if(n==='device_status')return J(u.includes('X5')?F.doors.concat([{pink:'X8',ts:new Date(N-5*36e5).toISOString(),online:true,status:{switch:true,cur_power:15000}},{pink:'X8',ts:new Date(N-4.4*36e5).toISOString(),online:true,status:{switch:true,cur_power:0}}]):F.doors);
 return J([])});
if(process.argv[4]==='demo'){await p.goto('http://localhost:8791/index.html');}else{
await p.goto('http://localhost:8791/index.html#s='+T);await p.locator('.f27a-hi .f27a-btn').click();}
await p.clock.runFor(6000);await p.waitForTimeout(1500);
if(m!=='desk'){const q=p.locator('button:visible',{hasText:/Áttekintés|Élő/}).first();await q.click();await p.clock.runFor(800);await p.waitForTimeout(300);}
const sel=(m==='desk'?'':'#f27-ovsheet ')+'.ov-temps button:visible';
chk(await p.locator(sel).count()===6,'6 csempe '+await p.locator(sel).count());
const pk=['1','2','3','4','12','13'];
for(let i=0;i<6;i++){await p.locator(sel).nth(i).click();const d=p.locator('.th-card');await p.waitForTimeout(250);chk(await d.count()===1,'nyit '+pk[i]);
 const t=await d.innerText();chk(!/undefined|NaN|null/.test(t),'NaN '+pk[i]);chk(/Mi várható/.test(t)&&/Mi történt/.test(t),'tartalom');
 chk(await p.locator('.th-fc').count()===1,'joslat '+pk[i]);
 const g=await p.evaluate(()=>{const c=document.querySelector('.th-card'),r=c.getBoundingClientRect(),x=document.querySelector('.th-x').getBoundingClientRect(),bad=[...c.querySelectorAll('button,strong,h2,.th-now,em')].filter(e=>{const r=document.createRange();r.selectNodeContents(e);const a=r.getBoundingClientRect(),b=e.getBoundingClientRect();return a.right>b.right+.5||a.left<b.left-.5}).concat([...c.querySelectorAll('em')].filter(e=>e.getBoundingClientRect().right>r.right+1)).map(e=>e.textContent);return{w:c.scrollWidth-c.clientWidth,x:x.width,top:r.top,bot:innerHeight-r.bottom,bad,nan:/NaN/.test(c.innerHTML)}});
 chk(g.w<=0&&g.x>=44&&g.top>=0&&g.bot>=0&&!g.bad.length&&!g.nan,'elrendezes '+pk[i]+JSON.stringify(g));
 await p.screenshot({path:`${S}/th-${m}-${pk[i]}${process.argv[4]||''}.png`});
 if(i===1){await p.locator('.th-b').evaluate(e=>e.parentElement.scrollTop=9999);await p.screenshot({path:`${S}/th-${m}-2b.png`});await p.locator('.th-b').evaluate(e=>e.parentElement.scrollTop=0);}
 if(i%3===0)await p.locator('.th-x').click();else if(i%3===1)await p.keyboard.press('Escape');else if(m==='desk')await p.mouse.click(5,450);else await p.touchscreen.tap(100,8);
 await p.waitForTimeout(80);chk(await p.locator('.th-ov').count()===0,'zar '+pk[i]);}
await p.locator(sel).nth(1).click();await p.waitForTimeout(200);
const B=await p.locator('.th-svg').boundingBox();
for(const [f,re] of [[.3,/mért/],[.9,/várható/]]){m==='desk'?await p.mouse.move(B.x+B.width*f,B.y+80):await p.touchscreen.tap(B.x+B.width*f,B.y+80);await p.waitForTimeout(60);const t=await p.locator('.th-read').innerText();chk(re.test(t),'leolvasas '+t);if(f>.5)console.log(m,t)}
await p.screenshot({path:`${S}/th-${m}-ujj.png`});
for(const h of [48,12]){await p.locator(`[data-h="${h}"]`).click();chk(await p.locator(`[data-h="${h}"][aria-pressed=true]`).count()===1,'tav');if(h===48)await p.screenshot({path:`${S}/th-${m}-48.png`});}
await p.locator('[data-p="3"]').click();chk(/Kályha mögött/.test(await p.locator('.th-card h2').innerText()),'valt');
await p.keyboard.press('ArrowRight');chk(/Fürdő/.test(await p.locator('.th-card h2').innerText()),'nyil');
await p.clock.runFor(61000);chk(await p.locator('.th-card').count()===1,'frissul');
await p.locator('[data-dev]').click();await p.waitForTimeout(300);chk(await p.locator('.th-ov').count()===0,'eszkoz');
if(process.argv[4]!=='demo'){fail=true;await p.reload();await p.clock.runFor(6000);await p.waitForTimeout(1200);if(m!=='desk'){await p.locator('button:visible',{hasText:/Áttekintés|Élő/}).first().click();await p.clock.runFor(800);await p.waitForTimeout(300);}await p.locator(sel).nth(1).click();await p.waitForTimeout(600);const t=await p.locator('.th-card').innerText();/*previous*/chk(/nem sikerült betölteni/.test(t)&&!/NaN|undefined/.test(t),'hiba-allapot '+t.slice(0,300));}
console.log(m,process.argv[4]||'',ok+' OK',bad+' hiba');await b.close()})().catch(e=>{console.log(m,'BUKTA',e.message);process.exit(1)});
