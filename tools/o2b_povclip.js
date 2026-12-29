// A felugró kis ablak mozgóképei (web/o2b/pov/clip/<szoba>-<day|night>.mp4 és .jpg): a 3D jelenetből előre renderelve, hogy a dashboard ne akadjon.
// Előtte: (cd web && python3 -m http.server 8765)   node tools/o2b_povclip.js <szoba> <day|night> <munkamappa>
// Szobák: nappali etkezo halo eloszoba konyha furdo_lent kamra | eloter kagylo gyerek furdo_fent. A jelenet változása után újra kell futtatni.
const {chromium}=require('playwright'),fs=require('fs'),{execFileSync}=require('child_process');const UP=['kagylo','gyerek','eloter','furdo_fent'];
(async()=>{const [,,r,l,root]=process.argv,FPS=12,N=108,t0=r==='nappali'?3:0.4,dir=`${root}/${r}-${l}`;const b=await chromium.launch(),p=await b.newPage({viewport:{width:640,height:360}});
await p.goto(`http://localhost:8765/o2b/pov/index.html?r=${UP.includes(r)?'R2':'R1'}&room=${r}&still=1&nograin=1&t=${t0}&q=0.5&light=${l}&alt=${l==='day'?32:-20}&az=200&cloud=0.3&lamps=C2,C3,C4`);await p.waitForFunction('window.__still',{timeout:90000});fs.mkdirSync(dir,{recursive:true});
for(let i=0;i<N;i++){const d=await p.evaluate(t=>{window.__sc.frame(t,1/12);return document.getElementById('gl').toDataURL('image/jpeg',.92)},t0+i/FPS);fs.writeFileSync(`${dir}/${String(i).padStart(3,'0')}.jpg`,Buffer.from(d.split(',')[1],'base64'))}
await b.close();
const out=`web/o2b/pov/clip/${r}-${l}`;      // 8 mp, a végén egy másodperces áttűnéssel varrat nélkül ismétlődik
execFileSync('ffmpeg',['-loglevel','error','-y','-framerate','12','-i',`${dir}/%03d.jpg`,'-filter_complex',"[0]crop=iw*0.88:ih*0.88,scale=448:252,split[a][b];[a]trim=0:8,setpts=PTS-STARTPTS[m];[b]trim=8:9,setpts=PTS-STARTPTS[e];[m]split[m1][m2];[m1]trim=0:1,setpts=PTS-STARTPTS[s];[m2]trim=1:8,setpts=PTS-STARTPTS[r];[e][s]blend=all_expr='A*(1-T)+B*T'[x];[x][r]concat=n=2",'-c:v','libx264','-crf','27','-preset','veryslow','-pix_fmt','yuv420p','-movflags','+faststart','-an',out+'.mp4']);
execFileSync('ffmpeg',['-loglevel','error','-y','-ss','1.5','-i',out+'.mp4','-frames:v','1','-q:v','5',out+'.jpg']);
console.log(r,l,'kész')})();
