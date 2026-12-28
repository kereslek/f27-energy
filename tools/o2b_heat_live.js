// O2B: visszaszámláló a gázfűtés kártyáján, valódi lefolyással (hamis szerver, 6 mp-es késéssel; a termosztáthoz nem nyúl).
// Előtte: (cd web && python3 -m http.server 8765)   node tools/o2b_heat_live.js <desk|i13|se>
const {chromium,devices}=require('playwright');const os=require('os');
const server=`(function(){var N=Date.now(),H={room_c:21.5,set_c:21,goal:21.5,heat:false,power:true,auto:false},cmd=null,at=function(ms){return new Date(ms).toISOString()},since=N-40*60000,lag=6000;
window.__H=H;window.__sel=0;function H1(){return{pink:'H1',ts:at(Date.now()),online:true,status:Object.assign({},H)}}
function th(p,t,chg,on){return{pink:p,ts:at(N),online:on!==false,status:{va_temperature:t*10,va_humidity:41,_chg:Math.round((N-chg*36e5)/1000)}}}
var L=[th('T1',22.6,130),th('T2',22.4,.5),th('T3',21,300,false),th('T4',21,300,false),th('T5',20.2,1),th('T6',21.1,2)];
var hist=[];for(var i=6;i>0;i--){var t=N-i*36e5,on=i%2===0;hist.push([t,on])}
function data(t){if(t==='device_latest')return L.concat([H1()]);if(t==='heat_cmd'){if(!cmd)return hist.map(function(x,i){return{id:i,status:'done',created_at:at(x[0])}});var d=Date.now()-cmd.t;return{id:9,status:d>2500?'done':'running'}}
if(t==='heat_log')return hist.reduce(function(a,x){return a.concat([{ts:at(x[0]-6e4),heat:!x[1]},{ts:at(x[0]+7000),heat:x[1]}])},[]).concat([{ts:at(since),heat:H.heat}]).reverse();
if(t==='app_users')return{user_id:'u',role:'owner',name:'T'};if(t==='heat_daily')return[{day:new Date().toISOString().slice(0,10),on_s:14340,cov_s:5e4,starts:7}];if(t==='heat_service')return[{day:'2026-10-07'}];
if(t==='devices')return[['T1','nappali'],['T2','etkezo'],['T3','halo'],['T4','konyha'],['T5','kagylo'],['T6','gyerek']].map(function(x){return{pink:x[0],role:'thermo',room:x[1],label:'Hőmérő, '+x[1]}});return[]}
function Q(t){var one=false,eq=null,P={};['select','gte','lte','lt','in','order','limit','is','neq','not','or'].forEach(function(m){P[m]=function(){return P}});P.eq=function(k,v){eq=[k,v];return P};['insert','update','delete','upsert'].forEach(function(m){P[m]=function(){return P}});
P.maybeSingle=P.single=function(){one=true;return P};P.then=function(a,b){var d=data(t);if(eq&&eq[0]==='pink'&&Array.isArray(d))d=d.filter(function(x){return x.pink===eq[1]});if(one&&Array.isArray(d))d=d[0]||null;return Promise.resolve({data:d,error:null}).then(a,b)};return P}
var ses={user:{id:'u',email:'t@example.com'},access_token:'x'};window.supabase={createClient:function(){return{from:Q,rpc:function(n,a){if(n==='heat_set'){cmd={t:Date.now()};setTimeout(function(){H.goal=a.p_temp;H.set_c=a.p_temp>H.room_c?Math.ceil(a.p_temp*2)/2:Math.ceil(a.p_temp*2)/2-.5},2300);setTimeout(function(){H.heat=a.p_temp>H.room_c;since=Date.now()},lag);return Promise.resolve({data:9,error:null})}return Promise.resolve({data:null,error:null})},
auth:{getSession:function(){return Promise.resolve({data:{session:ses}})},getUser:function(){return Promise.resolve({data:{user:ses.user}})},onAuthStateChange:function(f){setTimeout(function(){f('INITIAL_SESSION',ses)},10);return{data:{subscription:{unsubscribe:function(){}}}}},signOut:function(){return Promise.resolve({})}},channel:function(){return{on:function(){return this},subscribe:function(){return this}}},removeChannel:function(){}}}}})();`;
(async()=>{const n=process.argv[2]||'i13',b=await chromium.launch();let ok=0,bad=0;const chk=(c,t)=>{if(c)ok++;else{bad++;console.log(n,'HIBA',t)}};
const p=await(await b.newContext(n==='desk'?{viewport:{width:1440,height:900}}:devices[n==='se'?'iPhone SE':'iPhone 13'])).newPage();p.on('pageerror',e=>chk(0,'oldalhiba '+e.message));const shot=x=>p.screenshot({path:os.tmpdir()+`/hl-${n}-${x}.png`});
await p.route('**/*',r=>{const u=r.request().url();if(u.includes('/o2b/config.js'))return r.fulfill({contentType:'text/javascript',body:"window.F27_CONFIG={supabaseUrl:'https://mock.invalid',supabaseKey:'k'};"});if(/supabase\.js/.test(u))return r.fulfill({contentType:'text/javascript',body:server});return u.startsWith('http://localhost')?r.continue():r.abort()});
await p.goto('http://localhost:8765/o2b/?walker=0&pov=0');await p.waitForTimeout(1500);
if(n!=='desk'){await p.click('#c-in');await p.waitForTimeout(400);chk(await p.isVisible('#tsheet'),'a bent csempe a Hő lapra visz');chk(!(await p.evaluate(()=>['routine','top','stage'].some(i=>getComputedStyle(document.getElementById(i)).visibility!=='hidden'))),'a lap mögül kilátszik valami')}
const card=p.locator('.hcard:visible').first(),st=()=>card.locator('.hst').textContent(),line=()=>card.locator('.hline').textContent();await card.scrollIntoViewIfNeeded();
chk(/most nem fűt · 1 ó/.test(await st()),'mióta: '+await st());await shot('0');
if(n!=='desk'){const t=await p.textContent('#tbody');chk(/3 hőmérő nem mér/.test(t)&&/Nappali5 nap/.test(t),'beragadt és halott hőmérők külön: '+t.slice(-160));chk(/termosztát 21,5°-ot mér/.test(t),'étkező két mérése')}
for(const[dir,key,k,re]of[['on','PageUp',1,/indul… \d+ mp/],['off','PageDown',2,/leáll… \d+ mp/]]){
await p.locator('[data-ht=open]:visible').first().click();await p.waitForTimeout(400);await p.focus('#htknob');for(let i=0;i<k;i++)await p.keyboard.press(key);
const h=await p.locator('#hthold').boundingBox();await p.mouse.move(h.x+h.width/2,h.y+20);await p.mouse.down();await p.waitForTimeout(1950);await p.mouse.up();
const a=await st();chk(re.test(a),dir+' visszaszámláló: '+a);chk(+a.match(/\d+/)?.[0]===8||+a.match(/\d+/)?.[0]===7,dir+' a mért késésből indul: '+a);await shot(dir+'1');await p.waitForTimeout(3300);const c=await st();chk(re.test(c)&&+c.match(/\d+/)[0]<+a.match(/\d+/)[0],dir+' csökken: '+c);chk(!(await p.isVisible('#htp')),dir+' nincs kettős jelzés');chk(/átvette/.test(await line()),dir+' szöveg: '+await line());await shot(dir+'2');
await p.waitForTimeout(3300);const d=await st();chk(dir==='on'?/most fűt · 1 p/.test(d):/most nem fűt · 1 p/.test(d),dir+' vége: '+d);await shot(dir+'3')}
await p.waitForTimeout(12500);await p.evaluate(()=>{__H.set_c=22;__H.goal=21.6});await p.waitForTimeout(10500);chk(/^indul…$/.test(await st()),'a Kali saját indítása: '+await st());await shot('kali');
console.log(n,'OK',ok,'HIBA',bad);await b.close()})()
