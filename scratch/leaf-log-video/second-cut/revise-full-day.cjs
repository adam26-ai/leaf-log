const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const dir = __dirname;
const rendered = path.join(dir, 'rendered');
const recording = path.join(dir, '..', 'source-assets', 'screen-recordings', 'Screen Recording 2026-12-20 185654.mp4');
const original = path.join(dir, 'leaf-log-overview-second-cut.mp4');
const replacement = path.join(rendered, '16-relive-the-day-revised.mp4');
const output = path.join(dir, 'leaf-log-overview-second-cut-revised.mp4');
const shotTiming = JSON.parse(fs.readFileSync(path.join(dir, 'shot-timeline.json'), 'utf8'));
const dayShot = shotTiming.find(s => s.name === 'expand-to-whole-day');

function ffmpeg(args) {
  const process = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-filter_complex_threads', '2', ...args], { stdio: 'inherit', windowsHide: true });
  if (process.error || process.status !== 0) throw process.error || new Error(`ffmpeg failed (${process.status})`);
}

// The actual sample shows a calendar click, a rapid seek back to Carlin's launch,
// his flight, the gap before Bethany's launch, her flight, and the later group replay.
// Give each active flight time on screen while compressing the inactive periods.
const beats = [
  { from: 2.90, to: 3.36, frames: 10 },
  { from: 4.55, to: 5.08, frames: 11 },
  { from: 5.08, to: 5.52, frames: 30 },
  { from: 5.52, to: 6.76, frames: 11 },
  { from: 6.76, to: 7.60, frames: 33 },
  { from: 7.60, to: 10.25, frames: 32 },
];
if (beats.reduce((n, b) => n + b.frames, 0) !== dayShot.count) throw new Error('Day shot frame count changed');

const split = beats.map((_, i) => `[source${i}]`).join('');
const trims = beats.map(({from, to, frames}, i) => {
  const speed = (frames / 30) / (to - from);
  return `[source${i}]trim=start=${from}:end=${to},setpts=(PTS-STARTPTS)*${speed},fps=30,tpad=stop_mode=clone:stop_duration=0.12,trim=end_frame=${frames},setpts=N/(30*TB)[beat${i}]`;
});
const join = `${beats.map((_,i) => `[beat${i}]`).join('')}concat=n=${beats.length}:v=1:a=0,setpts=N/(30*TB),split=4[map][timeline][clock][credits]`;

// Keep the actual site's map wide enough for both flying sites. The narrow band at
// the bottom is the real timeline, including the calendar toggle and pilot avatars.
// Reframe the map independently, and keep the replay time and map credits legible.
const whole = 'min(on/126,1)';
const out = 'min(on/64,1)';
const back = 'max(0,min((on-64)/62,1))';
const smooth = x => `(${x}*${x}*(3-2*${x}))`;
const zoom = `1.060-0.060*${smooth(out)}+0.027*${smooth(back)}`;
const offset = `(iw-iw/zoom)*(0.82-0.34*${smooth(whole)})`;
const pan = `8+70*${smooth('min(n/126,1)')}`;
const filter = [
  `[0:v]split=${beats.length}${split}`,
  ...trims,
  join,
  `[map]crop=1528:872:12:170,scale=3056:1744:flags=bicubic,crop=3056:1440:0:'${pan}',zoompan=z='${zoom}':x='${offset}':y='(ih-ih/zoom)*0.08':d=1:s=1920x904:fps=30[wide]`,
  '[timeline]crop=1586:146:0:1044,scale=1920:176:flags=lanczos[bar]',
  '[clock]crop=302:66:28:962,scale=370:81:flags=lanczos[time]',
  '[credits]crop=398:38:1131:986,scale=470:45:flags=lanczos[attribution]',
  '[wide][time]overlay=18:812:shortest=1[withtime]',
  '[withtime][attribution]overlay=1430:844:shortest=1[mapwithlabels]',
  '[mapwithlabels][bar]vstack=inputs=2:shortest=1[v]',
].join(';');

ffmpeg(['-i', recording, '-filter_complex', filter, '-map', '[v]', '-an', '-frames:v', String(dayShot.count), '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', '-threads', '4', '-r', '30', replacement]);

const files = shotTiming.map((shot,i) => shot === dayShot ? replacement : path.join(rendered, `${String(i+1).padStart(2,'0')}-${shot.name}.mp4`));
for (const file of files) if (!fs.existsSync(file)) throw new Error(`Missing clip: ${file}`);
const concat = path.join(rendered, 'concat-revised-day.txt');
fs.writeFileSync(concat, files.map(file => `file '${file.replaceAll('\\','/')}'`).join('\n') + '\n');
// Copy the approved narration/music stream from the delivered second cut exactly.
ffmpeg(['-f','concat','-safe','0','-i',concat,'-i',original,'-map','0:v:0','-map','1:a:0','-c','copy','-movflags','+faststart','-t','79.42',output]);
console.log(output);
