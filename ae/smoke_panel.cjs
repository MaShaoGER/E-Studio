// Browser integration test. Supply a 22s AE PCM capture with the 20s Star Ride excerpt at 2s.
const {chromium}=require(process.argv[2]||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
const {pathToFileURL}=require('node:url');
(async()=>{
  const browser=await chromium.launch({executablePath:process.argv[3],args:['--mute-audio']});
  try {
    const page=await browser.newPage({viewport:{width:640,height:460}});
    page.setDefaultTimeout(10000);
    const errors=[];
    page.on('pageerror',e=>{errors.push(e); console.error(e)});
    await page.addInitScript(data=>{
      window.cep={fs:{readFile:()=>({data,err:0}),deleteFile:()=>({err:0})}};
      window.calls=[];
      window.__adobe_cep__={evalScript:(expr,cb)=>{
        const [name,id,times]=JSON.parse('['+expr.slice(expr.indexOf('(')+1,-1)+']');
        calls.push([name,id,times]);
        cb(name==='capture'?'ok|123|dummy|Test|Audio|0|22|30':'ok|'+times.length+'|0|0|0');
      }};
    },fs.readFileSync(process.argv[4]||'.cache/capture.aif').toString('base64'));
    await page.goto(pathToFileURL(process.cwd()+'/.cache/E-Studio-CEP/index.html').href);
    await page.click('#capture');
    await page.waitForFunction(()=>pixels && !$('main').inert);
    assert.deepEqual(await page.evaluate(()=>[rate,duration]),[48000,22]);
    await page.evaluate(()=>setSelection(2.145,2.275,2.17));
    await page.click('#search');
    await page.waitForFunction(()=>points.length>0);
    await page.click('#inspect');
    await page.waitForFunction(()=>!$('commit').disabled);
    await page.click('#add');
    assert(await page.isDisabled('#commit'));
    await page.click('#inspect');
    await page.click('#commit');
    const calls=await page.evaluate(()=>window.calls);
    assert.deepEqual(calls.map(x=>x[0]),['capture','preview','preview','write']);
    assert.deepEqual(calls[2][2],calls[3][2]);
    assert(calls[1][2].some(t=>Math.abs(t-2.17)<.02));
    assert.deepEqual(errors,[]);
    console.log('48 kHz panel search:',calls[1][2].length,'candidates. Preview invalidation and write request passed.');
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
