const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const sharp = require('sharp');

const dir = __dirname;
const captureDir = path.join(dir, 'captures');
const workDir = path.join(dir, 'rendered');
const scenes = JSON.parse(fs.readFileSync(path.join(dir, 'overview-scenes.json'), 'utf8'));
const duration = scenes.reduce((total, scene) => total + scene.seconds, 0);
const width = 1280;
const height = 720;
const fps = 30;
const blue = '#0099ff';
const lime = '#d8ff00';
const ink = '#16242d';
const pale = '#eef4f7';
const root = path.resolve(dir, '../..');

fs.mkdirSync(workDir, { recursive: true });

function ffmpeg(args) {
  const run = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    stdio: 'inherit', windowsHide: true,
  });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`FFmpeg exited with ${run.status}`);
}

function escapeXml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function text(value, x, y, size, color = ink, weight = 600, anchor = 'start') {
  return `<text x="${x}" y="${y}" font-family="Arial, sans-serif" font-size="${size}" fill="${color}" font-weight="${weight}" text-anchor="${anchor}">${escapeXml(value)}</text>`;
}

function image(data, x, y, w, h, fit = 'meet', extra = '') {
  return `<image href="${data}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid ${fit}" ${extra}/>`;
}

function pngUri(filename) {
  return `data:image/png;base64,${fs.readFileSync(filename).toString('base64')}`;
}

const logo = pngUri(path.join(root, 'public', 'leaf-log-capsule.png'));
const defs = `<defs>
  <linearGradient id="light" x1="0" x2="1" y1="0" y2="1"><stop stop-color="#f8fbfc"/><stop offset="1" stop-color="#e2edf4"/></linearGradient>
  <linearGradient id="dark" x1="0" x2="1" y1="0" y2="1"><stop stop-color="#182832"/><stop offset="1" stop-color="#0c141a"/></linearGradient>
  <linearGradient id="shade" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".65"/></linearGradient>
  <filter id="shadow" x="-20%" y="-20%" width="145%" height="155%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#17354b" flood-opacity=".12"/></filter>
</defs>`;

