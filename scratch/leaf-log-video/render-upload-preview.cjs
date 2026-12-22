// Render the 17-second upload sequence using the supplied product photographs
// and the genuine Mission Peak logbook capture. The original images are read-only.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const sharp = require('sharp');

const root = path.resolve(__dirname, '../..');
const attachments = path.join(__dirname, 'source-assets', 'leaf-device');
const width = 1280;
const height = 720;
const fps = 30;
const duration = 17;
const blue = '#0099ff';
const lime = '#d8ff00';

function uri(filename, mime = 'image/jpeg') {
  return `data:${mime};base64,${fs.readFileSync(filename).toString('base64')}`;
}

const portPhoto = uri(path.join(attachments, '17662.jpg'));
const chargingPhoto = uri(path.join(attachments, '17661.jpg'));
const uploadingPhoto = uri(path.join(attachments, '17659.jpg'));
const completedPhoto = uri(path.join(attachments, '17660.jpg'));
const logbook = uri(path.join(__dirname, 'mission-peak-logbook.jpg'));
const logo = uri(path.join(root, 'public', 'leaf-log-capsule.png'), 'image/png');

const clamp = value => Math.max(0, Math.min(1, value));
const smooth = value => clamp(value) ** 2 * (3 - 2 * clamp(value));
const lerp = (a, b, amount) => a + (b - a) * amount;

function picture(href, x, y, w, h, attributes = '') {
  return `<image href="${href}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet" ${attributes}/>`;
}

function label(value, x, y, size, { fill = '#fff', weight = 600, anchor = 'start' } = {}) {
  return `<text x="${x}" y="${y}" font-family="Arial, sans-serif" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${fill}">${value}</text>`;
}

