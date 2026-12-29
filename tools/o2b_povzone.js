// Nagy 3D nézet: a robot útja szobáról szobára; a megfelelő 3D épül fel, és a valódi nyomon megy. node tools/o2b_povzone.js   (8765-ös helyi szerver kell)
const {chromium}=require('playwright');(async()=>{const b=await chromium.launch(),p=await b.newPage({viewport:{width:1000,height:640}});let ok=0,bad=0;const say=(c,m)=>{c?ok++:(bad++,console.log('HIBA',m))};p.on('pageerror',e=>say(0,'oldalhiba '+e.message));
await p.goto('http://localhost:8765/o2b/?walker=0&povlite=1&pov=0');await p.waitForFunction('window.__o2bpov');
await p.evaluate(()=>{const st=window.__o2b.st;st.latest.R1={pink:'R1',online:true,ts:new Date().toISOString(),status:{state:'cleaning',cleaning:true,area_m2:7,minutes:9,battery:80}};const R=window.__o2bpov.rl,o=R.state,K=O2BScene.K;window.__go=a=>{window.__pt=a.map(q=>[q[0]*K,q[1]*K])};R.state=z=>z==='R1'&&window.__pt?{active:true,fl:'lo',to:window.__pt[window.__pt.length-1],path:window.__pt,at:Date.now(),meta:{}}:o.call(R,z)});
const f=()=>p.frames().find(x=>/pov\/index/.test(x.url()));
const chk=async(name,path,zone,label)=>{await p.evaluate(a=>window.__go(a),path);await p.evaluate(()=>{const P=window.__o2bpov;P.st.mode==='full'?P.sync():P.open('R1')});await p.waitForTimeout(700);await p.waitForFunction(()=>document.getElementById('povov').classList.contains('ready'),{timeout:50000}).catch(()=>say(0,name+': nem készült el'));await p.waitForTimeout(1500);
const r=await f().evaluate(()=>({u:location.search,l:window.__sc.liveInfo(),fl:window.__sc.info().floor,v:document.getElementById('v1').textContent,n:document.getElementById('livenote').hidden}));say(r.fl===zone,name+' szint '+r.fl);say(r.l.ok,name+' nem a valódi nyomon megy');say(r.v===label,name+' felirat '+r.v);say(r.n,name+' „nincs 3D” felirat')};
await chk('konyha',[[7.2,10.3],[7.8,10.5],[8.3,10.2],[8.4,9.8]],'lo2','Konyha');
await chk('előszoba',[[7.2,10.3],[6.6,9.8],[6.0,9.4],[5.9,8.6],[5.9,8.3]],'lo2','Előszoba');
await chk('nappali',[[3.4,4.4],[3.5,3.2],[3.4,2.4],[2.7,2.3]],'lo','Nappali');
console.log('povzone',ok,'OK',bad,'HIBA');await b.close()})()
