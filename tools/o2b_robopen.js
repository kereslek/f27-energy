// O2B: a robotablak megnyitáskor nem villan fel, ha egyik robot sem megy (hamis szerver, lassú válasszal). Előtte: (cd web && python3 -m http.server 8765)
// node tools/o2b_robopen.js i13|desk
const {chromium,devices}=require('playwright');
const server=`(function(){window.__R={R1:{state:'charged',cleaning:false,battery:100},R2:{state:'charging',cleaning:false,battery:90,area_m2:10,minutes:12}};window.__age=0;
function data(t){if(t==='device_latest')return['R1','R2'].map(function(p){return{pink:p,ts:new Date(Date.now()-window.__age).toISOString(),online:true,status:Object.assign({},window.__R[p])}}).concat([{pink:'H1',ts:new Date().toISOString(),online:true,status:{room_c:21.5,set_c:21,goal:21.5,heat:false,power:true,auto:false}}]);if(t==='app_users')return{user_id:'u',role:'owner',name:'T'};return[]}
function Q(t){var one=false,P={};['select','gte','lte','lt','in','eq','order','limit','is','neq','not','or','insert','update','delete','upsert'].forEach(function(m){P[m]=function(){return P}});P.maybeSingle=P.single=function(){one=true;return P};
P.then=function(a,b){return new Promise(function(r){setTimeout(r,t==='device_latest'?window.__lag:20)}).then(function(){var d=data(t);if(one&&Array.isArray(d))d=d[0]||null;return{data:d,error:null}}).then(a,b)};return P}
window.__lag=2600;var ses={user:{id:'u',email:'t@example.com'},access_token:'x'};window.supabase={createClient:function(){return{from:Q,rpc:function(){return Promise.resolve({data:null,error:null})},functions:{invoke:function(){return Promise.resolve({data:null,error:null})}},
channel:function(){var c={on:function(){return c},subscribe:function(){return c}};return c},removeChannel:function(){},auth:{getSession:function(){return Promise.resolve({data:{session:ses}})},getUser:function(){return Promise.resolve({data:{user:ses.user}})},onAuthStateChange:function(f){setTimeout(function(){f('INITIAL_SESSION',ses)},400);return{data:{subscription:{unsubscribe:function(){}}}}}}}}}})()`;
(async()=>{const n=process.argv[2]||'i13',b=await chromium.launch();let ok=0,bad=0;const chk=(c,t)=>{c?ok++:(bad++,console.log(n,'HIBA',t))};
const p=await(await b.newContext(n==='desk'?{viewport:{width:1440,height:900}}:devices['iPhone 13'])).newPage();p.on('pageerror',e=>chk(0,'oldalhiba '+e.message));
await p.addInitScript(()=>{window.__seen=[];setInterval(()=>{const o=document.getElementById('povov');if(o&&!o.hidden)window.__seen.push(document.getElementById('povcap').textContent)},60)});
await p.route('**/*',r=>{const u=r.request().url();if(u.includes('/o2b/config.js'))return r.fulfill({contentType:'text/javascript',body:"window.F27_CONFIG={supabaseUrl:'https://mock.invalid',supabaseKey:'k'};"});if(/supabase\.js/.test(u))return r.fulfill({contentType:'text/javascript',body:server});return u.startsWith('http://localhost')?r.continue():r.abort()});
await p.goto('http://localhost:8765/o2b/?walker=0&povlite=1');await p.waitForTimeout(6000);chk(await p.evaluate(()=>window.__o2b.st.live),'nem él az adat');
const seen=()=>p.evaluate(()=>{const a=[...new Set(window.__seen)];window.__seen=[];return a}),poll=()=>p.evaluate(()=>{window.__lag=50;document.dispatchEvent(new Event('visibilitychange'))}),vis=()=>p.isVisible('#povov');
let s=await seen();chk(!s.length,'megnyitáskor felvillant: '+s);
await p.evaluate(()=>{__R.R2={state:'cleaning',cleaning:true,battery:80,area_m2:3,minutes:4};__age=3600e3});await poll();await p.waitForTimeout(1800);chk(!await vis(),'egyórás adatra felugrott');
await p.evaluate(()=>{__age=0});await poll();await p.waitForTimeout(1800);chk(await vis()&&/R2 takarít/.test(await p.textContent('#povcap')),'valódi takarításnál nem jött fel');
await p.evaluate(()=>{document.getElementById('htd').hidden=false});chk(!await vis(),'a hőfok-ablakot takarja');await p.evaluate(()=>{document.getElementById('htd').hidden=true});chk(await vis(),'bezárás után nem jött vissza');
await p.evaluate(()=>{__R.R2={state:'charging',cleaning:false,battery:78,area_m2:10,minutes:12}});await p.waitForTimeout(20);await poll();await p.waitForTimeout(600);chk(/R2 végzett/.test(await p.textContent('#povcap')),'nincs végzett');await p.waitForTimeout(7300);chk(!await vis(),'nem tűnt el');await seen();
// háttérben aludt lap: közben rég véget ért
await p.evaluate(()=>{__R.R2={state:'cleaning',cleaning:true,battery:80,area_m2:3,minutes:4}});await poll();await p.waitForTimeout(1800);chk(await vis(),'második indulás');await seen();
await p.evaluate(()=>{const o=Date.now;Date.now=()=>o()+3600e3;__R.R2={state:'charging',cleaning:false,battery:78,area_m2:10,minutes:12}});await poll();await p.waitForTimeout(900);s=await seen();chk(!await vis()&&!s.some(x=>/végzett/.test(x)),'visszatéréskor végzett: '+s);
console.log(n,'OK',ok,'HIBA',bad);await b.close()})()