function checkmark(x, y, r, fill = lime, stroke = '#172028') {
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`
    + `<path d="M ${x-r*.45} ${y} l ${r*.31} ${r*.32} l ${r*.59} ${-r*.64}" fill="none" stroke="${stroke}" stroke-width="${r*.15}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

function plugScene(time) {
  const insertion = smooth((time - 0.55) / 1.85);
  const top = lerp(1080, 812, insertion);
  return `
    <rect width="1920" height="1080" fill="url(#dark)"/>
    <g clip-path="url(#portPanel)">
      ${picture(portPhoto, 96, 76, 696, 928)}
      <g transform="translate(576 ${top})" filter="url(#plugShadow)">
        <path d="M 0 94 C 0 160 23 202 41 250" fill="none" stroke="#181b1c" stroke-width="49" stroke-linecap="round"/>
        <rect x="-51" y="0" width="102" height="26" rx="9" fill="url(#metal)" stroke="#838a8c" stroke-width="2"/>
        <rect x="-40" y="4" width="80" height="8" rx="3" fill="#282c30" opacity=".6"/>
        <rect x="-66" y="20" width="132" height="91" rx="17" fill="url(#plugBody)" stroke="#303537" stroke-width="3"/>
        <path d="M -49 28 H 49" stroke="#5d6263" stroke-width="3" stroke-linecap="round" opacity=".6"/>
      </g>
    </g>
    <rect x="96" y="76" width="696" height="928" rx="24" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="2"/>
    <rect x="970" y="340" width="97" height="6" fill="${blue}" rx="3"/>
    ${label('Plug in', 970, 461, 100, { weight: 700 })}
    ${label('to charge.', 970, 569, 100, { weight: 700 })}
    ${label('USB power', 974, 665, 36, { fill: '#c5d5df', weight: 400 })}
  `;
}

function chargingScene(time) {
  const zoom = 1 + smooth((time - 3) / 2.5) * .045;
  return `
    <rect width="1920" height="1080" fill="#252b2e"/>
    <g transform="translate(960 540) scale(${zoom}) translate(-960 -540)">
      <image href="${chargingPhoto}" x="0" y="0" width="1920" height="1080" preserveAspectRatio="xMidYMid slice"/>
    </g>
    <rect width="1920" height="280" fill="url(#topShade)"/>
    <rect x="120" y="92" width="20" height="20" rx="10" fill="${lime}"/>
    ${label('Charging', 156, 113, 43, { weight: 700 })}
  `;
}

function fileCard(x, y, opacity) {
  return `<g transform="translate(${x} ${y})" opacity="${opacity}">
    <path d="M -38 -48 H 18 L 39 -26 V 44 Q 39 53 30 53 H -29 Q -38 53 -38 44 Z" fill="#f5fbff" stroke="${blue}" stroke-width="3"/>
    <path d="M 18 -48 V -26 H 39" fill="#dbedfb" stroke="${blue}" stroke-width="3" stroke-linejoin="round"/>
    ${label('IGC', 0, 14, 24, { fill: '#0878bb', weight: 700, anchor: 'middle' })}
  </g>`;
}

function transferScene(time) {
  const completed = smooth((time - 10.45) / .32);
  const fileCards = [0, 1, 2].map(index => {
    const progress = clamp((time - 5.85 - index * .86) / 2.35);
    const visible = smooth(progress * 8) * smooth((1 - progress) * 8) * (1 - completed);
    const x = lerp(746, 1165, progress);
    const y = 649 - Math.sin(progress * Math.PI) * 20;
    return fileCard(x, y, visible);
  }).join('');
  const waves = [0, 1, 2].map(index => {
    const strength = .34 + .66 * Math.sin((time - 5.5) * 4 - index * 1.1) ** 2;
    const x = 785 + index * 56;
    const h = 45 + index * 32;
    return `<path d="M ${x} ${420-h} Q ${x+h*.92} 420 ${x} ${420+h}" fill="none" stroke="${blue}" stroke-width="9" stroke-linecap="round" opacity="${strength * (1-completed*.65)}"/>`;
  }).join('');
  return `
    <rect width="1920" height="1080" fill="url(#dark)"/>
    <rect x="95" y="83" width="79" height="5" rx="3" fill="${blue}"/>
    ${label('Automatic Wi-Fi upload', 95, 151, 62, { weight: 700 })}
    <g clip-path="url(#chargingPanel)">
      <g transform="rotate(-90 396 590)">
        ${picture(uploadingPhoto, -20, 277, 832, 626)}
        ${picture(completedPhoto, -20, 277, 832, 626, `opacity="${completed}"`)}
      </g>
    </g>
    <rect x="96" y="195" width="600" height="790" rx="23" fill="none" stroke="#fff" stroke-opacity=".16" stroke-width="2"/>
    <path d="M 721 649 H 1190" stroke="${blue}" stroke-width="3" stroke-dasharray="6 16" opacity="${.45*(1-completed)}"/>
    <circle cx="758" cy="420" r="9" fill="${blue}"/>
    ${waves}
    ${fileCards}
    <g filter="url(#cardShadow)">
      <rect x="1118" y="304" width="690" height="486" rx="30" fill="#f5f8fb"/>
      ${picture(logo, 1273, 371, 380, 143)}
      <g opacity="${1-completed}">
        <circle cx="1463" cy="605" r="39" fill="#e5f4ff"/>
        <path d="M 1463 626 V 582 M 1448 597 L 1463 582 L 1478 597 M 1440 628 H 1486" stroke="#0099ff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
        ${label('Receiving flight logs', 1463, 713, 38, { fill: '#1e303c', anchor: 'middle', weight: 400 })}
      </g>
      <g opacity="${completed}">
        ${checkmark(1463, 605, 40)}
        ${label('Upload complete', 1463, 713, 38, { fill: '#1e303c', anchor: 'middle', weight: 700 })}
      </g>
    </g>
  `;
}

function logbookScene(time) {
  const highlight = smooth((time - 13.0) / .65);
  const pulse = 1 + Math.sin((time - 13.0) * 4.5) * .09;
  // The marker is positioned over the genuine upload-source icon in the capture.
  const iconX = 1647;
  const iconY = 752;
  return `
    <rect width="1920" height="1080" fill="url(#light)"/>
    ${picture(logo, 112, 67, 216, 81)}
    <rect x="114" y="202" width="82" height="5" rx="3" fill="${blue}"/>
    ${label('Straight into your logbook.', 112, 300, 74, { fill: '#12202a', weight: 700 })}
    <g filter="url(#cardShadow)">
      <rect x="112" y="378" width="1696" height="462" rx="25" fill="#fff"/>
      ${picture(logbook, 144, 384, 1632, 456)}
    </g>
    <g opacity="${highlight}">
      <circle cx="${iconX}" cy="${iconY}" r="${38*pulse}" fill="none" stroke="${blue}" stroke-width="5"/>
      <path d="M ${iconX} ${iconY+43} V 849 L 1504 886" stroke="${blue}" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
      <rect x="1178" y="880" width="608" height="91" rx="45" fill="#d9efff"/>
      ${checkmark(1229, 926, 24)}
      ${label('Auto-uploaded from Leaf', 1269, 939, 35, { fill: '#12364c', weight: 700 })}
    </g>
  `;
}

const defs = `<defs>
  <linearGradient id="dark" x1="0" x2="1" y1="0" y2="1">
    <stop stop-color="#1c272f"/><stop offset="1" stop-color="#0b1217"/>
  </linearGradient>
  <linearGradient id="light" x1="0" x2="1" y1="0" y2="1">
    <stop stop-color="#f8fafb"/><stop offset="1" stop-color="#e0edf6"/>
  </linearGradient>
  <linearGradient id="metal" x1="0" x2="0" y1="0" y2="1">
    <stop stop-color="#eef1ef"/><stop offset="1" stop-color="#929b9c"/>
  </linearGradient>
  <linearGradient id="plugBody" x1="0" x2="1" y1="0" y2="1">
    <stop stop-color="#464c4d"/><stop offset=".55" stop-color="#1c2022"/><stop offset="1" stop-color="#0e1112"/>
  </linearGradient>
  <linearGradient id="topShade" x1="0" x2="0" y1="0" y2="1">
    <stop stop-color="#000" stop-opacity=".45"/><stop offset="1" stop-color="#000" stop-opacity="0"/>
  </linearGradient>
  <clipPath id="portPanel"><rect x="96" y="76" width="696" height="928" rx="24"/></clipPath>
  <clipPath id="chargingPanel"><rect x="96" y="195" width="600" height="790" rx="23"/></clipPath>
  <filter id="plugShadow" x="-100%" y="-40%" width="300%" height="200%"><feDropShadow dx="1" dy="8" stdDeviation="7" flood-opacity=".46"/></filter>
  <filter id="cardShadow" x="-20%" y="-25%" width="145%" height="155%"><feDropShadow dx="0" dy="18" stdDeviation="24" flood-color="#10263b" flood-opacity=".18"/></filter>
</defs>`;

function svgFrame(time) {
  let content;
  if (time < 3) content = plugScene(time);
  else if (time < 5.5) content = chargingScene(time);
  else if (time < 11.5) content = transferScene(time);
  else content = logbookScene(time);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 1920 1080">${defs}${content}</svg>`;
}

async function render(time) {
  return sharp(Buffer.from(svgFrame(time))).jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer();
}

async function main() {
  if (process.argv[2] === '--frame') {
    const time = Number(process.argv[3]);
    await fs.promises.writeFile(path.join(__dirname, `preview-frame-${time}.jpg`), await render(time));
    return;
  }

  const output = path.join(__dirname, 'leaf-upload-preview.mp4');
  const encoder = spawn('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps),
    '-vcodec', 'mjpeg', '-i', 'pipe:0', '-c:v', 'libx264', '-preset', 'fast', '-crf', '19',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output,
  ], { stdio: ['pipe', 'inherit', 'inherit'], windowsHide: true });
  const exited = once(encoder, 'close');
  for (let frame = 0; frame < duration * fps; frame++) {
    const image = await render(frame / fps);
    if (!encoder.stdin.write(image)) await once(encoder.stdin, 'drain');
    if (frame % (fps * 3) === 0) console.log(`Rendered ${frame / fps}s of ${duration}s`);
  }
  encoder.stdin.end();
  const [code] = await exited;
  if (code !== 0) throw new Error(`FFmpeg exited with code ${code}`);
  console.log(output);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
