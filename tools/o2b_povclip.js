// A felugró kis ablak mozgóképei (web/o2b/pov/clip/): a 3D jelenetből előre renderelve, hogy a dashboard ne akadjon.
// Előtte: (cd web && python3 -m http.server 8765)   node tools/o2b_povclip.js <R1|R2> <day|night> <kimeneti mappa a képkockáknak>
// Utána az ffmpeg-parancs a fájl végén. A jelenet változása után újra kell futtatni.
const {chromium}=require('playwright'),fs=require('fs');
(async()=>{const [,,r,l,dir]=process.argv,FPS=12,N=108,t0=r==='R1'?3:2;const b=await chromium.launch(),p=await b.newPage({viewport:{width:640,height:360}});
await p.goto(`http://localhost:8765/o2b/pov/index.html?r=${r}&still=1&nograin=1&t=${t0}&q=0.5&light=${l}&alt=${l==='day'?32:-20}&az=200&cloud=0.3&lamps=C2,C3,C4`);await p.waitForFunction('window.__still',{timeout:90000});fs.mkdirSync(dir,{recursive:true});
for(let i=0;i<N;i++){const d=await p.evaluate(t=>{window.__sc.frame(t,1/12);return document.getElementById('gl').toDataURL('image/jpeg',.92)},t0+i/FPS);fs.writeFileSync(`${dir}/${String(i).padStart(3,'0')}.jpg`,Buffer.from(d.split(',')[1],'base64'))}
await b.close();console.log(r,l,'kész')})();
// ffmpeg -framerate 12 -i <mappa>/%03d.jpg -filter_complex "[0]crop=iw*0.9:ih*0.9,scale=448:252,split[a][b];[a]trim=0:8,setpts=PTS-STARTPTS[m];[b]trim=8:9,setpts=PTS-STARTPTS[e];[m]split[m1][m2];[m1]trim=0:1,setpts=PTS-STARTPTS[s];[m2]trim=1:8,setpts=PTS-STARTPTS[r];[e][s]blend=all_expr='A*(1-T)+B*T'[x];[x][r]concat=n=2" -c:v libx264 -crf 27 -preset veryslow -pix_fmt yuv420p -movflags +faststart -an web/o2b/pov/clip/<r>-<l>.mp4
