const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const sharp = require('sharp');

const dir = __dirname;
const parent = path.dirname(dir);
const captures = path.join(parent, 'captures');
const newCaptures = path.join(dir, 'captures');
const work = path.join(dir, 'rendered');
const narrationDir = path.join(parent, 'neural-narration', 'take-2');
const recordingDir = path.join(parent, 'source-assets', 'screen-recordings');
const friendsVideo = path.join(recordingDir, 'Screen Recording 2026-12-20 182000.mp4');
const xcVideo = path.join(recordingDir, 'Screen Recording 2026-12-20 182838.mp4');
const output = path.join(dir, 'leaf-log-overview-second-cut.mp4');
const fps = 30;
const W = 1920, H = 1080;
const accent = '#0099ef', ink = '#24343d', leaf = '#d6ee00';
const bg = '#edf4f7';
const shots = [];
const requestedShots = new Set(process.argv.slice(2));
const shouldRender = name => !requestedShots.size || requestedShots.has(name);
fs.mkdirSync(work, { recursive: true });

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = v => { const p = clamp(v); return p * p * (3 - 2 * p); };
const lerp = (a, b, t) => a + (b - a) * t;
const pop = (t, overshoot = 1.08, rise = .14, settle = .14) => t < 0 ? 0 :
  t < rise ? lerp(.05, overshoot, 1 - Math.pow(1 - t / rise, 3)) :
  lerp(overshoot, 1, ease((t - rise) / settle));
