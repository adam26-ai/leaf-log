const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const dir = process.argv[2] ? path.resolve(process.argv[2]) : __dirname;
const metaPath = path.join(dir,'narration-timeline.json');
const meta = JSON.parse(fs.readFileSync(metaPath,'utf8'));
const version=meta.version??'v2';
const raw = path.join(dir,meta.rawAudioFile??`leaf-log-narration-${version}.wav`);
const master = path.join(dir,`leaf-log-narration-${version}-master.wav`);

const measurement=spawnSync('ffmpeg',['-hide_banner','-i',raw,'-af','loudnorm=I=-18:TP=-1.5:LRA=8:print_format=json','-f','null','-'],{encoding:'utf8',windowsHide:true});
if(measurement.status!==0)throw new Error(measurement.stderr);
const match=measurement.stderr.match(/\{\s*"input_i"[\s\S]*?\}/);
if(!match)throw new Error('Could not read loudness measurement');
const m=JSON.parse(match[0]);
const filter=`loudnorm=I=-18:TP=-1.5:LRA=8:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true:print_format=summary`;
const render=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-i',raw,'-af',filter,'-ar','48000','-ac','1','-c:a','pcm_s16le',master],{stdio:'inherit',windowsHide:true});
if(render.status!==0)throw new Error('Could not master the audio');

const wav=fs.readFileSync(master);
let offset=12, pcm=null, rate=null;
while(offset+8<=wav.length){
  const type=wav.toString('ascii',offset,offset+4),size=wav.readUInt32LE(offset+4),start=offset+8;
  if(type==='fmt '){if(wav.readUInt16LE(start+2)!==1||wav.readUInt16LE(start+14)!==16)throw new Error('Expected mono PCM16');rate=wav.readUInt32LE(start+4);}
  if(type==='data'){pcm=wav.subarray(start,start+size);break;}
  offset=start+size+(size%2);
}
if(!pcm||!rate)throw new Error('Invalid mastered WAV');
const seconds=pcm.length/2/rate;
if(Math.abs(seconds-meta.duration)>.012)throw new Error('Mastering changed the speech timing');
const bucket=Math.round(rate*.035),peaks=[];
for(let i=0;i<pcm.length/2;i+=bucket){let low=0,high=0;for(let j=i;j<Math.min(i+bucket,pcm.length/2);j++){const sample=pcm.readInt16LE(j*2)/32768;low=Math.min(low,sample);high=Math.max(high,sample);}peaks.push([Math.round(low*1000)/1000,Math.round(high*1000)/1000]);}
Object.assign(meta,{duration:seconds,sampleRate:rate,bucketSeconds:bucket/rate,peaks,audioFile:path.basename(master),mastering:'Mono PCM 48 kHz, target -18 LUFS and -1.5 dBTP.'});
fs.writeFileSync(metaPath,JSON.stringify(meta,null,2));
console.log(`Mastered ${seconds.toFixed(3)}s at ${rate} Hz and regenerated its waveform.`);
