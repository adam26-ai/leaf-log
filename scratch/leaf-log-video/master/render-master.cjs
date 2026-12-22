const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const sharp = require('sharp');
const ui = require('./ui.cjs');

const dir = __dirname;
const parent = path.dirname(dir);
const captures = path.join(parent, 'captures');
const newCaptures = path.join(dir, 'captures');
const work = path.join(dir, 'rendered');
const narrationDir = path.join(parent, 'neural-narration', 'take-2');
const recordingDir = path.join(parent, 'source-assets', 'screen-recordings');
const friendsVideo = path.join(recordingDir, 'Screen Recording 2026-12-20 182000.mp4');
const xcVideo = path.join(recordingDir, 'Screen Recording 2026-12-20 182838.mp4');
const output = path.join(dir, 'leaf-log-overview-v1-1440p60.mp4');
const fps = 60;
const W = 2560, H = 1440;
const accent = '#0099ef', ink = '#24343d', leaf = '#d6ee00';
const bg = '#edf4f7';
const shots = [];
const requestedShots = new Set(process.argv.slice(2).filter(v=>!v.startsWith('--')));
const shouldRender = name => {
  if(requestedShots.size&&!requestedShots.has(name))return false;
  if(!process.argv.includes('--resume'))return true;
  const shot=shots.find(s=>s.name===name);
  if(!shot || !fs.existsSync(shot.file))return true;
  const probe=spawnSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=nb_frames','-of','csv=p=0',shot.file],{encoding:'utf8'});
  return probe.status!==0||Number(probe.stdout.trim())!==shot.count;
};
fs.mkdirSync(work, { recursive: true });

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = v => { const p = clamp(v); return p * p * (3 - 2 * p); };
const lerp = (a, b, t) => a + (b - a) * t;
const pop = (t, overshoot = 1.08, rise = .14, settle = .14) => t < 0 ? 0 :
  t < rise ? lerp(.05, overshoot, 1 - Math.pow(1 - t / rise, 3)) :
  lerp(overshoot, 1, ease((t - rise) / settle));
