const fs = require('node:fs');
const path = require('node:path');
const dir = __dirname;
const scenes = JSON.parse(fs.readFileSync(path.join(dir,'overview-scenes.json'),'utf8'));

function timestamp(seconds) {
  return `${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
}

let elapsed = 0;
for (const scene of scenes) {
  scene.start = elapsed;
  elapsed += scene.seconds;
  scene.end = elapsed;
  scene.time = `${timestamp(scene.start)}–${timestamp(scene.end)}`;
}

const markdown = ['# Leaf Log overview — draft 1 review', '', `**Runtime** ${timestamp(elapsed)}.`, '',
  'The narration below is the exact script used for the draft voiceover. Edit the narration directly and add separate comments on the script and on the visual sequence. The timecodes identify the current cut.', ''];
for (const scene of scenes) {
  markdown.push(`## ${scene.id.slice(0,2)}. ${scene.title} (${scene.time})`, '', '**Narration**', '', scene.narration, '', '**Visuals and clips**', '', scene.visuals, '', '**Script comments**', '', '- ', '', '**Visual comments**', '', '- ', '');
}
fs.writeFileSync(path.join(dir,'overview-script-review.md'),markdown.join('\n')+'\n');

const data = JSON.stringify(scenes).replaceAll('<','\\u003c');
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Leaf Log overview review</title>
<style>
:root{font-family:Arial,Helvetica,sans-serif;color:#1d2d37;background:#eef3f6;line-height:1.5;--blue:#007dcc;--line:#cddce5}*{box-sizing:border-box}body{margin:0}.container{max-width:1520px;margin:auto;padding:34px 32px 60px}.header{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;margin-bottom:24px}.eyebrow{height:5px;width:58px;background:#0099ff;margin-bottom:13px;border-radius:2px}h1{font-size:clamp(28px,3vw,42px);line-height:1.13;letter-spacing:-.04em;margin:0 0 8px}.subtitle{margin:0;color:#506a7a;font-size:15px}.layout{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(360px,.95fr);align-items:start;gap:24px}.player{position:sticky;top:20px;background:#12232d;border-radius:14px;padding:14px;color:#fff;box-shadow:0 5px 20px #2544541a}.player video{width:100%;display:block;background:#071016;border-radius:8px;aspect-ratio:16/9}.player-footer{padding:12px 9px 5px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}.player-footer strong{font-size:17px}.player-footer small{color:#b6cfde}.cards{display:grid;gap:17px}article{background:#fff;border:1px solid var(--line);border-radius:12px;padding:22px;box-shadow:0 2px 9px #2544540a}article.active{border-color:#0099ff;box-shadow:0 0 0 1px #0099ff}h2{margin:0;font-size:21px;line-height:1.25;letter-spacing:-.02em}.scene-top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:15px}.time{font-size:13px;color:#31576c;margin-top:4px;font-variant-numeric:tabular-nums}.visuals{margin:5px 0 17px;color:#405a68;font-size:14px}label{display:block;font-weight:700;font-size:13px;margin:13px 0 5px}textarea{display:block;width:100%;min-height:76px;resize:vertical;border:1px solid #bdceda;border-radius:7px;padding:10px;font:15px/1.5 Arial,Helvetica,sans-serif;color:#182a37;background:#fff}textarea.narration{min-height:102px;background:#f8fbfd}textarea:focus{outline:2px solid #0099ff;outline-offset:1px}button{background:#007dcc;color:#fff;border:0;border-radius:7px;padding:11px 16px;font:600 14px Arial,Helvetica,sans-serif;white-space:nowrap;cursor:pointer}button:hover{background:#0065a7}button:focus-visible{outline:3px solid #80cfff;outline-offset:3px}.scene-top button{background:#e6f4fd;color:#066aab;padding:8px 12px}.scene-top button:hover{background:#cbe9fb}.actions{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.status{font-size:12px;color:#516d7c}.notes{background:#fff;border-radius:8px;color:#425b6b;padding:12px 15px;margin-top:14px;font-size:13px}.comments{display:grid;grid-template-columns:1fr 1fr;gap:10px}.nav{display:flex;flex-wrap:wrap;gap:6px;padding:10px 8px 4px}.nav button{background:#264350;color:white;padding:7px 10px;font-size:12px}.nav button:hover{background:#355967}@media(max-width:950px){.container{padding:20px}.layout{grid-template-columns:1fr}.player{position:static}.header{align-items:flex-start;flex-direction:column}.comments{grid-template-columns:1fr}}@media print{.player,.actions,.nav,.scene-top button{display:none}.layout{display:block}.container{padding:0}.cards{display:block}article{border:0;box-shadow:none;break-inside:avoid;margin-bottom:12px}textarea{overflow:visible}}</style></head>
<body><main class="container"><header class="header"><div><div class="eyebrow"></div><h1>Leaf Log overview — draft 1</h1><p class="subtitle">2:01 cut with draft narration and original instrumental music</p></div><div class="actions"><button id="export">Export script &amp; feedback</button><span class="status" id="status" role="status">Changes stay in this browser.</span></div></header>
<div class="layout"><section class="player"><video id="video" controls preload="metadata" src="leaf-log-overview-draft.mp4"></video><div class="player-footer"><strong id="current">Full video</strong><small>Choose a scene to jump to its timecode.</small></div><nav class="nav" id="nav" aria-label="Scene timecodes"></nav><div class="notes">Edit the spoken words in the narration field. Comment on the wording and visual clips separately. Export the review when you're ready to share the revisions.</div></section><section class="cards" id="scene-list" aria-label="Script and visual feedback"></section></div></main>
<script>
const scenes=${data};const key='leaf-log-overview-review-draft-1';const video=document.getElementById('video');const list=document.getElementById('scene-list');const nav=document.getElementById('nav');const status=document.getElementById('status');let review={};let selected=null;
try{review=JSON.parse(localStorage.getItem(key)||'{}')}catch{review={}}
function save(){try{localStorage.setItem(key,JSON.stringify(review));status.textContent='Saved in this browser.'}catch{status.textContent='Export to save your changes.'}}
function field(parent,title,value,className,onEdit){const label=document.createElement('label');label.textContent=title;const input=document.createElement('textarea');input.className=className;input.value=value;input.setAttribute('aria-label',title);input.addEventListener('input',()=>{onEdit(input.value);save()});label.appendChild(input);parent.appendChild(label);return input}
function seek(scene){selected=scene;video.currentTime=scene.start;video.play().catch(()=>{});document.getElementById('current').textContent=scene.title+' · '+scene.time;document.querySelectorAll('article').forEach(a=>a.classList.toggle('active',a.id===scene.id))}
for(const scene of scenes){const values=review[scene.id]||{narration:scene.narration,scriptComments:'',visualComments:''};review[scene.id]=values;const article=document.createElement('article');article.id=scene.id;const top=document.createElement('div');top.className='scene-top';const heading=document.createElement('div');const h=document.createElement('h2');h.textContent=scene.id.slice(0,2)+'. '+scene.title;heading.appendChild(h);const time=document.createElement('div');time.className='time';time.textContent=scene.time;heading.appendChild(time);top.appendChild(heading);const play=document.createElement('button');play.textContent='▶ Review scene';play.onclick=()=>seek(scene);top.appendChild(play);article.appendChild(top);field(article,'Narration (exact draft script)',values.narration,'narration',v=>values.narration=v);const label=document.createElement('label');label.textContent='Visuals and clips';article.appendChild(label);const visual=document.createElement('p');visual.className='visuals';visual.textContent=scene.visuals;article.appendChild(visual);const comments=document.createElement('div');comments.className='comments';field(comments,'Script comments',values.scriptComments,'',v=>values.scriptComments=v);field(comments,'Visual comments',values.visualComments,'',v=>values.visualComments=v);article.appendChild(comments);list.appendChild(article);const jump=document.createElement('button');jump.textContent=scene.id.slice(0,2)+' · '+scene.time.split('–')[0];jump.title=scene.title;jump.onclick=()=>{seek(scene);article.scrollIntoView({behavior:'smooth',block:'nearest'})};nav.appendChild(jump)}
video.addEventListener('timeupdate',()=>{if(selected&&video.currentTime>=selected.end-.025){video.pause();selected=null}});video.addEventListener('seeking',()=>{if(selected&&(video.currentTime<selected.start-.25||video.currentTime>selected.end+.25))selected=null});
document.getElementById('export').onclick=()=>{let lines=['# Leaf Log overview — draft 1 feedback',''];for(const s of scenes){const r=review[s.id];lines.push('## '+s.id.slice(0,2)+'. '+s.title+' ('+s.time+')','','**Narration (revised)**','',r.narration,'','**Visuals and clips**','',s.visuals,'','**Script comments**','',r.scriptComments||'—','','**Visual comments**','',r.visualComments||'—','')};const file=new Blob([lines.join(String.fromCharCode(10))],{type:'text/markdown'});const a=document.createElement('a');a.href=URL.createObjectURL(file);a.download='leaf-log-overview-feedback.md';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);status.textContent='Review exported.'};
</script></body></html>`;
fs.writeFileSync(path.join(dir,'overview-review.html'),html);

function srtTime(seconds) {
  const ms=Math.floor(seconds*1000+0.5);
  return `${String(Math.floor(ms/3600000)).padStart(2,'0')}:${String(Math.floor(ms/60000)%60).padStart(2,'0')}:${String(Math.floor(ms/1000)%60).padStart(2,'0')},${String(ms%1000).padStart(3,'0')}`;
}
// Draft subtitle timing is allocated to the spoken sentences within each scene.
let captionIndex=1;
const captions=[];
for(const scene of scenes){const sentences=scene.narration.match(/[^.?!]+[.?!]?/g).map(s=>s.trim()).filter(Boolean); const words=sentences.reduce((sum,s)=>sum+s.split(/\s+/).length,0);let time=scene.start+.22;for(const sentence of sentences){const next=time+(scene.seconds-.6)*sentence.split(/\s+/).length/words;captions.push(`${captionIndex++}\n${srtTime(time)} --> ${srtTime(next)}\n${sentence}\n`);time=next;}}
fs.writeFileSync(path.join(dir,'overview-draft-captions.srt'),captions.join('\n'));
console.log(`Created editable ${timestamp(elapsed)} review and script.`);
