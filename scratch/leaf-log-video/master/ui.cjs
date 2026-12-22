const path = require('node:path');
const fs = require('node:fs');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const icons = require('lucide-react');
const sharp = require('sharp');
const root = path.resolve(__dirname, '../../..');
const fontkit = require(path.join(root, 'node_modules/.pnpm/@foliojs-fork+fontkit@1.9.2/node_modules/@foliojs-fork/fontkit'));
const blue = '#0099ef', dark = '#0b1013', gray = '#606970', faint = '#e0e4e7';
const fonts = new Map();
const runs = new Map();

function text(value, x, y, size = 16, color = dark, weight = 400, anchor = 'start', condensed = false) {
  const fontKey = `${condensed}-${weight}`;
  if (!fonts.has(fontKey)) {
    const file = condensed ? 'RobotoCondensed.ttf' : 'Roboto.ttf';
    fonts.set(fontKey, fontkit.openSync(path.join(root, 'lib/fonts', file)).getVariation({ wght: weight }));
  }
  const font = fonts.get(fontKey), runKey = `${fontKey}/${value}`;
  if (!runs.has(runKey)) {
    const run = font.layout(String(value));
    let advance = 0, glyphs = '';
    for (let i = 0; i < run.glyphs.length; i++) {
      const glyph = run.glyphs[i], position = run.positions[i];
      if(glyph.id===0&&glyph.codePoints[0]===8594){
        glyphs+=`<path transform="translate(${advance+position.xOffset} ${position.yOffset})" d="M85 616H1330L995 951L1090 1046L1590 548L1090 50L995 145L1330 480H85Z"/>`;
        advance+=1660;
      }else{
        if(glyph.path.commands.length) glyphs += `<path transform="translate(${advance + position.xOffset} ${position.yOffset})" d="${glyph.path.toSVG()}"/>`;
        advance += position.xAdvance;
      }
    }
    runs.set(runKey, { glyphs, advance });
  }
  const { glyphs, advance } = runs.get(runKey), scale = size / font.unitsPerEm;
  const left = x - advance * scale * (anchor === 'middle' ? .5 : anchor === 'end' ? 1 : 0);
  return `<g fill="${color}" transform="translate(${left} ${y}) scale(${scale} ${-scale})">${glyphs}</g>`;
}

function icon(name, x, y, size, color = gray, strokeWidth = 1.8) {
  return `<g transform="translate(${x} ${y})">${renderToStaticMarkup(React.createElement(icons[name], { size, color, strokeWidth }))}</g>`;
}
function box(x, y, w, h, fill = '#fff', radius = 5, stroke = faint, extra = '') {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" fill="${fill}" stroke="${stroke}" ${extra}/>`;
}
function group(x, y, scale, content) { return `<g transform="translate(${x} ${y}) scale(${scale})">${content}</g>`; }
function photo(uri, x, y, w, h, mode = 'meet') { return `<image href="${uri}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid ${mode}"/>`; }
function heading(value, x, y, size = 24) { return text(value, x, y, size, dark, 700, 'start', true); }
function line(x1, y1, x2, y2, color = faint, sw = 1) { return `<path d="M${x1} ${y1}H${x2}V${y2}" fill="none" stroke="${color}" stroke-width="${sw}"/>`; }
function button(value, x, y, w, h, filled = true, small = 15, glyph) {
  return box(x, y, w, h, filled ? blue : '#fff', 6, filled ? blue : faint) + (glyph ? icon(glyph, x + 10, y + (h - 16) / 2, 16, filled ? '#fff' : dark) : '') + text(value, x + w / 2 + (glyph ? 8 : 0), y + h / 2 + small * .36, small, filled ? '#fff' : dark, 700, 'middle', true);
}
function field(x, y, w, h, value = '', glyph = '', color = '#858b90') {
  return box(x, y, w, h, '#fff', 5) + (glyph ? icon(glyph, x + 12, y + 10, 16, color) : '') + text(value, x + (glyph ? 36 : 13), y + h * .65, 13.5, color);
}

