const fs=require('node:fs');
const path=require('node:path');

function readWav(filename){
  const bytes=fs.readFileSync(filename);let p=12,rate,data;
  while(p+8<=bytes.length){const kind=bytes.toString('ascii',p,p+4),size=bytes.readUInt32LE(p+4),start=p+8;
    if(kind==='fmt ')rate=bytes.readUInt32LE(start+4);
    if(kind==='data'){data=bytes.subarray(start,start+size);break;}
    p=start+size+(size%2);
  }
  if(!data||!rate)throw Error('Missing WAV data');
  return {rate,signal:Float32Array.from({length:data.length/2},(_,i)=>data.readInt16LE(i*2)/32768)};
}

function pitchAt(signal,rate,center){
  const size=Math.round(rate*.040),start=Math.round(center*rate-size/2);
  if(start<0||start+size>=signal.length)return null;
  const frame=signal.subarray(start,start+size);
  let mean=0,power=0;for(const value of frame)mean+=value;mean/=frame.length;
  for(const value of frame)power+=(value-mean)**2;
  if(Math.sqrt(power/frame.length)<.012)return null;
  const min=Math.round(rate/420),max=Math.round(rate/100),scores=[];
  for(let lag=min;lag<=max;lag++){
    let xy=0,xx=0,yy=0;
    for(let i=0;i<size-lag;i++){const a=frame[i]-mean,b=frame[i+lag]-mean;xy+=a*b;xx+=a*a;yy+=b*b;}
    scores.push(xy/Math.sqrt(xx*yy));
  }
  const highest=Math.max(...scores);
  if(highest<.62)return null;
  const peak=scores.findIndex((v,i)=>i>0&&i<scores.length-1&&v>=scores[i-1]&&v>=scores[i+1]&&v>=Math.max(.64,highest*.88));
  const lag=peak===-1?scores.indexOf(highest):peak;
  return rate/(min+lag);
}

const median=values=>values.length?[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)]:null;
function load(dir){const timeline=JSON.parse(fs.readFileSync(path.join(dir,'narration-timeline.json'),'utf8'));const wav=readWav(path.join(dir,timeline.rawAudioFile??'leaf-log-narration-v2.wav'));return {timeline,...wav};}
function findWords(take,section,phrase){const words=take.timeline.sections[section-1].words;const tokens=phrase.toLowerCase().split(' ');const index=words.findIndex((w,i)=>tokens.every((token,j)=>words[i+j]?.text.toLowerCase().replace(/[.,?!]/g,'')===token));if(index<0)throw Error('Could not find '+phrase);return words.slice(index,index+tokens.length);}
function analyze(take,section,phrase){
  const words=findWords(take,section,phrase),start=words[0].start,end=words.at(-1).end;
  const pitch=[];for(let time=start+.015;time<end;time+=.012){const hz=pitchAt(take.signal,take.rate,time);if(hz)pitch.push({t:Number((time-start).toFixed(3)),hz:Math.round(hz)});}
  const gap=words.slice(1).map((word,i)=>Math.round((word.start-words[i].end)*1000));
  const part=Math.max(1,Math.round(pitch.length*.30));
  return {phrase,section,start,end,duration:Math.round((end-start)*1000),gaps:gap,firstPitch:median(pitch.slice(0,part).map(p=>p.hz)),lastPitch:median(pitch.slice(-part).map(p=>p.hz)),pitch};
}
module.exports={readWav,pitchAt,median,load,findWords,analyze};
if(require.main===module){
  const dirs=process.argv.slice(2);
  for(const dir of dirs){
    const take=load(dir);console.log('\n'+path.basename(dir));
    for(const [s,p] of [[1,'meet leaf log'],[1,'log'],[2,'account'],[3,'drop in'],[6,'when and where'],[7,'flying with friends'],[7,'friends']]){const row=analyze(take,s,p);console.log(JSON.stringify(row));}
    const last=take.timeline.sections[6].words;const index=last.findIndex((w,i)=>w.text.toLowerCase()==='friends'&&last[i+1]?.text.toLowerCase()==='and');if(index>=0)console.log('friends and',last.slice(index,index+2));
  }
}