const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const label = (s, x, y, size = 25, color = ink, weight = 600, anchor = 'start') =>
  `<text x="${x}" y="${y}" font-family="Arial, sans-serif" font-size="${size}" fill="${color}" font-weight="${weight}" text-anchor="${anchor}">${esc(s)}</text>`;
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
const encoder = ['-an', '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', '-threads', '4', '-r', String(fps)];
function clip(name, start, end) {
  const count = Math.round(end * fps) - Math.round(start * fps);
  const file = path.join(work, `${String(shots.length + 1).padStart(2,'0')}-${name}.mp4`);
  shots.push({ name, start, end, count, file });
  console.log(`${start.toFixed(3)}–${end.toFixed(3)}  ${name} (${count} frames)`);
  return { count, file };
}
function zoomExpr(count, z0, z1, x0 = .5, x1 = .5, y0 = .5, y1 = .5) {
  const p = `min(on/${Math.max(count - 1, 1)},1)`;
  const smooth = `(${p}*${p}*(3-2*${p}))`;
  const x = `(iw-iw/zoom)*(${x0}+(${x1-x0})*${smooth})`;
  const y = `(ih-ih/zoom)*(${y0}+(${y1-y0})*${smooth})`;
  return `scale=3072:1728:flags=bicubic,zoompan=z='${z0}+(${z1-z0})*${smooth}':x='${x}':y='${y}':d=1:s=${W}x${H}:fps=${fps}`;
}
async function still(name, start, end, body, motion = [1, 1.065, .42, .62, .42, .62]) {
  const { count, file } = clip(name, start, end);
  if (!shouldRender(name)) return;
  const jpg = path.join(work, `${name}.jpg`);
  await sharp(Buffer.from(svg(body))).jpeg({ quality: 96, chromaSubsampling: '4:4:4' }).toFile(jpg);
  ffmpeg(['-loop', '1', '-framerate', '30', '-i', jpg, '-vf', zoomExpr(count, ...motion), '-frames:v', String(count), ...encoder, file]);
}
async function animation(name, start, end, draw) {
  const { count, file } = clip(name, start, end);
  if (!shouldRender(name)) return;
  const proc = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', '30', '-c:v', 'mjpeg', '-i', 'pipe:0', '-frames:v', String(count), ...encoder, file], { stdio: ['pipe','inherit','inherit'], windowsHide: true });
  const closed = once(proc, 'close');
  for (let i = 0; i < count; i++) {
    const frame = await sharp(Buffer.from(svg(draw(i / fps, (count - 1) / fps)))).jpeg({ quality: 93, chromaSubsampling: '4:4:4' }).toBuffer();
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

async function main() {
  const logoPath = path.resolve(parent, '../../public/leaf-log-capsule.png');
  const logo = { uri: `data:image/png;base64,${fs.readFileSync(logoPath).toString('base64')}`, w: 360, h: 135 };
  const landscape = await old('landscape-photo', [9, 31, 1006, 724]);
  const logHeader = await old('logbook-overview', [8, 0, 854, 178]);
  const rows = await Promise.all([282,380,429,527,576,625,674,723].map(y => old('logbook-overview', [12,y,832,45])));
  const history = await old('logbook-overview', [7,0,857,670]);
  const filters = await old('logbook-filter-menu', [365,110,505,590]);
  const orbit = path.join(newCaptures, 'orbit-replay');

  await still('opening-flight', 0, 1.94, image(landscape,0,0,1280,720,'slice'), [1.02,1.10,.38,.57,.45,.45]);
  const logoOverlay = path.join(work, 'opening-logo.png');
  await sharp(logoPath).resize(382).png().toFile(logoOverlay);
  sequence('meet-leaf-log', 1.94, 6.185, orbit, 0, 7, 'crop=1268:714:151:178', [1.03,1.16,.41,.56,.15,.12], logoOverlay);

  await animation('charge-and-auto-upload', 6.185, 13.450, t => {
    let body = background() + card(433,78,795,569) + image(logHeader,450,91,761,159);
    // Every file's arrival brings one real Leaf-uploaded logbook row into view.
    const streamStart = 4.05, firstRow = 4.72, interval = .18;
    body += vario(t);
    if (t < 2.38) {
      const p = ease(t / .30);
      body += `<g opacity="${p}">${label('Paired with your account',125,61,21,ink,600)}<path d="M330 70 Q406 38 489 97" fill="none" stroke="${accent}" stroke-width="3" stroke-dasharray="5 8"/></g>`;
    }
    if (t >= 2.96) {
      body += label(t >= 6.45 ? 'Flight logs uploaded' : t >= streamStart ? 'Uploading over Wi-Fi' : 'Charging',211,62,23,ink,700,'middle');
    }
    if (t >= streamStart && t < 6.45) {
      const wav = (t-streamStart)*3.5;
      for (let i = 0; i < 3; i++) {
        const opacity = .40+.60*Math.max(0,Math.sin(wav-i*.9));
        const r = 18+12*i;
        body += `<path d="M${347-r*.65} ${230-r*.68} Q347 ${230-r*1.38} ${347+r*.65} ${230-r*.68}" fill="none" stroke="${accent}" stroke-width="4.5" stroke-linecap="round" opacity="${opacity}"/>`;
      }
      body += `<circle cx="347" cy="231" r="4.5" fill="${accent}"/>`;
    }
    for (let i=0;i<rows.length;i++) {
      const arrival = firstRow+i*interval;
      const y = 267+i*44.8;
      const travel = (t-(arrival-.55))/.55;
      if (travel>=0 && travel<1) {
        const p=ease(travel);
        body += fileIcon(lerp(335,468,p),lerp(274,y+20,p),lerp(.64,.30,p),'IGC');
      }
      if (t>=arrival) {
        body += transform(830,y+20,pop(t-arrival,1.045,.11,.16),image(rows[i],451,y,759,41));
      }
    }
    return body;
  });

  const add = await old('add-flight');
  await animation('igc-drop',13.450,16.15,t => {
    const p=ease((t-.55)/.48), x=lerp(1000,842,p), y=lerp(130,378,p);
    const iconOpacity=t<1.25?1:1-ease((t-1.25)/.22);
    return background()+panel(add,73,58,1134,604,18)+`<g opacity="${iconOpacity}">${fileIcon(x,y,1.3,'IGC')}</g>`+pulse(842,378,t-1.03);
  });
  const manual = await old('manual-entry');
  await still('enter-flight-details',16.15,18.12,background()+panel(manual,44,113,1192,488,19),[1.0,1.09,.38,.65,.49,.55]);
  const csv = await old('csv-import');
  await still('import-logbook',18.12,21.575,background()+panel(csv,90,15,1100,690,10),[1.0,1.055,.45,.62,.35,.55]);

  // Keep the actual personal logbook prominent and then punch in to its filtering menu.
  await still('personal-history',21.575,24.0,background()+image(history,92,10,1097,858),[1,1.10,.46,.52,.05,.18]);
  const filterContext = await old('logbook-overview',[365,106,501,401]);
  await animation('logbook-filters',24.0,27.25,t => {
    const p=ease(t/1.9), scale=lerp(1,1.08,p);
    const context=panel(filterContext,43,101,595,478,12);
    const menu=panel(filters,654,17,590,686,9);
    return background()+transform(343,335,scale,context)+transform(943,360,pop(t-.25,1.04,.13,.13),menu)+pulse(726,53,t-.3);
  });
  const headerSource = path.join(dir,'xc-header.jpg');
  const title = await asset(headerSource,[521,11,254,68]);
  const trophyFrames = await Promise.all([[776,17,71,45],[847,17,71,45],[919,17,71,45]].map(c => asset(headerSource,c)));
  const stats = await asset(headerSource,[108,93,1268,82]);
  const trophyMap = await asset(headerSource,[0,182,1408,788]);
  await animation('personal-best-trophies',27.25,30.56,t => {
    const mapScale=1.06+.035*ease(t/3.31);
    let body=background()+`<clipPath id="mapClip"><rect x="0" y="285" width="1280" height="435"/></clipPath><g clip-path="url(#mapClip)">${transform(640,505,mapScale,image(trophyMap,0,285,1280,435,'slice'))}</g>`;
    body+=rect(0,0,1280,285,'#fff')+image(title,126,55,505,135)+image(stats,74,204,1132,73);
    for (let i=0;i<trophyFrames.length;i++) {
      const x=632+i*143, y=76, w=137,h=87;
      const s=pop(t-(.36+i*.16),1.73,.12,.20);
      if(s) body+=transform(x+w/2,y+h/2,s,image(trophyFrames[i],x,y,w,h));
    }
    return body;
  });

  // A real orbit camera clip, followed by the moving synchronized elevation profile.
  sequence('terrain-orbit',30.56,34.15,orbit,25,7.5,'crop=1268:714:151:178',[1.18,1.02,.50,.57,.09,.30]);
  sequence('flight-profile',34.15,36.95,path.join(captures,'ridge-playback'),75,18,'crop=1268:714:151:76',[1.0,1.046,.35,.65,.35,.70]);

  // Clip the real analytics from the same moving replay into a larger score strip.
  // The XC score, type and paths change in the supplied recording, together with the pilot.
  {
    const shot=clip('altitude-and-xc-options',36.95,40.445);
    const filter=`[0:v]setpts=(PTS-STARTPTS)/2.72,fps=30,split=2[map][score];[map]crop=1408:788:0:182,${zoomExpr(shot.count,1,1.10,.37,.69,.94,.82)}[terrain];[score]crop=447:83:329:94,scale=715:133:flags=lanczos[metrics];[terrain][metrics]overlay=38:924:shortest=1`;
    if (shouldRender('altitude-and-xc-options')) ffmpeg(['-ss','3.40','-i',xcVideo,'-filter_complex',filter,'-frames:v',String(shot.count),...encoder,shot.file]);
  }

  // Actual geotagged picture appears in the replay rather than being composited into it.
  video('photos-in-flight',40.445,45.8,friendsVideo,3.2,1.03,'crop=1512:850:0:4',[1.01,1.085,.86,1,.76,1]);
  const notes=await old('notes-card');
  const selfie=await old('selfie-photo');
  await still('flight-notes',45.8,48.31,background()+panel(notes,36,145,825,355,12)+panel(selfie,880,27,359,665,9),[1.02,1.08,.53,.12,.53,.56]);
  video('friends-in-flight',48.31,52.68,friendsVideo,.15,1,'crop=1512:850:0:4',[1.03,1.14,.25,.52,.26,.43]);

  const dayMotion=await Promise.all(Array.from({length:18},(_,i)=>fresh(`whole-day-motion/${String(i).padStart(4,'0')}`,[150,76,1268,713])));
  const dayAfterEarlier=await old('day-expanded',[150,76,1268,713]);
  await animation('expand-to-whole-day',52.68,56.905,t => {
    const p=ease(t/4.225), zoom=lerp(1.0,1.032,p);
    // The before/after are real viewer states of the same flight and site.
    const frame=t<.78?Math.min(13,Math.floor(t/.78*14)):17;
    const view=t<1.55?dayMotion[frame]:dayAfterEarlier;
    let body=transform(1265,560,zoom,image(view,0,0,1280,720));
    if(t<1.2) body+=pulse(1266,452,t-.35);
    return body;
  });

  const site=await old('mission-peak-site',[346,60,830,708]);
  const detected=await old('flight-stats-and-route',[750,86,214,49]);
  await still('detected-flying-sites',56.905,61.12,background()+panel(site,445,18,805,684,8)+card(31,181,395,285)+fit(detected,43,231,370,100)+label('Detected flying site',228,391,25,ink,600,'middle'),[1.0,1.055,.34,.58,.52,.56]);
  const create=await old('site-create-dialog');
  const siteButton=await old('mission-peak-site',[4,56,326,50]);
  await still('add-a-site',61.12,64.48,background()+panel(create,474,23,772,676,8)+card(34,224,395,105)+fit(siteButton,48,238,366,75),[1.0,1.07,.23,.55,.45,.31]);

  const visibility=await old('visibility-options');
  await animation('visibility-controls',64.48,69.45,t => {
    const focus=t<1.88?0:t<3.37?1:2;
    const captions=['Private','Friends only','Public'];
    const descriptions=['Only you can see this flight.',"Visible to pilots you're friends with.",'Anyone with the link can see this flight.'];
    const offset=113+focus*350;
    let body=background()+card(65,160,1150,400)+fit(visibility,82,195,1116,302);
    // Reconstruct the three real controls at their cropped scale so the selection can change
    // without writing to the user's real visibility settings.
    body+=rect(108,310,1064,174,'#fff')+label(descriptions[focus],115,342,20,'#858585',400);
    for(let i=0;i<3;i++) body+=rect(112+i*350,373,343,67,i===focus?accent:'#fbfcfd',5,`stroke="${i===focus?'#007fc8':'#e4ebef'}" stroke-width="3"`)+label(captions[i],284+i*350,415,24,i===focus?'#fff':'#476378',700,'middle');
    const point=focus===0?.50:focus===1?1.88:3.37;
    body+=pulse(offset+172,405,t-point);
    return body;
  });
  const shareBefore=await fresh('share-replay-before');
  const shareAfter=await fresh('share-replay-after');
  const shareTerrain=await old('friend-selected',[151,199,1268,466]);
  await animation('share-playback-settings',69.45,73.725,t => {
    const m=t<1.18?shareBefore:shareAfter;
    const s=lerp(1,1.055,ease(t/4.2));
    return image(shareTerrain,0,0,1280,720,'slice')+rect(0,0,1280,720,'#0d2533',0,'opacity=".30"')+transform(650,361,s,panel(m,284,18,710,684,9))+pulse(875,649,t-3.35);
  });
  await still('start-your-logbook',73.725,79.42,image(landscape,0,0,1280,720,'slice')+rect(0,230,1280,490,'url(#darken)')+image(logo,432,407,416,156)+label('log.leafvario.com',640,627,45,'#fff',600,'middle'),[1.015,1.065,.49,.50,.60,.72]);

  const concat = path.join(work,'concat.txt');
  fs.writeFileSync(concat,shots.map(s=>`file '${s.file.replaceAll('\\','/')}'`).join('\n')+'\n');
  const master = path.join(narrationDir,'leaf-log-narration-take-2-master.wav');
  const music = path.join(parent,'rendered','original-music.wav');
  ffmpeg(['-f','concat','-safe','0','-i',concat,'-i',master,'-i',music,'-filter_complex','[1:a]aformat=sample_rates=48000:channel_layouts=stereo[n];[2:a]atrim=duration=79.42,asetpts=PTS-STARTPTS,volume=0.38,afade=t=in:st=0:d=0.40,afade=t=out:st=76:d=3.42,aformat=sample_rates=48000:channel_layouts=stereo[m];[n][m]amix=inputs=2:normalize=0:duration=first[a]','-map','0:v','-map','[a]','-c:v','copy','-c:a','aac','-b:a','256k','-movflags','+faststart','-t','79.42',output]);
  fs.writeFileSync(path.join(dir,'shot-timeline.json'),JSON.stringify(shots.map(({file,...shot})=>shot),null,2));
  console.log(output);
}
main().catch(error => { console.error(error); process.exitCode=1; });