const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const label = ui.text;
const rect = (x, y, w, h, fill, rx = 0, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" ${extra}/>`;
const image = (asset, x, y, w, h, mode = 'meet') => `<image href="${asset.uri}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid ${mode}"/>`;
const transform = (x, y, scale, body, opacity = 1) => `<g opacity="${opacity}" transform="translate(${x} ${y}) scale(${scale}) translate(${-x} ${-y})">${body}</g>`;
const defs = `<defs>
  <linearGradient id="back" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fcfefe"/><stop offset="1" stop-color="#e5eff4"/></linearGradient>
  <linearGradient id="shell" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ecff45"/><stop offset=".5" stop-color="#d6ef06"/><stop offset="1" stop-color="#b5cf00"/></linearGradient>
  <linearGradient id="bezel" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#8da200"/><stop offset=".35" stop-color="#b1c900"/><stop offset="1" stop-color="#efff53"/></linearGradient>
  <linearGradient id="lcd" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#a8bc76"/><stop offset="1" stop-color="#7d9357"/></linearGradient>
  <linearGradient id="darken" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#091721" stop-opacity="0"/><stop offset="1" stop-color="#091721" stop-opacity=".84"/></linearGradient>
  <filter id="shadow" x="-20%" y="-20%" width="150%" height="160%"><feDropShadow dx="0" dy="7" stdDeviation="12" flood-color="#102834" flood-opacity=".14"/></filter>
</defs>`;
const svg = body => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 1280 720">${defs}${body}</svg>`;
const background = () => rect(0, 0, 1280, 720, 'url(#back)');
const card = (x, y, w, h) => rect(x, y, w, h, '#fff', 14, 'filter="url(#shadow)" stroke="#dae5eb"');

async function asset(file, crop) {
  let p = sharp(file);
  if (crop) p = p.extract({ left: crop[0], top: crop[1], width: crop[2], height: crop[3] });
  const { data, info } = await p.jpeg({ quality: 96, chromaSubsampling: '4:4:4' }).toBuffer({ resolveWithObject: true });
  return { uri: `data:image/jpeg;base64,${data.toString('base64')}`, w: info.width, h: info.height };
}
const old = (name, crop) => asset(path.join(captures, `${name}.jpg`), crop);
const fresh = (name, crop) => asset(path.join(newCaptures, `${name}.jpg`), crop);
function fit(a, x, y, w, h) {
  const scale = Math.min(w / a.w, h / a.h);
  return image(a, x + (w - a.w * scale) / 2, y + (h - a.h * scale) / 2, a.w * scale, a.h * scale);
}
function panel(a, x, y, w, h, pad = 12) {
  return card(x, y, w, h) + fit(a, x + pad, y + pad, w - pad * 2, h - pad * 2);
}
function fileIcon(x, y, s, ext = 'IGC') {
  return `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-24 -33 H12 L29 -16 V34 H-24 Z" fill="#fff" stroke="${accent}" stroke-width="3.4" stroke-linejoin="round"/><path d="M12 -33 V-16 H29" fill="#d9f1ff" stroke="${accent}" stroke-width="3.1" stroke-linejoin="round"/>${label(ext,2,9,14,accent,700,'middle')}<path d="M-12 20 H17" stroke="#b6d9ec" stroke-width="3" stroke-linecap="round"/></g>`;
}
function pulse(x, y, t, color = accent) {
  const p = clamp(t / .38);
  if (t < 0 || t > .38) return '';
  return `<circle cx="${x}" cy="${y}" r="${18 + 32 * ease(p)}" fill="none" stroke="${color}" stroke-width="${5 - 2*p}" opacity="${1 - p}"/>`;
}

function ffmpeg(args) {
  const p = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-filter_threads', '2', '-filter_complex_threads', '2', ...args], { stdio: 'inherit', windowsHide: true });
  if (p.error || p.status !== 0) throw p.error || new Error(`ffmpeg failed (${p.status})`);
}
const encoder = ['-an','-c:v','h264_nvenc','-preset','p5','-rc','vbr','-cq','15','-b:v','0','-profile:v','high','-pix_fmt','yuv420p','-r',String(fps)];
function clip(name, start, end) {
  const count = Math.round(end * fps) - Math.round(start * fps);
  const file = path.join(work, `${String(shots.length + 1).padStart(2,'0')}-${name}.mp4`);
  shots.push({ name, start, end, count, file });
  console.log(`${start.toFixed(3)}–${end.toFixed(3)}  ${name} (${count} frames)`);
  return { name, count, file };
}
function zoomExpr(count, z0, z1, x0 = .5, x1 = .5, y0 = .5, y1 = .5) {
  const p = `min(on/${Math.max(count - 1, 1)},1)`;
  const smooth = `(${p}*${p}*(3-2*${p}))`;
  const x = `(iw-iw/zoom)*(${x0}+(${x1-x0})*${smooth})`;
  const y = `(ih-ih/zoom)*(${y0}+(${y1-y0})*${smooth})`;
  return `scale=5120:2880:flags=lanczos,zoompan=z='${z0}+(${z1-z0})*${smooth}':x='${x}':y='${y}':d=1:s=${W}x${H}:fps=${fps}`;
}
async function still(name, start, end, body, motion = [1, 1.065, .42, .62, .42, .62]) {
  const { count, file } = clip(name, start, end);
  if (!shouldRender(name)) return;
  const jpg = path.join(work, `${name}.jpg`);
  await sharp(Buffer.from(svg(body))).jpeg({ quality: 96, chromaSubsampling: '4:4:4' }).toFile(jpg);
  ffmpeg(['-i', jpg, '-vf', zoomExpr(count, ...motion).replace('d=1:',`d=${count}:`), '-frames:v', String(count), ...encoder, file]);
}
async function animation(name, start, end, draw) {
  const { count, file } = clip(name, start, end);
  if (!shouldRender(name)) return;
  const proc = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', 'pipe:0', '-frames:v', String(count), ...encoder, file], { stdio: ['pipe','inherit','inherit'], windowsHide: true });
  const closed = once(proc, 'close');
  let previousBody, frame;
  for (let i = 0; i < count; i++) {
    const body = draw(i / fps, (count - 1) / fps);
    if (body !== previousBody) frame = await sharp(Buffer.from(svg(body))).jpeg({ quality: 97, chromaSubsampling: '4:4:4' }).toBuffer();
    previousBody = body;
    if (!proc.stdin.write(frame)) await once(proc.stdin, 'drain');
  }
  proc.stdin.end();
  const [code] = await closed;
  if (code !== 0) throw new Error(`animation encode failed: ${name}`);
}
function video(name, start, end, file, from, speed, crop, motion, extra = '') {
  const shot = clip(name, start, end);
  if (!shouldRender(name)) return;
  ffmpeg(['-ss', String(from), '-i', file, '-vf', `setpts=(PTS-STARTPTS)/${speed},fps=30,${crop},${zoomExpr(shot.count, ...motion)}${extra ? ',' + extra : ''},tpad=stop_mode=clone:stop_duration=1`, '-frames:v', String(shot.count), ...encoder, shot.file]);
}
function sequence(name, start, end, folder, startNumber, rate, crop, motion, logoFile) {
  const shot = clip(name, start, end);
  if (!shouldRender(name)) return;
  const inputs = ['-framerate', String(rate), '-start_number', String(startNumber), '-i', path.join(folder, '%04d.jpg')];
  const filter = `${crop},minterpolate=fps=30:mi_mode=blend,${zoomExpr(shot.count, ...motion)},tpad=stop_mode=clone:stop_duration=1`;
  if (logoFile) {
    ffmpeg([...inputs, '-loop', '1', '-i', logoFile, '-filter_complex', `[0:v]${filter}[m];[m][1:v]overlay=40:35:shortest=1`, '-frames:v', String(shot.count), ...encoder, shot.file]);
  } else {
    ffmpeg([...inputs, '-vf', filter, '-frames:v', String(shot.count), ...encoder, shot.file]);
  }
}

// The silhouette follows the Leaf's actual top face: domed nose, narrow recessed LCD,
// lower joystick and three speaker holes, with an offset USB-C connection.
function vario(t) {
  const plug = ease((t - 2.4) / .53);
  const charged = t >= 2.94;
  const syncing = t >= 4.05;
  const completed = t >= 6.45;
  const cableY = 505 + (1 - plug) * 118;
  return `<g transform="translate(90 86)">
    <ellipse cx="121" cy="502" rx="104" ry="16" fill="#18242a" opacity=".13"/>
    <path d="M120 0 C65 0 42 15 17 68 C3 97 1 129 1 171 L2 346 C2 398 6 451 17 477 Q22 489 38 490 H204 Q224 490 229 476 C242 444 240 389 240 347 L241 168 C241 117 237 91 222 60 C196 12 173 0 120 0Z" fill="url(#shell)" stroke="#a1ba05" stroke-width="2.3"/>
    <path d="M26 126 Q120 94 215 126 L211 372 Q211 390 191 394 H50 Q32 393 31 375Z" fill="url(#bezel)"/>
    <path d="M49 130 Q120 124 190 130 Q201 131 202 145 L204 367 Q204 379 190 381 H53 Q39 381 39 366 L39 145 Q40 132 49 130Z" fill="${charged ? 'url(#lcd)' : '#687745'}" stroke="#62792b" stroke-width="2.1"/>
    <path d="M36 142 Q35 125 55 123 L187 123 Q207 126 208 142" fill="none" stroke="#bcd735" stroke-width="3" opacity=".7"/>
    <path d="M22 97 C40 43 67 12 113 10" stroke="#f4ff8b" fill="none" opacity=".8" stroke-width="4" stroke-linecap="round"/>
    <ellipse cx="120" cy="440" rx="31" ry="23" fill="#1c2326" stroke="#536000" stroke-width="2"/>
    <path d="M98 435 L118 426 L138 435 L120 452Z" fill="#4d555b" stroke="#929a9a" stroke-width="1.3"/><path d="M115 437 l5 -7 6 7 -6 8Z" fill="#10171c"/>
    <path d="M77 417 Q67 437 77 456 M164 416 Q174 438 165 456" fill="none" stroke="#edff47" stroke-width="7" stroke-linecap="round"/>
    <rect x="173" y="419" rx="5" width="10" height="35" fill="#1a2120" transform="rotate(-12 178 436)"/><rect x="188" y="422" rx="4" width="8" height="24" fill="#1a2120" transform="rotate(-12 192 434)"/><circle cx="206" cy="428" r="4.5" fill="#1a2120"/>
    <rect x="151" y="477" width="52" height="11" rx="5" fill="#222928" stroke="#8ea811" stroke-width="2"/>
    ${charged ? `<g fill="#2d493b" stroke="#2d493b">${label('71%',120,160,25,'#2d493b',700,'middle')}<rect x="77" y="179" width="86" height="111" rx="3" fill="none" stroke-width="4"/><rect x="108" y="172" width="24" height="8" rx="1"/><rect x="83" y="209" width="74" height="74" rx="1" fill="#385848" stroke="none"/><path d="M126 191 L99 236 H120 L113 265 L142 222 H121Z" fill="#b9cf75" stroke="none"/><rect x="51" y="320" width="141" height="47" rx="3" fill="#3b5844" stroke="none"/>${label('Log',77,349,25,'#d5e9a2',500)}${completed ? '<path d="M132 342 l9 9 17 -19" stroke="#d5e9a2" stroke-width="4" stroke-linecap="round" fill="none"/>' : syncing ? '<path d="M135 341 q10 -10 20 0 M140 347 q5 -4 10 0 M145 352 h1" stroke="#d5e9a2" stroke-width="3.3" stroke-linecap="round" fill="none"/>' : '<path d="M137 342 h24" stroke="#d5e9a2" stroke-width="3"/>'}</g>` : ''}
    <g transform="translate(177 ${cableY})"><path d="M0 32 V172" stroke="#26333a" stroke-width="20" stroke-linecap="round"/><rect x="-26" y="-18" width="52" height="53" rx="8" fill="#323b41" stroke="#1d262b" stroke-width="2"/><rect x="-17" y="-31" width="34" height="16" rx="4" fill="#b8c3c6" stroke="#6e818a" stroke-width="2"/><path d="M-17 -4 H17" stroke="#525e64" stroke-width="3" stroke-linecap="round"/></g>
    ${charged ? '<circle cx="206" cy="482" r="4" fill="#63e647"/>' : ''}
  </g>`;
}

// The original interface is rendered from vector glyphs and controls at the
// master resolution. Real map, photograph, and profile imagery remain intact.
async function sprite(body, w, h, factor = 3) {
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(w*factor)}" height="${Math.ceil(h*factor)}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
  const data = await sharp(Buffer.from(source)).png().toBuffer();
  return {uri:`data:image/png;base64,${data.toString('base64')}`,w,h};
}

