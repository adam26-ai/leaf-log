import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { phonemize } from 'phonemizer';
import * as ort from 'onnxruntime-node';

const engine = path.dirname(fileURLToPath(import.meta.url));
const planPath = process.argv[2] ? path.resolve(process.argv[2]) : null;
const plan = planPath ? JSON.parse(await fs.readFile(planPath, 'utf8')) : null;
const outDir = planPath ? path.dirname(planPath) : path.resolve(engine, '..');
const version = plan?.version ?? 'v2';
const rawAudioFile = `leaf-log-narration-${version}.wav`;
const sampleRate = 24000;
const voice = plan?.voice ?? 'af_heart';
const speed = plan?.speed ?? .92;
const vocab = JSON.parse(await fs.readFile(path.join(engine, 'model/tokenizer.json'), 'utf8')).model.vocab;

const feedback = plan ? null : await fs.readFile(path.join(outDir, 'source-feedback.md'), 'utf8');
const sections = plan?.sections ?? feedback.split(/^## /m).slice(1).map((body, index) => {
  const [, title] = body.match(/^\d{2}\. (.+?) \(\d+:\d+–\d+:\d+\)/) ?? [];
  const [, revised] = body.match(/\*\*Narration \(revised\)\*\*\s*\r?\n([\s\S]*?)\r?\n\s*\*\*Visuals and clips\*\*/) ?? [];
  const [, visual] = body.match(/\*\*Visuals and clips\*\*\s*\r?\n([\s\S]*?)\r?\n\s*\*\*Script comments\*\*/) ?? [];
  const [, notes] = body.match(/\*\*Visual comments\*\*\s*\r?\n([\s\S]*)$/) ?? [];
  if (!title || !revised) throw new Error(`Cannot parse scene ${index + 1}`);
  return {
    id: index + 1,
    title,
    narration: revised.trim().replace(/\s+/g, ' ').replace('designed to specifically to work', 'designed specifically to work'),
    visuals: visual?.trim() ?? '',
    visualNotes: notes?.trim() === '—' ? '' : notes?.trim() ?? '',
  };
});

if (sections.length !== 10) throw new Error(`Expected ten sections, got ${sections.length}`);

function normalizePhonemes(value) {
  const normalized = value.replace(/ʲ/g, 'j').replace(/r/g, 'ɹ').replace(/x/g, 'k').replace(/ɬ/g, 'l')
    .replace(/vˈɛɹɪˌoʊ/g, 'vˈɛɹiˌoʊ');
  return Array.from(normalized).filter(ch => ch in vocab && ch !== '$').join('');
}

async function sounds(text) {
  return normalizePhonemes((await phonemize(text, 'en-us')).join(' '));
}

const wordCache = new Map();
async function wordSounds(word) {
  if (!wordCache.has(word)) wordCache.set(word, await sounds(word));
  return wordCache.get(word);
}

// eSpeak sometimes merges short adjacent words (for example "with the") or
// changes their vowels in context. Align the isolated-word phonemes to the
// contextual phoneme sequence without altering the contextual reading.
async function alignWords(words, contextual) {
  const expected = [];
  for (let word = 0; word < words.length; word++) {
    const phonemes = await wordSounds(words[word]);
    for (const char of Array.from(phonemes)) if (!/[\sˈˌ]/u.test(char)) expected.push({ char, word });
  }
  const actual = Array.from(contextual).map((char, index) => ({ char, index })).filter(part => !/[\sˈˌ]/u.test(part.char));
  const n = expected.length, m = actual.length;
  const distance = Array.from({ length: n+1 }, () => new Int16Array(m+1));
  for (let i=1;i<=n;i++) distance[i][0]=i;
  for (let j=1;j<=m;j++) distance[0][j]=j;
  for(let i=1;i<=n;i++) for(let j=1;j<=m;j++) {
    distance[i][j] = Math.min(distance[i-1][j]+1, distance[i][j-1]+1,
      distance[i-1][j-1]+(expected[i-1].char===actual[j-1].char?0:1));
  }
  const assignments = Array.from({ length: words.length }, () => []);
  let i=n,j=m;
  while(i || j) {
    if(i&&j&&distance[i][j]===distance[i-1][j-1]+(expected[i-1].char===actual[j-1].char?0:1)) {
      assignments[expected[i-1].word].push(actual[j-1].index); i--; j--;
    } else if(j&&distance[i][j]===distance[i][j-1]+1) {
      const owner=expected[Math.max(0,i-1)]?.word ?? 0;
      assignments[owner].push(actual[j-1].index); j--;
    } else {
      i--;
    }
  }
  const chars=Array.from(contextual);
  let previousEnd=0;
  return words.map((word,index) => {
    const values=assignments[index];
    let start=values.length?Math.min(...values):previousEnd;
    const end=values.length?Math.max(...values)+1:start;
    while(start>previousEnd&&/[ˈˌ]/u.test(chars[start-1])) start--;
    previousEnd=end;
    return { text:word, start, end };
  });
}

