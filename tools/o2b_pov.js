// O2B: a porszívó-szem kis ablaka és teljes nézete, ✕ gombbal. Előtte: (cd web && python3 -m http.server 8765)
const {chromium,devices}=require('playwright');(async()=>{const b=await chromium.launch();for(const [n,o] of [['asztal',{viewport:{width:1440,height:900}}],['telefon',{...devices['iPhone 13'],deviceScaleFactor:1.2}]]){const p=await(await b.newContext(o)).newPage();
await p.goto('http://localhost:8765/o2b/?walker=0&povlite=1');await p.waitForTimeout(3500);
const hit=()=>p.evaluate(()=>{const x=document.getElementById('b-povx'),r=x.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===x});
console.log(n,'kis ablak ✕:',await hit());await p.screenshot({path:`${require('os').tmpdir()}/pov-${n}.png`,timeout:20000}).catch(()=>{});
const r=await p.evaluate(()=>{const r=document.getElementById('b-povx').getBoundingClientRect();return[r.x+r.width/2,r.y+r.height/2]});await p.mouse.click(...r);await p.waitForTimeout(300);console.log(n,'bezárult:',await p.evaluate(()=>document.getElementById('povov').hidden));
await p.evaluate(()=>window.__o2bpov.open('R2'));await p.waitForTimeout(800);console.log(n,'teljes nézet ✕:',await hit());await p.evaluate(()=>window.__o2bpov.close());await p.close()}await b.close()})()