const timing = JSON.parse(fs.readFileSync(path.join(parent,'second-cut/shot-timeline.json'),'utf8'));
const approved = path.join(parent,'second-cut/leaf-log-overview-second-cut-v3.mp4');
const already = new Set(['meet-leaf-log','terrain-orbit']);
function matching(name){const p=timing.find(s=>s.name===name);return [p.start,p.end];}
const stillShot=(name,body,motion)=>still(name,...matching(name),body,motion);
const animatedShot=(name,draw)=>animation(name,...matching(name),draw);
function register(name) { return clip(name,...matching(name)); }
function mapZoom(count,z0,z1,x0=.5,x1=.5,y0=.5,y1=.5,outW=W,outH=H) {
  const p=`min(on/${Math.max(1,count-1)},1)`, s=`(${p}*${p}*(3-2*${p}))`;
  return `scale=${outW*2}:${outH*2}:flags=lanczos,zoompan=z='${z0}+(${z1-z0})*${s}':x='(iw-iw/zoom)*(${x0}+(${x1-x0})*${s})':y='(ih-ih/zoom)*(${y0}+(${y1-y0})*${s})':d=1:s=${outW}x${outH}:fps=60`;
}
function seqInput(name, number, rate) { return ['-framerate',String(rate),'-start_number',String(number),'-i',path.join(newCaptures,name,'%04d.jpg')]; }
const blend = 'framerate=fps=60:interp_start=0:interp_end=255:flags=0';
async function renderDay(shot) {
  const beats=[{from:2.90,to:3.36,frames:20},{from:4.55,to:5.08,frames:22},{from:5.08,to:5.52,frames:59},{from:5.52,to:6.76,frames:22},{from:6.76,to:7.60,frames:66},{from:7.60,to:10.25,frames:shot.count-189}];
  const split=beats.map((_,i)=>`[s${i}]`).join('');
  const trims=beats.map(({from,to,frames},i)=>`[s${i}]trim=start=${from}:end=${to},setpts=(PTS-STARTPTS)*${(frames/60)/(to-from)},${blend},tpad=stop_mode=clone:stop_duration=0.25,trim=end_frame=${frames},setpts=N/(60*TB)[b${i}]`);
  const p='min(on/252,1)', out='min(on/128,1)', back='max(0,min((on-128)/124,1))', smooth=x=>`(${x}*${x}*(3-2*${x}))`;
  const filter=[`[0:v]split=${beats.length}${split}`,...trims,`${beats.map((_,i)=>`[b${i}]`).join('')}concat=n=${beats.length}:v=1:a=0,setpts=N/(60*TB),split=4[map][timeline][clock][credits]`,
    `[map]crop=1528:872:12:170,scale=4584:2616:flags=lanczos,crop=4584:2160:0:'12+105*${smooth('min(n/252,1)')}',zoompan=z='1.060-0.060*${smooth(out)}+0.027*${smooth(back)}':x='(iw-iw/zoom)*(0.82-0.34*${smooth(p)})':y='(ih-ih/zoom)*0.08':d=1:s=2560x1206:fps=60[wide]`,
    '[timeline]crop=1586:146:0:1044,scale=2560:234:flags=lanczos[bar]','[clock]crop=302:66:28:962,scale=494:108:flags=lanczos[time]','[credits]crop=398:38:1131:986,scale=626:60:flags=lanczos[attribution]',
    '[wide][time]overlay=24:1083:shortest=1[withtime]','[withtime][attribution]overlay=1907:1125:shortest=1[mapwithlabels]','[mapwithlabels][bar]vstack=inputs=2:shortest=1,tpad=stop_mode=clone:stop_duration=0.2[v]'].join(';');
  ffmpeg(['-i',path.join(recordingDir,'Screen Recording 2026-12-20 185654.mp4'),'-filter_complex',filter,'-map','[v]','-frames:v',String(shot.count),...encoder,shot.file]);
}