const rows = [
  ['Mon, Nov 23, 2026','11:50 · 1h 17m','Marshall','','5,650 ft','15.5 km',true,'',false,false],
  ['Sun, Nov 22, 2026','13:00 · 1h 37m','Marshall','Andy Jackson Airpark','6,476 ft','17.6 km',false,'bronze:Triangle',false,false],
  ['Sat, Nov 14, 2026','12:57 · 48m','Ed Levin 600','Ed Levin LZ','3,556 ft','7.6 km',true,'',true,true],
  ['Fri, Oct 30, 2026','15:07 · 3h 10m','Mussel Rock','','948 ft','16.7 km',false,'silver:Clock',false,false],
  ['Tue, Oct 27, 2026','13:18 · 11m','Ed Levin 1750','Ed Levin LZ','2,359 ft','2.7 km',true,'',false,true],
  ['Sun, Oct 25, 2026','14:04 · 37m','Ed Levin 1750','Ed Levin LZ','2,661 ft','5.5 km',true,'',false,true],
  ['Mon, Oct 19, 2026','12:26 · 1h 23m','Dunlap','Dunlap','6,972 ft','23.1 km',true,'silver:Triangle,silver:MoveUpRight',true,false],
  ['Sun, Oct 18, 2026','16:37 · 50m','Dunlap','Dunlap','6,093 ft','8.1 km',true,'',false,true],
  ['Sun, Oct 18, 2026','11:59 · 1h 39m','Dunlap','Dunlap','6,982 ft','28.2 km',true,'gold:Triangle,gold:MoveUpRight,silver:Route',true,true],
  ['Sat, Oct 17, 2026','16:58 · 43m','Dunlap','Dunlap','5,213 ft','9.6 km',true,'',false,true],
  ['Sat, Oct 17, 2026','12:50 · 45m','Dunlap','Dunlap','5,449 ft','12.4 km',true,'',false,true],
  ['Fri, Oct 16, 2026','17:33 · 19m','Dunlap','Dunlap','4,701 ft','5.8 km',true,'',false,true],
  ['Tue, Oct 13, 2026','15:26 · 10m','Mussel Rock - Lemmings','','597 ft','3.0 km',true,'',false,true]
];
const colors = { bronze: ['#d7ac81','#6b401a'], silver: ['#d9dee4','#38444e'], gold: ['#f7d46d','#664700'] };
function trophy(metal, symbol, x, y, scale = 1) {
  const [fill, ink] = colors[metal];
  return group(x, y, scale, box(0,0,43,23,fill,11.5,ink+'66') + icon('Trophy',4,3,17,ink,1.8) + icon(symbol,24,4,15,ink,1.8));
}

