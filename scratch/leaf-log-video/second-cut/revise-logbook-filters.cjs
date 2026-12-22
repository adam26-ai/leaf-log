const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const sharp = require('sharp');

const dir = __dirname;
const rendered = path.join(dir, 'rendered');
const timeline = JSON.parse(fs.readFileSync(path.join(dir, 'shot-timeline.json'), 'utf8'));
const narration = JSON.parse(fs.readFileSync(path.join(dir, '../neural-narration/take-2/narration-timeline.json'), 'utf8'));
const history = timeline.find(s => s.name === 'personal-history');
const filters = timeline.find(s => s.name === 'logbook-filters');
const section = narration.sections.find(s => s.title === 'Your personal logbook');
const still = path.join(rendered, 'history-last-frame.png');
const replacement = path.join(rendered, '08-logbook-filters-revised.mp4');
const previous = path.join(dir, 'leaf-log-overview-second-cut-revised.mp4');
const output = path.join(dir, 'leaf-log-overview-second-cut-v3.mp4');

function ffmpeg(args) {
  const proc = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit', windowsHide: true });
  if (proc.error || proc.status !== 0) throw proc.error || new Error(`ffmpeg failed (${proc.status})`);
}

const clamp = v => Math.max(0, Math.min(1, v));
const smooth = v => { const p = clamp(v); return p * p * (3 - 2 * p); };

// Pixel centers and dimensions measured from the final frame of the actual logbook
// shot. Holding that frame avoids a cut or a change in framing during the sentence.
const controls = [
  { word: 'site,', x: 929, y: 307, rx: 92, ry: 46 },
  { word: 'wing,', x: 1134, y: 307, rx: 103, ry: 46 },
  { word: 'friends', x: 1352, y: 307, rx: 105, ry: 46 },
  { word: 'date,', x: 1763, y: 307, rx: 96, ry: 46 },
].map(control => {
  const word = section.words.find(word => word.text === control.word);
  if (!word) throw new Error(`Missing word timing: ${control.word}`);
  return { ...control, start: word.start - 0.065, end: word.end };
});

function ring(control, time) {
  const age = time - control.start;
  if (age < 0 || time > control.end + 0.16) return '';
  // Fast, rubber-band pop followed by a short settled hold, synced to the narration.
  let scale;
  if (age < 0.105) scale = 0.55 + 0.47 * (1 - Math.pow(1 - age / 0.105, 3));
  else scale = 1.02 - 0.02 * smooth((age - 0.105) / 0.12);
  const opacity = Math.min(smooth(age / 0.055), 1 - smooth((time - control.end) / 0.16));
  return `<ellipse cx="${control.x}" cy="${control.y}" rx="${control.rx * scale}" ry="${control.ry * scale}" fill="#0099ff" fill-opacity="${0.055 * opacity}" stroke="#0099ff" stroke-width="6" stroke-opacity="${opacity}"/>`;
}

async function main() {
  ffmpeg(['-i', path.join(rendered, '07-personal-history.mp4'), '-vf', `select=eq(n\\,${history.count - 1})`, '-frames:v', '1', '-update', '1', still]);
  const base = fs.readFileSync(still);
  const encoder = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', '30', '-c:v', 'mjpeg', '-i', 'pipe:0', '-frames:v', String(filters.count), '-an', '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', '-threads', '4', '-r', '30', replacement], { windowsHide: true, stdio: ['pipe', 'inherit', 'inherit'] });
  const done = once(encoder, 'close');
  const cleanFrame = await sharp(base).jpeg({ quality: 96, chromaSubsampling: '4:4:4' }).toBuffer();
  for (let i = 0; i < filters.count; i++) {
    const t = Math.round(filters.start * 30) / 30 + i / 30;
    const rings = controls.map(control => ring(control, t)).join('');
    let frame = cleanFrame;
    if (rings) {
      const overlay = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080">${rings}</svg>`);
      frame = await sharp(base).composite([{ input: overlay }]).jpeg({ quality: 96, chromaSubsampling: '4:4:4' }).toBuffer();
    }
    if (!encoder.stdin.write(frame)) await once(encoder.stdin, 'drain');
  }
  encoder.stdin.end();
  const [code] = await done;
  if (code !== 0) throw new Error(`Filter sequence encoding failed (${code})`);

  const shots = timeline.map((shot, i) => {
    if (shot === filters) return replacement;
    if (shot.name === 'expand-to-whole-day') return path.join(rendered, '16-relive-the-day-revised.mp4');
    return path.join(rendered, `${String(i + 1).padStart(2, '0')}-${shot.name}.mp4`);
  });
  const concat = path.join(rendered, 'concat-revised-filters.txt');
  for (const shot of shots) if (!fs.existsSync(shot)) throw new Error(`Missing clip: ${shot}`);
  fs.writeFileSync(concat, shots.map(shot => `file '${shot.replaceAll('\\', '/')}'`).join('\n') + '\n');
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', concat, '-i', previous, '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-movflags', '+faststart', '-t', '79.42', output]);
  console.log(output);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