async function main() {
  const logoPath=path.resolve(parent,'../../public/leaf-log-capsule.png');
  const logo={uri:`data:image/png;base64,${fs.readFileSync(logoPath).toString('base64')}`,w:360,h:135};
  const landscape=await fresh('landscape-original');
  await stillShot('opening-flight',image(landscape,0,0,1280,720,'slice'),[1.02,1.10,.38,.57,.45,.45]);
  register('meet-leaf-log'); // rendered by the optical mesh interpolator

  const logbook=await ui.logbookAssets();
  const logHeader=await sprite(logbook.header,882,178,2.5);
  const rows=await Promise.all([2,4,5,7,8,9,10,11].map(i=>sprite(logbook.row(i),831,44,2.2)));
  await animatedShot('charge-and-auto-upload',t=>{
    let b=background()+card(433,78,795,569)+image(logHeader,450,91,761,159)+vario(t);
    const streamStart=4.05,firstRow=4.72,interval=.18;
    if(t<2.38) b+=`<g opacity="${ease(t/.30)}">${label('Paired with your account',125,61,21,ink,600)}<path d="M330 70 Q406 38 489 97" fill="none" stroke="${accent}" stroke-width="3" stroke-dasharray="5 8"/></g>`;
    if(t>=2.96) b+=label(t>=6.45?'Flight logs uploaded':t>=streamStart?'Uploading over Wi-Fi':'Charging',211,62,23,ink,700,'middle');
    if(t>=streamStart&&t<6.45){const wav=(t-streamStart)*3.5;for(let i=0;i<3;i++){const r=18+12*i,op=.40+.60*Math.max(0,Math.sin(wav-i*.9));b+=`<path d="M${347-r*.65} ${230-r*.68} Q347 ${230-r*1.38} ${347+r*.65} ${230-r*.68}" fill="none" stroke="${accent}" stroke-width="4.5" stroke-linecap="round" opacity="${op}"/>`;}b+=`<circle cx="347" cy="231" r="4.5" fill="${accent}"/>`;}
    rows.forEach((row,i)=>{const arrival=firstRow+i*interval,y=267+i*44.8,travel=(t-(arrival-.55))/.55;if(travel>=0&&travel<1){const p=ease(travel);b+=fileIcon(lerp(335,468,p),lerp(274,y+20,p),lerp(.64,.30,p));}if(t>=arrival)b+=transform(830,y+20,pop(t-arrival,1.045,.11,.16),image(row,451,y,759,41));});
    return b;
  });
  const upload=await sprite(ui.upload(),660,430,3);
  await animatedShot('igc-drop',t=>{const p=ease((t-.55)/.48),x=lerp(1000,842,p),y=lerp(130,378,p);return background()+panel(upload,73,58,1134,604,18)+`<g opacity="${t<1.25?1:1-ease((t-1.25)/.22)}">${fileIcon(x,y,1.3)}</g>`+pulse(842,378,t-1.03);});
  const manual=await sprite(ui.manual(),660,270,3);
  await stillShot('enter-flight-details',background()+panel(manual,44,113,1192,488,19),[1,1.09,.38,.65,.49,.55]);
  const csv=await sprite(ui.csv(),760,518,3);
  await stillShot('import-logbook',background()+panel(csv,90,15,1100,690,10),[1,1.055,.45,.62,.35,.55]);

  // The last history frame and the first filter frame share exactly the same
  // view. Rings pulse over the actual controls at the narrated word timings.
  const history=await sprite(logbook.history,882,803,2.8);
  function logView(scale) {return background()+`<g transform="translate(36 12) scale(${scale})">${image(history,0,0,882,803)}</g>`;}
  const initialScale=1.33,endScale=1.39;
  await animatedShot('personal-history',(t,d)=>logView(lerp(initialScale,endScale,ease(t/d))));
  const narration=JSON.parse(fs.readFileSync(path.join(narrationDir,'narration-timeline.json'),'utf8'));
  const section=narration.sections.find(s=>s.title==='Your personal logbook');
  const controls=[['site,',426,144,43],['wing,',523,144,48],['friends',626,144,49],['date,',821,144,46]].map(([word,x,y,rx])=>{const w=section.words.find(v=>v.text===word);return{x:36+x*endScale,y:12+y*endScale,rx:rx*endScale,ry:23*endScale,start:w.start-.065,end:w.end};});
  await animatedShot('logbook-filters',t=>{let b=logView(endScale);for(const c of controls){const age=t+24-c.start;if(age<0||t+24>c.end+.16)continue;const scale=age<.105?.55+.47*(1-Math.pow(1-age/.105,3)):1.02-.02*ease((age-.105)/.12),op=Math.min(ease(age/.055),1-ease((t+24-c.end)/.16));b+=`<ellipse cx="${c.x}" cy="${c.y}" rx="${c.rx*scale}" ry="${c.ry*scale}" fill="#0099ff" fill-opacity="${.055*op}" stroke="#0099ff" stroke-width="4" stroke-opacity="${op}"/>`;}return b;});

  const trophyMap=await fresh('dunlap-route',[0,270,3072,1360]);
  const trophyTitle=ui.heading('Dunlap',126,133,70)+label('→ Dunlap',365,131,28,'#777',400)+rect(127,148,200,6,accent);
  const metrics=ui.metric('Route','28.2 km','FREE FLIGHT',84,201,1.45)+ui.metric('Mountain','6,982 ft','MAX ALTITUDE',385,201,1.45)+ui.metric('MoveUpRight','11,588 ft','TOTAL CLIMBS',680,201,1.45)+ui.metric('Clock','1h 39m','AIRTIME',1000,201,1.45);
  await animatedShot('personal-best-trophies',t=>{const s=1.06+.035*ease(t/3.31);let b=background()+`<clipPath id="mapClip"><rect x="0" y="285" width="1280" height="435"/></clipPath><g clip-path="url(#mapClip)">${transform(640,505,s,image(trophyMap,0,285,1280,435,'slice'))}</g>`+rect(0,0,1280,285,'#fff')+trophyTitle+metrics;[['silver','Route'],['gold','Triangle'],['gold','MoveUpRight']].forEach(([metal,symbol],i)=>{const x=637+i*143,y=82,p=pop(t-(.36+i*.16),1.73,.12,.20);if(p)b+=transform(x+64,y+35,p,ui.trophy(metal,symbol,x,y,3.0));});return b;});
  register('terrain-orbit'); // rendered by the optical mesh interpolator

  {
    const shot=register('flight-profile');
    if(shouldRender(shot.name)){
      const filter=`[0:v]${blend},split=2[m][p];[m]crop=2688:1198:192:90,${mapZoom(shot.count,1,1.055,.36,.60,.40,.63,2560,1140)}[map];[p]crop=3072:258:0:1512,scale=2560:300:flags=lanczos[profile];[map][profile]vstack=inputs=2:shortest=1,tpad=stop_mode=clone:stop_duration=1[v]`;
      ffmpeg([...seqInput('mission-profile-high',0,10),'-filter_complex',filter,'-map','[v]','-frames:v',String(shot.count),...encoder,shot.file]);
    }
  }
  {
    const shot=register('altitude-and-xc-options');
    if(shouldRender(shot.name)){
      const scores=['26.8 km','21.7 km','28.2 km'],types=['FREE TRIANGLE','FAI TRIANGLE','FREE FLIGHT'];
      const scoreFiles=[];
      for(let i=0;i<3;i++){const file=path.join(work,`xc-score-${i}.png`);const p=await sprite(ui.box(0,0,590,81,'#fff',9,'#dce3e6')+ui.metric(i===2?'Route':'Triangle',scores[i],types[i],13,14,1.5)+ui.metric('Mountain','6,982 ft','MAX ALTITUDE',312,14,1.5),590,81,2);await sharp(Buffer.from(p.uri.split(',')[1],'base64')).png().toFile(file);scoreFiles.push(file);}
      const rate=48/(shot.count/60),one=shot.count/60/3;
      const filter=`[0:v]crop=2464:1386:450:211,${blend},${mapZoom(shot.count,1,1.10,.46,.60,.52,.70)}[m];[m][1:v]overlay=48:1220:enable='lt(t,${one})'[a];[a][2:v]overlay=48:1220:enable='between(t,${one},${2*one})'[b];[b][3:v]overlay=48:1220:enable='gte(t,${2*one})',tpad=stop_mode=clone:stop_duration=1[v]`;
      ffmpeg([...seqInput('xc-high',0,rate),...scoreFiles.flatMap(f=>['-i',f]),'-filter_complex',filter,'-map','[v]','-frames:v',String(shot.count),...encoder,shot.file]);
    }
  }
  {
    const shot=register('photos-in-flight');
    if(shouldRender(shot.name)){
      // Enlarge the exact original photo displayed by the recorded geotagged
      // event, while preserving the replay's real flight path and picture marker.
      const popup=path.join(work,'photo-popup.png');
      const photo=await fresh('popup-original');
      await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="438" height="578" viewBox="0 0 219 289"><clipPath id="p"><rect x="4" y="4" width="211" height="281" rx="5"/></clipPath><rect x="0" y="0" width="219" height="289" rx="7" fill="#dfff00"/><g clip-path="url(#p)">${image(photo,4,4,211,281,'slice')}</g></svg>`)).png().toFile(popup);
      const rate=29/(shot.count/60),filter=`[0:v]crop=2688:1512:192:0,${blend},${mapZoom(shot.count,1.025,1.12,.52,.63,.55,.66)}[m];[m][1:v]overlay=2080:803:enable='between(t,${7/rate},${15/rate})',tpad=stop_mode=clone:stop_duration=0.5[v]`;
      ffmpeg([...seqInput('mission-photo-high',3,rate),'-i',popup,'-filter_complex',filter,'-map','[v]','-frames:v',String(shot.count),...encoder,shot.file]);
    }
  }
  const notes=await sprite(ui.notes(),744,267,3),selfie=await fresh('selfie-original');
  await stillShot('flight-notes',background()+panel(notes,36,145,825,355,12)+panel(selfie,845,23,394,665,9),[1.02,1.08,.53,.12,.53,.56]);
  {
    const shot=register('friends-in-flight');
    if(shouldRender(shot.name))ffmpeg([...seqInput('mission-friends-high',0,36/(shot.count/60)),'-vf',`crop=2688:1512:192:0,${blend},${mapZoom(shot.count,1.035,1.13,.43,.60,.24,.55)},tpad=stop_mode=clone:stop_duration=0.5`,'-frames:v',String(shot.count),...encoder,shot.file]);
  }
  {
    const shot=register('expand-to-whole-day');
    if(shouldRender(shot.name))await renderDay(shot);
  }

  const siteRaw=await fresh('mission-site-high',[13,89,836,596]);
  const site=await sprite(ui.box(0,0,858,713,'#fff',12,'#dbe4e6')+ui.heading('Mission Peak',32,49,26)+label('All public sites and your private sites',32,69,13,'#828282',400)+ui.button('Edit site',644,28,81,40,true,15)+label('Delete site',749,52,15,'#ad2929',600)+image(siteRaw,13,89,836,596)+`<circle cx="38" cy="704" r="5" fill="#0099ff"/><circle cx="132" cy="704" r="5" fill="#9338f0"/>`+label('Public sites',49,709,12,'#666',400)+label('Your private sites',143,709,12,'#666',400),858,713,2);
  const detected=ui.heading('Mission Peak',69,287,48)+rect(69,297,239,5,accent)+label('Detected flying site',228,391,25,ink,600,'middle');
  await stillShot('detected-flying-sites',background()+panel(site,445,18,805,684,8)+card(31,181,395,285)+detected,[1,1.055,.34,.58,.52,.56]);
  const createRaw=await fresh('site-create-high',[15,175,640,513]);
  let create=ui.box(0,0,670,750,'#fff',4,'none')+label('Name',15,14,13,ink,400)+ui.field(15,22,410,33)+label('Used for',437,14,13,ink,400)+label('Visibility',537,14,13,ink,400)+ui.box(437,22,40,33,'#dff2ff',5,'#9dd8ff')+ui.icon('Mountain',446,29,22,accent)+ui.box(483,22,41,33)+ui.icon('MapPin',493,30,20)+ui.box(536,22,33,33,'#dff2ff',5,'#9dd8ff')+ui.icon('Lock',544,29,18,accent)+ui.box(574,22,33,33)+ui.icon('Globe',582,29,18)+label('Private',615,43,12,'#616b71',400)+ui.field(15,63,565,38,'City, landmark, or flying site')+ui.button('Search',588,63,67,38,true,14)+ui.button('Place or move pin',15,113,130,32,true,14)+ui.button('Draw or edit boundary',153,113,155,32,false,14)+label('Drag the blue site pin or click the map to move it.',15,165,12,'#616b71',400)+image(createRaw,15,175,640,513)+`<circle cx="20" cy="701" r="5" fill="#0099ff"/><circle cx="155" cy="701" r="5" fill="#1dad59"/>`+label('Site pin & boundary',30,706,12,'#666',400)+label('Other sites',167,706,12,'#666',400)+label('Pin latitude:',15,738,12,ink,400)+ui.field(85,717,244,33)+label('Longitude:',341,738,12,ink,400)+ui.field(405,717,250,33);
  const creation=await sprite(create,670,750,2.2);
  await stillShot('add-a-site',background()+panel(creation,474,23,772,676,8)+card(34,224,395,105)+ui.button('Create a site',58,247,347,58,true,27),[1,1.07,.23,.55,.45,.31]);
  const controlsAssets=await Promise.all([0,1,2].map(i=>sprite(ui.visibility(i),740,200,3)));
  await animatedShot('visibility-controls',t=>{const focus=t<1.88?0:t<3.37?1:2,points=[.50,1.88,3.37];return background()+card(65,160,1150,400)+image(controlsAssets[focus],82,209,1116,302)+pulse(82+(138+focus*232)*(1116/740),209+132*(1116/740),t-points[focus]);});
  const before=await sprite(ui.share(false),454,430,3.4),after=await sprite(ui.share(true),454,430,3.4);
  const shareTerrain=await asset(path.join(newCaptures,'mission-friends-high/0018.jpg'),[192,0,2688,1512]);
  await animatedShot('share-playback-settings',t=>{const p=lerp(1,1.055,ease(t/4.2));return image(shareTerrain,0,0,1280,720,'slice')+rect(0,0,1280,720,'#0d2533',0,'opacity=".30"')+transform(650,361,p,panel(t<1.18?before:after,284,18,710,684,9))+pulse(875,649,t-3.35);});
  await stillShot('start-your-logbook',image(landscape,0,0,1280,720,'slice')+rect(0,230,1280,490,'url(#darken)')+image(logo,432,407,416,156)+label('log.leafvario.com',640,627,45,'#fff',600,'middle'),[1.015,1.065,.49,.50,.60,.72]);

  fs.writeFileSync(path.join(dir,'master-timeline.json'),JSON.stringify(shots,null,2));
  if(process.argv.includes('--no-assemble'))return;
  const missing=shots.filter(s=>!fs.existsSync(s.file));
  if(missing.length) throw new Error(`Missing shots: ${missing.map(s=>s.name).join(', ')}`);
  assemble(shots);
}

function assemble(shots) {
  const concat=path.join(work,'concat.txt');
  fs.writeFileSync(concat,shots.map(s=>`file '${s.file.replaceAll('\\','/')}'\nduration ${(s.count/fps).toFixed(9)}`).join('\n')+'\n');
  ffmpeg(['-f','concat','-safe','0','-i',concat,'-i',approved,'-map','0:v:0','-map','1:a:0','-c','copy','-movflags','+faststart',output]);
  console.log(output);
}

// Running this mode assembles the independently rendered shots without
// rebuilding any assets.
if(process.argv.includes('--assemble')){
  const replacements={
    'meet-leaf-log':'02-meet-leaf-log-reframe.mp4',
    'charge-and-auto-upload':'03-charge-and-auto-upload-rows.mp4',
    'personal-best-trophies':'09-personal-best-trophies-title.mp4',
    'terrain-orbit':'10-terrain-orbit-reframe.mp4',
    'altitude-and-xc-options':'12-altitude-and-xc-options-source.mp4',
    'photos-in-flight':'13-photos-in-flight-reframe.mp4',
    'friends-in-flight':'15-friends-in-flight-reframe.mp4',
  };
  const shots=timing.map((s,i)=>({...s,count:Math.round(s.end*fps)-Math.round(s.start*fps),file:path.join(work,replacements[s.name]||`${String(i+1).padStart(2,'0')}-${s.name}.mp4`)}));
  for(const shot of shots){
    const probe=spawnSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=width,height,nb_frames','-of','json',shot.file],{encoding:'utf8'});
    if(probe.status!==0)throw new Error(`Incomplete ${shot.file}: ${probe.stderr}`);
    const stream=JSON.parse(probe.stdout).streams[0];
    if(stream.width!==W||stream.height!==H||Number(stream.nb_frames)!==shot.count)throw new Error(`${shot.name} has ${stream.width}×${stream.height}, ${stream.nb_frames} frames; expected ${W}×${H}, ${shot.count}`);
  }
  fs.writeFileSync(path.join(dir,'master-timeline.json'),JSON.stringify(shots,null,2));
  assemble(shots);
} else main().catch(e=>{console.error(e);process.exitCode=1;});

