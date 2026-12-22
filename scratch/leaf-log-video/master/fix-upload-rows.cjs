const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const {spawnSync} = require('node:child_process');
const ui = require('./ui.cjs');

async function main(){
  const directory=path.join(__dirname,'rendered');
  const logbook=await ui.logbookAssets();
  const rows=[2,4,5,7,8,9,10,11], files=[];
  for(const [i,index] of rows.entries()){
    const file=path.join(directory,`upload-row-${i}.png`);
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1518" height="82" viewBox="0 0 831 45">${logbook.row(index)}</svg>`;
    await sharp(Buffer.from(svg)).png().toFile(file);
    files.push(file);
  }
  const filters=rows.map((_,i)=>`[v${i}][${i+1}:v]overlay=902:${Math.round((267+i*44.8)*2)}:enable='gte(t,${(4.72+i*.18+.27).toFixed(4)})'[v${i+1}]`);
  filters.unshift('[0:v]null[v0]');
  const result=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-filter_complex_threads','2','-i',path.join(directory,'03-charge-and-auto-upload.mp4'),...files.flatMap(f=>['-i',f]),'-filter_complex',filters.join(';'),'-map','[v8]','-frames:v','436','-an','-c:v','h264_nvenc','-preset','p5','-rc','vbr','-cq','15','-b:v','0','-profile:v','high','-pix_fmt','yuv420p','-r','60',path.join(directory,'03-charge-and-auto-upload-rows.mp4')],{stdio:'inherit'});
  if(result.status!==0)throw new Error(`Upload overlay failed: ${result.status}`);
}
main().catch(e=>{console.error(e);process.exitCode=1;});