function joinedPhonemes(contextual, sourceWords, ranges, phrases) {
  const chars=Array.from(contextual);
  const changes=[];
  const normalized=sourceWords.map(word=>word.toLowerCase().replace(/[^a-z']/g,''));
  for(const phrase of phrases) {
    const tokens=phrase.toLowerCase().split(/\s+/u);
    for(let start=0;start<=normalized.length-tokens.length;start++) {
      if(!tokens.every((token,index)=>normalized[start+index]===token)) continue;
      const last=start+tokens.length-1;
      for(let index=start;index<last;index++) {
        for(let i=ranges[index].end;i<ranges[index+1].start;i++) if(chars[i]===' ') changes.push({start:i,end:i+1,replacement:''});
      }
      for(let index=start;index<=last;index++) {
        if(normalized[index]!=='and') continue;
        const range=ranges[index];
        const original=chars.slice(range.start,range.end).join('');
        if(/^[ˈˌ]?[æɐə]nd$/u.test(original)) changes.push({start:range.start,end:range.end,replacement:'ən'});
      }
    }
  }
  for(const change of changes.sort((a,b)=>b.start-a.start)) chars.splice(change.start,change.end-change.start,...Array.from(change.replacement));
  return chars.join('');
}

async function prepare(section) {
  const text=section.narration;
  let phones='';
  const words=[];
  const parts=text.match(/[^,.;!?]+|[,.;!?]+/g) ?? [];
  for(const [partIndex,part] of parts.entries()) {
    if(/^[,.;!?]+$/.test(part)) { phones+=part; continue; }
    const trimmed=part.trim();
    if(!trimmed) continue;
    if(phones && /^\s/u.test(part)) phones+=' ';
    const sourceWords=trimmed.split(/\s+/u);
    let contextual=await sounds(trimmed);
    let ranges=await alignWords(sourceWords,contextual);
    const joined=joinedPhonemes(contextual,sourceWords,ranges,section.links??[]);
    if(joined!==contextual) {
      contextual=joined;
      ranges=await alignWords(sourceWords,contextual);
    }
    const intonation=section.intonation?.find(rule=>rule.word.toLowerCase()===sourceWords.at(-1).toLowerCase()&&rule.punctuation===parts[partIndex+1]);
    if(intonation) {
      contextual+=intonation.mark;
      ranges.at(-1).end+=Array.from(intonation.mark).length;
    }
    const offset=Array.from(phones).length;
    words.push(...ranges.map(word=>({...word,start:word.start+offset,end:word.end+offset})));
    phones+=contextual;
  }
  // Reattach punctuation to the display tokens, while keeping alignment to the
  // spoken words. The spelling is the edited script rather than an IPA transcript.
  const display=text.match(/\S+/g) ?? [];
  if(display.length!==words.length) throw new Error(`Text and phoneme words differ: ${text}`);
  words.forEach((word,index)=>{word.text=display[index]});
  return { phones, words };
}

const model=await ort.InferenceSession.create(path.join(engine,'model/onnx/model_quantized.onnx'),{
  executionProviders:['cpu'], intraOpNumThreads:4, graphOptimizationLevel:'all',
});
const voiceBytes=await fs.readFile(path.join(engine,'node_modules/kokoro-js/voices',`${voice}.bin`));
const styles=new Float32Array(voiceBytes.buffer,voiceBytes.byteOffset,voiceBytes.byteLength/4);

function silenceWindows(audio) {
  const step=Math.round(sampleRate*.01);
  const windows=[];
  for(let start=0;start<audio.length;start+=step) {
    const end=Math.min(start+step,audio.length);
    let power=0;
    for(let i=start;i<end;i++) power+=audio[i]*audio[i];
    windows.push({start,end,rms:Math.sqrt(power/(end-start))});
  }
  const max=Math.max(...windows.map(window=>window.rms));
  const threshold=Math.max(.003,max*.052);
  const voiceWindows=windows.filter(window=>window.rms>=threshold);
  if(!voiceWindows.length) throw new Error('Neural model produced no audible speech');
  return {windows,threshold,first:voiceWindows[0].start,last:voiceWindows.at(-1).end};
}

function editSilences(audio, windows) {
  const start=Math.max(0,windows.first-Math.round(sampleRate*.045));
  const end=Math.min(audio.length,windows.last+Math.round(sampleRate*.09));
  const cuts=[];
  let quiet=null;
  for(const window of windows.windows) {
    if(window.end<=start||window.start>=end) continue;
    if(window.rms<windows.threshold) {
      if(quiet===null) quiet=window.start;
    } else if(quiet!==null) {
      // Keep the full natural pauses, except unusually long silent gaps. A
      // 0.48-second gap still leaves room for a sentence boundary or breath.
      const length=window.start-quiet;
      if(length>sampleRate*.78 && quiet>windows.first && window.start<windows.last) {
        cuts.push({start:quiet+Math.round(sampleRate*.24),end:window.start-Math.round(sampleRate*.24)});
      }
      quiet=null;
    }
  }
  let cursor=start;
  const parts=[];
  for(const cut of cuts) {parts.push(audio.subarray(cursor,cut.start));cursor=cut.end;}
  parts.push(audio.subarray(cursor,end));
  const edited=new Float32Array(parts.reduce((total,part)=>total+part.length,0));
  let pos=0;
  for(const part of parts){edited.set(part,pos);pos+=part.length;}
  function mapSample(sample) {
    let mapped=sample-start;
    for(const cut of cuts) mapped-=Math.max(0,Math.min(sample,cut.end)-cut.start);
    return Math.max(0,Math.min(edited.length,mapped));
  }
  return {audio:edited,mapSample,cuts:cuts.length};
}

const assembled=[];
const timeline=[];
let sampleCursor=0;
function addGap(seconds) {
  const gap=new Float32Array(Math.round(sampleRate*seconds));
  assembled.push(gap); sampleCursor+=gap.length;
}
addGap(.14);

for(const section of sections) {
  const {phones,words}=await prepare(section);
  const ids=[0,...Array.from(phones).map(char=>vocab[char]),0];
  if(ids.length>512) throw new Error(`Section ${section.id} exceeds model context (${ids.length} tokens)`);
  const vectorStart=Math.min(ids.length-2,509)*256;
  const style=styles.slice(vectorStart,vectorStart+256);
  const result=await model.run({
    input_ids:new ort.Tensor('int64',BigInt64Array.from(ids,BigInt),[1,ids.length]),
    style:new ort.Tensor('float32',style,[1,256]),
    speed:new ort.Tensor('float32',new Float32Array([section.speed??speed]),[1]),
  });
  const audio=Float32Array.from(result.waveform.data);
  const durations=Array.from(result.durations.data,raw=>Math.max(1,Math.round(Number(raw))));
  if(durations.length!==ids.length) throw new Error('Model did not return one duration per phoneme');
  const boundaries=[0];
  for(const frames of durations) boundaries.push(boundaries.at(-1)+frames);
  const samplesPerFrame=audio.length/boundaries.at(-1);
  const signal=silenceWindows(audio);
  // The alignment begins at the leading model pad. Anchor the initial word to
  // the measured onset, keeping the model's duration distribution thereafter.
  const onsetOffset=Math.max(-sampleRate*.2,Math.min(sampleRate*.2,signal.first-boundaries[1]*samplesPerFrame));
  const edited=editSilences(audio,signal);
  const sectionStart=sampleCursor/sampleRate;
  const aligned=words.map((word,index)=>{
    const start=edited.mapSample(boundaries[word.start+1]*samplesPerFrame+onsetOffset);
    const end=edited.mapSample(boundaries[word.end+1]*samplesPerFrame+onsetOffset);
    return {index,text:word.text,start:Number(((sampleCursor+start)/sampleRate).toFixed(3)),end:Number(((sampleCursor+Math.max(start,end))/sampleRate).toFixed(3))};
  });
  assembled.push(edited.audio);
  sampleCursor+=edited.audio.length;
  const sectionEnd=sampleCursor/sampleRate;
  timeline.push({...section,start:sectionStart,end:sectionEnd,words:aligned});
  console.log(`${String(section.id).padStart(2,'0')} ${section.title}: ${(sectionEnd-sectionStart).toFixed(2)}s, ${words.length} words, ${edited.cuts} long internal gaps shortened`);
  if(section.id<sections.length) addGap(.19);
}
addGap(.32);

const audio=new Float32Array(sampleCursor);
let cursor=0;
for(const part of assembled){audio.set(part,cursor);cursor+=part.length;}
let peak=0;
for(const value of audio) peak=Math.max(peak,Math.abs(value));
const multiplier=.92/peak;
for(let i=0;i<audio.length;i++) audio[i]*=multiplier;

const wav=Buffer.alloc(44+2*audio.length);
wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(sampleRate,24);
wav.writeUInt32LE(sampleRate*2,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);
wav.write('data',36);wav.writeUInt32LE(audio.length*2,40);
for(let i=0;i<audio.length;i++) wav.writeInt16LE(Math.round(Math.max(-1,Math.min(1,audio[i]))*32767),44+i*2);
await fs.writeFile(path.join(outDir,rawAudioFile),wav);

const peaks=[];
const bucket=Math.round(sampleRate*.035);
for(let i=0;i<audio.length;i+=bucket){
  let low=0,high=0;
  for(let j=i;j<Math.min(i+bucket,audio.length);j++){low=Math.min(low,audio[j]);high=Math.max(high,audio[j]);}
  peaks.push([Math.round(low*1000)/1000,Math.round(high*1000)/1000]);
}
const review={version,rawAudioFile,scriptNotes:plan?.scriptNotes,voice,model:'Kokoro-82M v1.0 (timestamped ONNX)',sampleRate,duration:audio.length/sampleRate,bucketSeconds:bucket/sampleRate,peaks,sections:timeline,alignment:'Word times estimated from the neural model’s phoneme durations and anchored to measured audio onsets. Waveform time selection is exact.'};
await fs.writeFile(path.join(outDir,'narration-timeline.json'),JSON.stringify(review,null,2));
console.log(`Created ${review.duration.toFixed(2)} seconds of narration with ${timeline.reduce((n,s)=>n+s.words.length,0)} aligned words.`);