async function logbookAssets() {
  const input = path.join(__dirname, 'captures/logbook-clean.jpg');
  const crop = async (left, top, width, height) => `data:image/png;base64,${(await sharp(input).extract({left,top,width,height}).png().toBuffer()).toString('base64')}`;
  const avatar = await crop(16, 6, 82, 82);
  const wing = await crop(549, 191, 35, 26);
  const leaf = `data:image/png;base64,${fs.readFileSync(path.join(root,'public/leaf-auto-upload-transparent.png')).toString('base64')}`;
  const filter = (x, w, title, glyph) => box(x,126,w,36,'#fff',6,'#d6dadd') + (glyph === 'Wing' ? photo(wing,x+7,136,20,16) : icon(glyph,x+9,136,16,'#535b60')) + text(title,x+31,148,12.2,'#535b60') + (title==='Trophies'?'':icon('ChevronDown',x+w-18,138,11,'#535b60'));
  const header = `<clipPath id="av"><circle cx="57" cy="47" r="41"/></clipPath><g clip-path="url(#av)">${photo(avatar,16,6,82,82)}</g>` + heading('James Burgess',113,43,29) + text('@skywardeye',113,72,18,'#818589') + text('·  10 friends',251,72,14,'#818589') + button('Edit logbook',651,31,124,32,false,14,'Pencil') + button('Add flight',782,31,83,32,true,14) + [ ['252h 18m','AIRTIME',17],['523','FLIGHTS',177],['59','SITES',266] ].map(([v,k,x])=>heading(v,x,127,30)+text(k,x,151,12,'#777')).join('') + box(17,167,48,3,blue,0,blue) + text('523 of 523 flights',865,117,12,'#7c8184',400,'end') + filter(385,83,'Sites','Mountain')+filter(475,95,'Wings','Wing')+filter(577,98,'Friends','Users')+filter(683,86,'Trophies','Trophy')+filter(777,88,'Dates','CalendarDays');
  function row(index) {
    const [date,time,site,destination,alt,dist,showWing,awards,publicFlight,auto] = rows[index];
    const siteWidths = { 'Marshall':57,'Mussel Rock':76,'Ed Levin 600':86,'Ed Levin 1750':92,'Dunlap':44,'Mussel Rock - Lemmings':151 };
    const fill = index === 0 || index === 3 ? ['#e4f3fa','#e8f9d2'] : index===6 || index===8 ? ['#e4f3fa','#e2f7c1'] : ['#f1f8fa','#f8fbee'];
    const gradient = `<defs><linearGradient id="r${index}"><stop stop-color="${fill[0]}"/><stop offset="1" stop-color="${fill[1]}"/></linearGradient></defs>`;
    let b = gradient + box(0,0,831,44,`url(#r${index})`,6,'#dbe3df') + text(date,10,18,12.5,'#51575b',700) + text(time,10,35,12.5,'#51575b') + heading(site,137,27,15.5) + (destination ? text('→ '+destination,137+siteWidths[site]+5,27,12.2,'#596268') : '') + icon('Cloud',371,15,14,'#008dcc') + text(alt,389,26,12.4,'#008dcc') + icon('Route',456,14,15,'#008dcc') + text(dist,474,26,12.4,'#008dcc');
    if(showWing) b += photo(wing,532,9,35,26);
    for (const [i,award] of (awards?awards.split(','):[]).entries()) { const [metal,symbol] = award.split(':'); b += trophy(metal,symbol,571+i*48,10); }
    b += `<circle cx="771" cy="22" r="11.5" fill="${publicFlight?'#d8fa05':'#daf4ff'}" stroke="${publicFlight?'#8da800':'#00a1ec'}"/>`+icon(publicFlight?'Globe':'Users',763,14,16,publicFlight?'#2b3a00':'#009be4')+(auto?photo(leaf,789,8,28,29):icon('Monitor',795,12,19,'#777f77'));
    return b;
  }
  const history = box(0,0,882,803,'#fff',0,'none')+header+rows.map((_,i)=>group(17,182+i*49,1,row(i))).join('');
  return {header, row, history};
}

