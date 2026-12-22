const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {load,readWav,pitchAt,median,findWords}=require('./check-prosody.cjs');

const dir=path.resolve(process.argv[2]??path.join(__dirname,'../take-2'));
const take=load(dir), meta=take.timeline, {rate,signal}=take;
if(meta.prosodyRefinements)throw Error('Regenerate the candidate before applying the refinements again.');
const wavFile=path.join(dir,meta.rawAudioFile);
const question=findWords(take,7,'flying with friends');
const friend=question.at(-1);
const clipStart=Number((question[0].start-.075).toFixed(3));
const clipEnd=Number((friend.end-.23).toFixed(3));
const commandStart=friend.start-clipStart+.07;
const commands=[[0,1],[.08,1.025],[.14,1.055],[.20,1.085],[.26,1.115],[.38,1.115]]
  .map(([offset,pitch])=>`${(commandStart+offset).toFixed(3)} rubberband pitch ${pitch}`).join(';');
const trialFile=path.join(dir,'question-contour-test.wav');
const filter=`atrim=start=${clipStart}:end=${clipEnd},asetpts=PTS-STARTPTS,asetnsamples=n=120:p=0,asendcmd=c='${commands}',rubberband=tempo=1:pitch=1:formant=preserved:pitchq=consistency:smoothing=on:window=short`;
const cmd=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-i',wavFile,'-af',filter,'-ar',String(rate),'-ac','1','-c:a','pcm_s16le',trialFile],{stdio:'inherit',windowsHide:true});
if(cmd.status!==0)throw Error('Could not refine the question contour');
const trial=readWav(trialFile);
const beforePitch=[],afterPitch=[];
for(let t=friend.start+.25;t<=friend.start+.33;t+=.01){const before=pitchAt(signal,rate,t),after=pitchAt(trial.signal,trial.rate,t-clipStart);if(before&&after){beforePitch.push(before);afterPitch.push(after)}}
const beforeMedian=median(beforePitch),afterMedian=median(afterPitch);
if(!beforeMedian||!afterMedian||afterMedian<beforeMedian*1.045)throw Error('The new question contour did not produce the intended lift');
const pitched=new Float32Array(signal);
const clipIndex=Math.round(clipStart*rate),clipLength=Math.round((clipEnd-clipStart)*rate);
if(Math.abs(trial.signal.length-clipLength)>2)throw Error('Pitch refinement changed the clip length');
const fade=Math.round(.012*rate);
for(let i=0;i<clipLength;i++){
  const blend=Math.max(0,Math.min(1,i/fade,(clipLength-1-i)/fade));
  const changed=trial.signal[Math.min(i,trial.signal.length-1)];
  pitched[clipIndex+i]=pitched[clipIndex+i]*(1-blend)+changed*blend;
}

function quietRuns(audio,start,end){
  const step=Math.round(.01*rate),threshold=Math.pow(10,-43/20),runs=[];
  const first=Math.round(Math.max(0,start)*rate),last=Math.min(audio.length,Math.round(end*rate));
  let quiet=null;
  for(let i=first;i+step<=last;i+=step){
    let sum=0;for(let j=i;j<i+step;j++)sum+=audio[j]*audio[j];
    const rms=Math.sqrt(sum/step);
    if(rms<threshold){if(quiet===null)quiet=i;}
    else if(quiet!==null){if(i-quiet>=.10*rate)runs.push({start:quiet,end:i});quiet=null;}
  }
  if(quiet!==null&&last-quiet>=.10*rate)runs.push({start:quiet,end:last});
  return runs;
}

const adjustments=[
  {section:1,phrase:'log',keep:.23,label:'Meet Leaf Log statement'},
  {section:2,phrase:'account',keep:.11,label:'account into the next clause'},
  {section:7,phrase:'flying with friends',keep:.28,label:'question into the explanation'},
];
const cuts=[],report=[];
for(const instruction of adjustments){
  const word=findWords(take,instruction.section,instruction.phrase).at(-1);
  const target=word.end*rate;
  const runs=quietRuns(pitched,word.end-.65,word.end+.6);
  const distance=run=>Math.max(0,run.start-target,target-run.end);
  const run=runs.filter(r=>distance(r)<.11*rate).sort((a,b)=>distance(a)-distance(b)||(b.end-b.start)-(a.end-a.start))[0];
  if(!run)throw Error(`No safe quiet interval near ${instruction.label}`);
  const retain=Math.round(instruction.keep*rate);
  const removed=(run.end-run.start)-retain;
  if(removed<=0)continue;
  const left=Math.round(retain/2);
  const cut={start:run.start+left,end:run.end-(retain-left)};
  cuts.push(cut);
  report.push({phrase:instruction.label,quietBeforeMs:Math.round((run.end-run.start)/rate*1000),quietAfterMs:Math.round(retain/rate*1000),removedMs:Math.round(removed/rate*1000)});
}
cuts.sort((a,b)=>a.start-b.start);
const parts=[];let cursor=0;
for(const cut of cuts){
  const edge=Math.round(.006*rate);
  for(let i=0;i<edge;i++){
    pitched[cut.start-edge+i]*=1-i/edge;
    pitched[cut.end+i]*=i/edge;
  }
  parts.push(pitched.subarray(cursor,cut.start));cursor=cut.end;
}
parts.push(pitched.subarray(cursor));
const refined=new Float32Array(parts.reduce((sum,part)=>sum+part.length,0));
cursor=0;for(const part of parts){refined.set(part,cursor);cursor+=part.length;}
function revisedTime(seconds){const sample=Math.round(seconds*rate);let mapped=sample;for(const cut of cuts)mapped-=Math.max(0,Math.min(sample,cut.end)-cut.start);return Number((mapped/rate).toFixed(3));}
for(const section of meta.sections){section.start=revisedTime(section.start);section.end=revisedTime(section.end);for(const word of section.words){word.start=revisedTime(word.start);word.end=revisedTime(word.end);}}
const wav=Buffer.alloc(44+2*refined.length);wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(refined.length*2,40);
for(let i=0;i<refined.length;i++)wav.writeInt16LE(Math.round(Math.max(-1,Math.min(1,refined[i]))*32767),44+i*2);
const peaks=[],bucket=Math.round(rate*.035);
for(let i=0;i<refined.length;i+=bucket){let low=0,high=0;for(let j=i;j<Math.min(i+bucket,refined.length);j++){low=Math.min(low,refined[j]);high=Math.max(high,refined[j]);}peaks.push([Math.round(low*1000)/1000,Math.round(high*1000)/1000]);}
Object.assign(meta,{duration:refined.length/rate,bucketSeconds:bucket/rate,peaks,prosodyRefinements:{questionPitchHz:{before:Math.round(beforeMedian),after:Math.round(afterMedian)},silenceEdits:report,linkedPhrases:['drop in','when and where','friends and']}});
fs.writeFileSync(wavFile,wav);fs.writeFileSync(path.join(dir,'narration-timeline.json'),JSON.stringify(meta,null,2));
fs.unlinkSync(trialFile);
console.log(JSON.stringify(meta.prosodyRefinements,null,2));
console.log(`Refined take: ${meta.duration.toFixed(3)} seconds.`);
