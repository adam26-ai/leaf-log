// An isolated, real-provider browser probe using the same MapLibre version,
// satellite style URL and DEM source as FlightReplay3D. No database is needed.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const root = path.resolve(__dirname, '../..');
const { parse } = require('dotenv');
const environment = parse(fs.readFileSync(path.join(root, '.env.local')));
const key = environment.NEXT_PUBLIC_MAPTILER_KEY;
if (!key) throw new Error('MapTiler key is absent in .env.local');
const dist = path.join(root, 'node_modules/maplibre-gl/dist');
const redact = value => String(value).replaceAll(key, '[key]').replace(/([?&]key=)[^&\s"']+/gi, '$1[key]');
const capture = path.join(__dirname, 'local-map-check.png');
const origin = 'http://localhost:3000';
const html = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/maplibre-gl.css"><style>body{margin:0}#map{width:100vw;height:100vh}</style></head><body><div id="map"></div><script src="/maplibre-gl.js"></script><script>
const satellite = ${JSON.stringify(`https://api.maptiler.com/maps/satellite/style.json?key=${encodeURIComponent(key)}`)};
const street = 'https://tiles.openfreemap.org/styles/positron';
const state = window.probe = { idle: false, rendered: false, dem: false, errors: [] };
const map = new maplibregl.Map({container:'map',style:satellite,center:[-121.883,37.511],zoom:12,pitch:62,bearing:-20,maxPitch:80});
window.probeMap = map;
map.on('error', ev => state.errors.push(String(ev.error?.message || ev.error || 'map error')));
map.on('style.load', () => {
  if (!map.getSource('dem')) map.addSource('dem',{type:'raster-dem',tiles:['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],encoding:'terrarium',tileSize:256,maxzoom:13});
  map.setTerrain({source:'dem',exaggeration:1});
});
map.on('render',() => state.rendered=true);
map.on('idle',() => {
  state.idle = true;
  state.dem = Boolean(map.getSource('dem') && map.isSourceLoaded('dem'));
  state.elevation = map.queryTerrainElevation([-121.883,37.511],{exaggerated:false});
});
window.useStreet = () => { state.idle=false; state.dem=false; map.setStyle(street); };
</script></body></html>`;
const server = http.createServer((req,res) => {
  const file = req.url === '/maplibre-gl.js' ? 'maplibre-gl.js' : req.url === '/maplibre-gl.css' ? 'maplibre-gl.css' : null;
  if(file) {
    res.writeHead(200,{'Content-Type':file.endsWith('.js')?'text/javascript':'text/css'});
    fs.createReadStream(path.join(dist,file)).pipe(res);
  } else if(req.url === '/') { res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(html); }
  else { res.writeHead(404);res.end(); }
});

async function main() {
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(3000,'localhost',resolve);});
  let browser;
  try {
    browser = await chromium.launch({channel:'chrome',headless:true,args:['--enable-gpu']});
    const page = await browser.newPage({viewport:{width:1280,height:720},deviceScaleFactor:1});
    const responses = {}, failures = {}, errorBodies = [];
    function kind(raw) {
      const u = new URL(raw);
      if(u.hostname === 'api.maptiler.com' || u.hostname.endsWith('.maptiler.com')) return u.pathname.includes('/maps/satellite/style.json') ? 'satelliteStyle' : 'maptilerTilesOrResources';
      if(u.hostname === 's3.amazonaws.com' && u.pathname.startsWith('/elevation-tiles-prod/')) return 'awsTerrain';
      if(u.hostname === 'tiles.openfreemap.org') return 'openFreeMap';
      return null;
    }
    page.on('response', async response => {
      const k=kind(response.url()); if(!k)return;
      const s=String(response.status()); responses[k] ??= {}; responses[k][s]=(responses[k][s]||0)+1;
      if(k==='satelliteStyle' && response.status()>=400){try{errorBodies.push(redact((await response.text()).slice(0,400)));}catch{}}
    });
    page.on('requestfailed', request => {
      const k=kind(request.url());if(!k)return;
      const reason=request.failure()?.errorText || 'failed'; failures[k] ??= {}; failures[k][reason]=(failures[k][reason]||0)+1;
    });
    await page.goto(origin,{waitUntil:'domcontentloaded',timeout:15000});
    await page.waitForFunction(()=>window.probe?.idle || window.probe?.errors.length,null,{timeout:25000}).catch(()=>{});
    await page.waitForTimeout(1200);
    const first = await page.evaluate(()=>window.probe ? {...window.probe, mapLoaded:window.probeMap.loaded()} : null);
    console.log(JSON.stringify({origin, satellite: first, responses, failures, errorBodies},null,2).replaceAll(key,'[key]'));
    if(first?.idle && first?.dem && (responses.satelliteStyle?.['200']||0)>0 && (responses.maptilerTilesOrResources?.['200']||0)>0){
      await page.screenshot({path:capture});
      console.log('Actual local satellite and terrain screenshot saved.');
    } else {
      await page.evaluate(()=>window.useStreet?.());
      await page.waitForFunction(previousErrors=>window.probe?.idle || window.probe?.errors.length > previousErrors,first?.errors?.length || 0,{timeout:25000}).catch(()=>{});
      const terrain=await page.evaluate(()=>window.probe ? {...window.probe,mapLoaded:window.probeMap.loaded()} : null);
      console.log(JSON.stringify({keylessMapAndTerrain:terrain,responses,failures},null,2).replaceAll(key,'[key]'));
      if(terrain?.idle && terrain?.dem)await page.screenshot({path:capture});
    }
  } finally {
    await browser?.close();
    await new Promise(resolve=>server.close(resolve));
  }
}
main().catch(error=>{ console.error(redact(error.message));process.exitCode=1; });