function svg(content) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${defs}${content}</svg>`;
}

async function screenshot(name, crop) {
  let processor = sharp(path.join(captureDir, `${name}.jpg`));
  if (crop) processor = processor.extract(crop);
  const result = await processor.jpeg({ quality: 95 }).toBuffer({ resolveWithObject: true });
  return { data: `data:image/jpeg;base64,${result.data.toString('base64')}`, w: result.info.width, h: result.info.height };
}

function fitted(photo, x, y, w, h) {
  const scale = Math.min(w / photo.w, h / photo.h);
  const iw = photo.w * scale;
  const ih = photo.h * scale;
  return { x: x + (w - iw) / 2, y: y + (h - ih) / 2, w: iw, h: ih };
}

function panel(photo, x, y, w, h) {
  const r = fitted(photo, x, y, w, h);
  return `<rect x="${r.x-10}" y="${r.y-10}" width="${r.w+20}" height="${r.h+20}" rx="12" fill="#fff" filter="url(#shadow)"/>${image(photo.data,r.x,r.y,r.w,r.h)}`;
}

function leftTitle(lines, detail = []) {
  return `<rect x="65" y="224" width="55" height="5" rx="2" fill="${blue}"/>`
    + lines.map((line, i) => text(line, 65, 292 + i*53, 46, ink, 700)).join('')
    + detail.map((line, i) => text(line, 67, 323 + lines.length*53 + i*31, 23, '#496371', 400)).join('');
}

function check(x, y, r = 20) {
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="${lime}"/><path d="M ${x-r*.43} ${y} l ${r*.31} ${r*.31} l ${r*.6} ${-r*.63}" stroke="${ink}" fill="none" stroke-width="${r*.15}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

async function stillFrame(name, body) {
  const file = path.join(workDir, `${name}.jpg`);
  await sharp(Buffer.from(svg(body))).jpeg({ quality: 94, chromaSubsampling: '4:4:4' }).toFile(file);
  return file;
}

function encodeStill(file, name, seconds, zoom = false) {
  const output = path.join(workDir, `${name}.mp4`);
  const vf = zoom
    ? `scale=2560:1440,zoompan=z='min(1.035,1+on*0.00019)':x='iw/2-iw/(2*zoom)':y='ih/2-ih/(2*zoom)':d=${Math.round(seconds*fps)}:s=1280x720:fps=30,setsar=1`
    : 'setsar=1';
  ffmpeg(['-loop','1','-i',file,'-vf',vf,'-t',String(seconds),'-r','30','-an','-c:v','libx264','-preset','ultrafast','-crf','19','-pix_fmt','yuv420p',output]);
  return output;
}

async function splitStill(name, asset, title, detail, seconds, crop) {
  const photo = await screenshot(asset, crop);
  const content = `<rect width="1280" height="720" fill="url(#light)"/>${leftTitle(title,detail)}${panel(photo,490,48,730,624)}`;
  return encodeStill(await stillFrame(name, content), name, seconds);
}

async function wideStill(name, asset, title, seconds, crop, markup = '') {
  const photo = await screenshot(asset, crop);
  const content = `<rect width="1280" height="720" fill="${pale}"/>`
    + (title ? `<rect x="46" y="29" width="38" height="4" fill="${blue}"/>${text(title,46,72,31,ink,700)}` : '')
    + panel(photo, 35, title ? 90 : 15, 1210, title ? 599 : 690) + markup;
  return encodeStill(await stillFrame(name, content), name, seconds);
}

const clamp = value => Math.max(0, Math.min(1, value));
const ease = value => clamp(value)**2 * (3 - 2*clamp(value));

function fileIcon(x, y, opacity = 1, size = 1) {
  return `<g transform="translate(${x} ${y}) scale(${size})" opacity="${opacity}"><path d="M -26 -33 H 12 L 27 -18 V 31 Q 27 38 20 38 H -19 Q -26 38 -26 31 Z" fill="#fff" stroke="${blue}" stroke-width="2.5"/><path d="M 12 -33 V -18 H 27" fill="#d6ecfb" stroke="${blue}" stroke-width="2.5"/>${text('IGC',0,9,18,'#007dcc',700,'middle')}</g>`;
}

function cartoonFrame(time) {
  const insertion = ease((time-.35)/1.65);
  const charging = ease((time-1.85)/.4);
  const transfer = ease((time-2.35)/.55);
  const done = ease((time-7.0)/.4);
  const plugY = 730 - 199 * insertion;
  const files = [0, 1, 2].map(index => {
    const progress = clamp((time - 2.6 - index*.69)/2.6);
    const opacity = ease(progress*9)*ease((1-progress)*9)*transfer*(1-done);
    return fileIcon(lerp(455, 882, progress), 385 - 17*Math.sin(Math.PI*progress), opacity, .83);
  }).join('');
  const arcs = [0,1,2].map(index => {
    const x=480+index*43, h=26+index*30;
    const opacity = transfer*(.25+.65*Math.sin(time*4-index*.9)**2)*(1-done*.65);
    return `<path d="M ${x} ${274-h} Q ${x+h*.9} 274 ${x} ${274+h}" fill="none" stroke="${blue}" stroke-width="6" stroke-linecap="round" opacity="${opacity}"/>`;
  }).join('');
  return svg(`<rect width="1280" height="720" fill="url(#light)"/>
    <rect x="60" y="57" width="46" height="4" rx="2" fill="${blue}"/>
    ${text('Automatic Wi-Fi upload',60,106,39,ink,700)}
    <g filter="url(#shadow)">
      <path d="M 211 189 Q 211 137 252 133 H 334 Q 378 137 390 189 L 400 470 Q 401 518 371 529 H 235 Q 205 525 205 491 Z" fill="#cbea00" stroke="#a8bd05" stroke-width="3"/>
      <rect x="231" y="210" width="144" height="218" rx="19" fill="#6c801e" stroke="#9cb314" stroke-width="6"/>
      <rect x="242" y="220" width="122" height="196" rx="10" fill="#344227"/>
      <g opacity="${charging}">
        <rect x="272" y="260" width="62" height="105" rx="7" stroke="#cce93f" stroke-width="4" fill="none"/>
        <rect x="290" y="251" width="26" height="9" rx="3" fill="#cce93f"/>
        <path d="M 308 277 L 288 316 H 304 L 297 348 L 319 308 H 303 Z" fill="#cce93f"/>
        ${text('Leaf Log',303,394,15,'#d6ec62',600,'middle')}
      </g>
      <circle cx="295" cy="478" r="24" fill="#253137" stroke="#adca05" stroke-width="4"/>
      <circle cx="295" cy="478" r="12" fill="#3e5053"/>
      <rect x="333" y="457" width="9" height="29" rx="4" fill="#4f6120"/>
      <rect x="347" y="461" width="8" height="22" rx="4" fill="#4f6120"/>
      <circle cx="363" cy="472" r="4" fill="#4f6120"/>
      <rect x="332" y="520" width="41" height="10" rx="5" fill="#26343b"/>
    </g>
    <g transform="translate(352 ${plugY})"><path d="M 0 28 V 220" stroke="#2e363b" stroke-width="23" stroke-linecap="round"/><rect x="-15" y="-10" width="30" height="14" rx="5" fill="#c3c9cb" stroke="#49565d" stroke-width="2"/><rect x="-24" y="0" width="48" height="51" rx="9" fill="#26343b"/></g>
    <path d="M 444 385 H 900" stroke="${blue}" stroke-width="2" stroke-dasharray="5 10" opacity="${.38*transfer*(1-done)}"/>
    <circle cx="465" cy="274" r="5" fill="${blue}" opacity="${transfer}"/>${arcs}${files}
    <g opacity="${.48+.52*transfer}"><rect x="844" y="213" width="355" height="303" rx="21" fill="#fff" stroke="#d5e3ec" stroke-width="2" filter="url(#shadow)"/>
      ${image(logo, 911, 258, 220, 83)}
      <g opacity="${1-done}">${fileIcon(1021,395,1,1.05)}</g>
      <g opacity="${done}">${check(1021,395,27)}</g>
      ${text(done>.5?'Uploaded':'Flight logs',1021,474,25,ink,600,'middle')}
    </g>
  `);
}

function lerp(a, b, amount) { return a + (b-a)*amount; }

async function animation(name, seconds, renderer) {
  const output = path.join(workDir, `${name}.mp4`);
  const encoder = spawn('ffmpeg', ['-hide_banner','-loglevel','error','-y','-f','image2pipe','-framerate','30','-vcodec','mjpeg','-i','pipe:0','-an','-c:v','libx264','-preset','ultrafast','-crf','19','-pix_fmt','yuv420p',output], { stdio:['pipe','inherit','inherit'], windowsHide:true });
  const finished = once(encoder,'close');
  for (let frame = 0; frame < Math.round(seconds*fps); frame++) {
    const jpeg = await sharp(Buffer.from(renderer(frame/fps))).jpeg({quality:92}).toBuffer();
    if (!encoder.stdin.write(jpeg)) await once(encoder.stdin,'drain');
  }
  encoder.stdin.end();
  const [code] = await finished;
  if (code !== 0) throw new Error(`Animation render failed: ${code}`);
  return output;
}

function escapeConcat(file) { return file.replaceAll('\\','/').replaceAll("'","'\\''"); }

function motion(name, folder, seconds, crop, from = 0) {
  const timing = JSON.parse(fs.readFileSync(path.join(captureDir,folder,'timings.json'),'utf8'));
  const list = path.join(workDir,`${folder}-frames.txt`);
  const contents = timing.map((frame,i) => {
    const next = timing[i+1]?.ms ?? frame.ms+55;
    return `file '${escapeConcat(path.join(captureDir,folder,frame.file))}'\nduration ${Math.max(.033,(next-frame.ms)/1000).toFixed(4)}`;
  });
  contents.push(`file '${escapeConcat(path.join(captureDir,folder,timing.at(-1).file))}'`);
  fs.writeFileSync(list,contents.join('\n')+'\n');
  const output=path.join(workDir,`${name}.mp4`);
  const vf=`crop=${crop.width}:${crop.height}:${crop.left}:${crop.top},scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=0xf2f6f8,fps=30,setsar=1`;
  ffmpeg(['-f','concat','-safe','0','-i',list,'-ss',String(from),'-t',String(seconds),'-vf',vf,'-an','-c:v','libx264','-preset','ultrafast','-crf','19','-pix_fmt','yuv420p',output]);
  return output;
}

function concatFiles(files, output) {
  const list = path.join(workDir,`${path.basename(output)}.txt`);
  fs.writeFileSync(list,files.map(file=>`file '${escapeConcat(file)}'`).join('\n')+'\n');
  ffmpeg(['-f','concat','-safe','0','-i',list,'-c','copy',output]);
}

function musicTrack(filename) {
  // Original restrained instrumental, with soft plucked notes, pads and bass.
  // No outside recordings or copyrighted music are used.
  const rate=44100, length=rate*duration, L=new Float32Array(length), R=new Float32Array(length);
  const beat=.625, bar=beat*4;
  const progressions=[[50,57,62,66],[47,54,59,62],[43,55,59,62],[45,57,61,64]];
  function note(midi,start,seconds,volume,pan,type) {
    const f=440*Math.pow(2,(midi-69)/12), startSample=Math.floor(start*rate), count=Math.min(Math.floor(seconds*rate),length-startSample);
    const left=Math.sqrt((1-pan)/2),right=Math.sqrt((1+pan)/2);
    for(let i=0;i<count;i++) {
      const t=i/rate, tail=Math.min(1,(seconds-t)/.19);
      let envelope, sample;
      if(type==='pad') {
        envelope=Math.min(1,t/.33)*Math.min(1,(seconds-t)/.7);
        sample=Math.sin(2*Math.PI*f*t)+.12*Math.sin(2*Math.PI*f*2*t)+.06*Math.sin(2*Math.PI*f*3.004*t);
      } else {
        envelope=Math.min(1,t/.022)*Math.exp(-t/(type==='bass'?.63:.49))*tail;
        sample=Math.sin(2*Math.PI*f*t)+.20*Math.sin(2*Math.PI*f*2*t)+.055*Math.sin(2*Math.PI*f*3*t);
      }
      const value=volume*envelope*sample;
      L[startSample+i]+=value*left;
      R[startSample+i]+=value*right;
    }
  }
  for(let b=0;b*bar<duration;b++) {
    const start=b*bar, chord=progressions[b%progressions.length];
    chord.forEach((m,i)=>note(m,start,bar+.25,.037,(i-1.5)*.28,'pad'));
    note(chord[0]-12,start,1.3,.075,-.02,'bass');
    note(chord[0]-12,start+2*beat,1.0,.047,.03,'bass');
    [0,1,2,1,3,2,1,2].forEach((index,i)=>note(chord[index]+12,start+i*beat*.5,.62,.052+(i%4===0?.012:0),i%2===0?-.25:.25,'pluck'));
  }
  const wav=Buffer.alloc(44+length*4);
  wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(2,22);wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*4,28);wav.writeUInt16LE(4,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(length*4,40);
  for(let i=0;i<length;i++) {
    const t=i/rate, fade=Math.min(1,t/1.8,(duration-t)/2.8), level=.82*fade;
    wav.writeInt16LE(Math.round(Math.max(-1,Math.min(1,L[i]*level))*32767),44+i*4);
    wav.writeInt16LE(Math.round(Math.max(-1,Math.min(1,R[i]*level))*32767),46+i*4);
  }
  fs.writeFileSync(filename,wav);
}

async function main() {
  const clips=[];
  const bigMapCrop={left:145,top:76,width:1280,height:808};
  const replayCrop={left:145,top:76,width:1280,height:665};
  const overviewCrop={left:0,top:0,width:881,height:520};
  const landscape=await screenshot('landscape-photo');
  const opening=`${image(landscape.data,0,0,1280,720,'slice')}<rect y="350" width="1280" height="370" fill="url(#shade)"/>${image(logo,57,47,245,92)}${text('Your flights, logged beautifully.',58,605,47,'#fff',700)}`;
  clips.push(encodeStill(await stillFrame('opening',opening),'opening',4.5,true));
  clips.push(motion('opening-map','friends-playback',3.5,bigMapCrop,0));
  console.log('Rendered opening');

  clips.push(await animation('cartoon-upload',8.5,cartoonFrame));
  const upload=await screenshot('logbook-mission');
  const uploadResult=`<rect width="1280" height="720" fill="url(#light)"/>${image(logo,60,50,185,70)}${text('Straight into your logbook.',60,186,46,ink,700)}${panel(upload,75,253,1130,340)}<circle cx="1111" cy="519" r="23" stroke="${blue}" stroke-width="3" fill="none"/><path d="M 1111 543 V 575 L 1080 592" fill="none" stroke="${blue}" stroke-width="3" stroke-linecap="round"/>${text('Auto-uploaded from Leaf',1185,619,28,'#007dcc',700,'end')}${check(817,610,17)}`;
  clips.push(encodeStill(await stillFrame('upload-result',uploadResult),'upload-result',4.5));
  console.log('Rendered upload animation');

  const add=await screenshot('add-flight');
  const addFrame=`<rect width="1280" height="720" fill="url(#light)"/>${leftTitle(['Add a flight'],['IGC recordings from','any flight recorder'])}${panel(add,490,48,730,624)}`;
  clips.push(await animation('add-flight',4,time=>{
    const progress=ease((time-.5)/1.9);
    const opacity=ease((time-.15)/.4)*(1-ease((time-2.45)/.4));
    return svg(addFrame+fileIcon(lerp(1140,855,progress),lerp(179,360,progress),opacity,1));
  }));
  clips.push(await splitStill('manual-entry','manual-entry',['Enter flights','by hand'],['Keep the flights','you remember.'],3.2));
  clips.push(await splitStill('csv-import','csv-import',['Import an','existing logbook'],['Bring your history','along in CSV format.'],3.8));
  console.log('Rendered flight entry');

  clips.push(await wideStill('logbook-overview','logbook-overview','Your flying history',4,overviewCrop));
  clips.push(await wideStill('filter-menu','logbook-filter-menu','Find any flight',3,{left:0,top:0,width:880,height:620}));
  clips.push(await wideStill('mission-filter','logbook-mission','Your flights at Mission Peak',3));
  clips.push(await wideStill('trophies','logbook-trophies','Celebrate your personal bests',4,{left:0,top:0,width:881,height:540}));
  console.log('Rendered logbook');

  clips.push(await wideStill('route-overview','flight-stats-and-route','',3,bigMapCrop));
  clips.push(motion('ridge-motion','ridge-playback',8.3,replayCrop));
  clips.push(await wideStill('max-altitude','maximum-altitude','Jump to your highest point',3.2,bigMapCrop));
  clips.push(await wideStill('xc-route','xc-route','Explore your XC route',2.5,bigMapCrop));
  console.log('Rendered flight analysis');

  clips.push(await wideStill('photo-gallery','photo-gallery','Photos along your track',3,{left:145,top:76,width:1280,height:813}));
  const selfie=await screenshot('selfie-photo',{left:8,top:30,width:566,height:735});
  const photoScene=`<rect width="1280" height="720" fill="url(#dark)"/>${image(selfie.data,674,0,554,720,'meet')}<rect x="74" y="226" width="48" height="5" fill="${blue}"/>${text('Remember the',74,303,52,'#fff',700)}${text('moment.',74,366,52,'#fff',700)}`;
  clips.push(encodeStill(await stillFrame('selfie',photoScene),'selfie',5));
  clips.push(await splitStill('notes','notes-card',['Flight notes'],['Make a record of','what you learned.'],2));
  console.log('Rendered photos and notes');

  clips.push(motion('two-pilots','friends-playback',7.5,bigMapCrop,.6));
  clips.push(await wideStill('friend-selected','friend-selected','Follow a friend',3,bigMapCrop));
  clips.push(await wideStill('day-before','day-before','Relive the day',2.5,replayCrop));
  clips.push(await wideStill('day-expanded','day-expanded','See the whole flying day',4,{left:145,top:76,width:1280,height:692}));
  clips.push(await wideStill('earlier-takeoff','earlier-launch','Jump to an earlier takeoff',2,bigMapCrop));
  clips.push(await wideStill('feed','friends-feed','Catch up with friends',4));
  console.log('Rendered friends and whole-day replay');

  clips.push(await wideStill('site-map','mission-peak-site','Community flying sites',5));
  clips.push(await wideStill('site-boundary','mission-peak-site','Map your local launch and landing areas',3,{left:340,top:127,width:821,height:605}));
  const visibility=await screenshot('visibility-options');
  for(const [index,caption] of ['Private','Friends only','Public'].entries()) {
    const choiceX=[314,640,967][index];
    const sharing=`<rect width="1280" height="720" fill="url(#light)"/><rect x="60" y="85" width="42" height="5" fill="${blue}"/>${text('You choose who sees your flights.',60,158,47,ink,700)}${panel(visibility,80,240,1120,270)}<rect x="${choiceX-156}" y="391" width="312" height="67" rx="9" fill="none" stroke="${blue}" stroke-width="4"/>${text(caption,640,585,33,ink,700,'middle')}`;
    clips.push(encodeStill(await stillFrame(`privacy-${index}`,sharing),`privacy-${index}`,3));
  }
  console.log('Rendered site management and sharing');

  clips.push(encodeStill(await stillFrame('closing-photo',`${image(landscape.data,0,0,1280,720,'slice')}<rect y="420" width="1280" height="300" fill="url(#shade)"/>${text('Your flights, logged beautifully.',62,623,46,'#fff',700)}`),'closing-photo',3,true));
  const end=`<rect width="1280" height="720" fill="url(#dark)"/>${image(logo,390,180,500,188)}${text('Start your logbook',640,447,42,'#fff',700,'middle')}${text('log.leafvario.com',640,512,37,'#8cd6ff',600,'middle')}`;
  clips.push(encodeStill(await stillFrame('closing-logo',end),'closing-logo',5));

  const picture=path.join(workDir,'picture-only.mp4');
  concatFiles(clips,picture);
  const voiceFiles=[];
  for(const scene of scenes) {
    const voice=path.join(workDir,`${scene.id}-narration.wav`);
    ffmpeg(['-i',path.join(dir,'narration',`${scene.id}.wav`),'-af',`adelay=220:all=1,apad,atrim=duration=${scene.seconds}`,'-ar','44100','-ac','1','-c:a','pcm_s16le',voice]);
    voiceFiles.push(voice);
  }
  const voice=path.join(workDir,'voice.wav');
  concatFiles(voiceFiles,voice);
  const music=path.join(workDir,'original-music.wav');
  musicTrack(music);
  const output=path.join(dir,'leaf-log-overview-draft.mp4');
  ffmpeg(['-i',picture,'-i',voice,'-i',music,'-filter_complex','[1:a]volume=1.10,pan=stereo|c0=c0|c1=c0[v];[2:a]volume=0.42[m];[v][m]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[a]','-map','0:v:0','-map','[a]','-c:v','copy','-c:a','aac','-b:a','192k','-movflags','+faststart','-t',String(duration),output]);
  console.log(`Rendered ${duration}s overview: ${output}`);
}

main().catch(error=>{console.error(error);process.exitCode=1;});