function upload() {
  return box(0,0,660,430,'#fff',0,'none')+heading('Add flight',28,29,16)+box(28,44,40,3,blue,0,blue)+text("Drop an .igc file from your Leaf (or any flight recorder). We'll parse it and build your flight",28,81,15.9,gray)+text('page. New flights use your default privacy setting.',28,105,15.9,gray)+box(28,144,622,199,'#fff',9,'#c6cbd0','stroke-width="1.5" stroke-dasharray="4 3"')+text('Drop your IGC file here',339,232,24,dark,700,'middle',true)+text('Or click to choose a file from your device.',339,270,16,gray,400,'middle')+button('Choose file',28,364,100,40,true,14);
}
function manual() {
  return box(0,0,660,270,'#fff',0,'none')+heading('Or manually enter flight details',28,35,24)+text('Flight date',28,77,14)+text('Duration',348,77,14)+text('(optional)',405,77,14,'#999')+field(28,89,304,37,'mm/dd/yyyy','',dark)+icon('CalendarDays',302,100,14,dark)+field(348,89,148,37,'0')+field(504,89,148,37,'0')+text('Hours',348,139,12,'#818181')+text('Minutes',504,139,12,'#818181')+text('Wing',28,174,14)+text('Flying site',348,174,14)+text('(optional)',418,174,14,'#999')+field(28,185,304,37,'Choose a previous wing or enter a name')+field(348,185,304,37,'Search or enter a site name...','Search')+text('Your sites and public sites',348,244,12,'#818181');
}
function csv() {
  let b=box(0,0,760,518,'#fff',0,'none')+heading('Import logbook',25,26,16)+box(25,41,40,3,blue,0,blue);
  ['1. Choose CSV','2. Match columns','3. Tidy names','4. Review flights'].forEach((s,i)=>{b+=box(25+i*182,68,174,33,i===0?'#eef9ff':'#fff',5,i===0?'#79c7f4':faint)+text(s,37+i*182,89,12.5,i===0?dark:'#82878b');});
  return b+box(25,122,720,380,'#fff',11,faint)+icon('FileSpreadsheet',51,147,24,blue)+heading('Bring your earlier flights along',89,167,20)+text('Use one row per flight. Only the date is required; leave unknown details blank. These flights count toward',50,209,14,gray)+text('your totals and personal bests, with reported measurements identified.',50,230,14,gray)+icon('Download',50,256,16,blue)+text('Download CSV template',73,270,14,'#008bd3')+text('Download an example',238,270,14,'#008bd3')+line(73,272,220,272,'#008bd3')+line(238,272,370,272,'#008bd3')+text('Template dates: YYYY-MM-DD. Duration: minutes. Use altitude_unit (m / ft), distance_unit (km / mi / nmi), and xc_type (open /',50,307,12.1,'#777')+text('fai-triangle / free-triangle). Altitudes are above sea level. Existing CSV headings can be matched in the next step.',50,323,12.1,'#777')+box(50,347,670,130,'#fff',10,'#c6cbd0','stroke-width="1.5" stroke-dasharray="4 3"')+text('Drop your completed CSV here',385,388,15,dark,600,'middle',true)+text('Choose File  No file chosen',385,419,12.5,dark,400,'middle')+text('Drag and drop, or choose a file. Up to 5,000 flights / 2 MB. Nothing is saved until you confirm the review.',385,448,12,'#777',400,'middle');
}
function notes(){return box(0,0,744,267,'#fff',0,'none')+box(12,12,720,242,'#fff',12,faint)+`<circle cx="47" cy="47" r="14" fill="#343d43"/>`+icon('File',39,39,16,'#d5f800')+heading('Notes',69,53,18)+box(33,73,679,137,'#fbfcfd',5,faint)+text("Conditions, line choices, what you'd do differently — anything worth remembering next time",45,99,16,'#818589')+text('you fly here.',45,123,16,'#818589')+text('Changes save automatically',33,231,12.7,'#858a8c');}
function metric(glyph, value, caption, x,y, scale=1) { return group(x,y,scale,`<circle cx="16" cy="20" r="15" fill="#343d43"/>`+icon(glyph,6,10,20,'#e0f600',2.3)+heading(value,40,17,18)+text(caption,40,33,10,'#687078',500)); }
function visibility(focus) {
  const names=['Private','Friends only','Public'];
  const descriptions=['Only you can see this flight.',"Visible to pilots you're friends with.",'Anyone with the link can see this flight.'];
  let b=box(0,0,740,200,'#fff',10,faint)+`<circle cx="34" cy="35" r="14" fill="#343d43"/>`+icon('Eye',26,27,16,'#d5f800',2.5)+heading('Visibility',56,41,19)+text(descriptions[focus],20,83,14,'#818589')+box(20,108,700,49,'#e8edf0',6,'#e4e9ed');
  names.forEach((name,i)=> { b+=box(23+i*232,111,230,43,focus===i?blue:'#fff',4,'none')+text(name,138+i*232,138,16,focus===i?'#fff':'#496477',700,'middle',true); }); return b;
}
function checkbox(x,y,checked,disabled=false) {return box(x,y,16,16,checked?(disabled?'#c9ccce':'#101415'):'#fff',2,disabled?'#c9ccce':'#656b70')+(checked?icon('Check',x+1,y+1,14,'#fff',3):'');}
function share(after) {
  let b=box(0,0,454,430,'#fff',12,faint)+heading('Share replay',23,48,25)+icon('X',406,32,15,dark)+text('Include flights',23,86,16,dark,600)+box(23,101,406,113,'#fff',11,faint)+line(23,157,429,157)+checkbox(35,113,true,true)+text('James Burgess',63,126,16,dark,600)+text('12:58–14:14',186,126,12,'#787e81')+text('Opened flight · Public',63,146,12.5,'#787e81')+checkbox(35,170,true)+text('Scott O’Brien',63,183,16,dark,600)+text('13:03–14:13',169,183,12,'#787e81')+text('Public',63,202,12.5,'#787e81')+text('Opening view',23,248,16,dark,600)+checkbox(23,264,after)+text('Start at the current replay time',47,277,14)+checkbox(23,292,after)+text('Use my current map and camera mode',47,305,14)+text('Satellite · Follow',47,323,12.5,'#818589')+text('Anyone with the link can watch these 2 public flights.',23,358,14,'#626b71')+button('Copy public link',310,375,119,32,true,14);
  return b;
}
module.exports = {text,icon,box,group,photo,heading,line,button,field,logbookAssets,trophy,upload,manual,csv,notes,metric,visibility,share};
