const {chromium}=require(process.argv[2]);
const assert=require('node:assert/strict'),fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const create=new Function('window',fs.readFileSync('ae/stems.js','utf8')+'\nreturn createAESeparator')(new EventTarget());
const separator=create(require,process.cwd());
(async()=>{
  const browser=await chromium.launch({executablePath:process.argv[3],args:['--mute-audio']});
  try{
    const page=await browser.newPage({viewport:{width:640,height:600}});
    const errors=[];
    page.on('pageerror',e=>{errors.push(e);console.error(e)});
    await page.exposeFunction('separateTest',async data=>{
      const result=await separator(new Blob([Buffer.from(data,'base64')]));
      return {...result,buffers:result.buffers.map(([name,b])=>[name,Buffer.from(b).toString('base64')])};
    });
    await page.addInitScript(data=>{
      const audio=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
      window.cep={fs:{readFile:()=>({err:0,data:'RIFF\0WAVE'}),deleteFile:()=>({err:0})}};
      window.cep_node={require:name=>{
        if(name==='fs')return {readFileSync:()=>audio};
        throw Error('Only audio input is mocked');
      }};
      window.__adobe_cep__={evalScript:(expr,cb)=>cb(expr.includes('"capture"')?'ok|123|dummy|F|EmoCosine,mami - Star Ride (feat. mami)|0|8|15':'ok|1|0|0|0')};
    },fs.readFileSync(process.argv[4]).toString('base64'));
    await page.goto(pathToFileURL(process.cwd()+'/.cache/E-Studio-CEP/index.html').href);
    await page.click('#capture');
    await page.waitForFunction(()=>pixels&&!$('main').inert||$('report').classList.contains('error'));
    assert(await page.evaluate(()=>!!pixels),await page.innerText('#report'));
    await page.click('#runStems');
    await page.waitForFunction(()=>$('stemStatus').textContent.includes('失败')&&!$('main').inert);
    await page.evaluate(()=>{
      // Chromium has no CEP Node context. Run the same bridge in the Node test process.
      initAESeparator=()=>async blob=>{
        const reader=new FileReader();
        const data=await new Promise(resolve=>{reader.onload=()=>resolve(reader.result.split(',')[1]);reader.readAsDataURL(blob)});
        const result=await separateTest(data);
        const buffers=result.buffers.map(([name,s])=>[name,Uint8Array.from(atob(s),c=>c.charCodeAt(0)).buffer]);
        return {...result,buffers};
      };
    });
    await page.click('#runStems');
    await page.waitForFunction(()=>!$('main').inert,null,{timeout:90000});
    console.log(await page.innerText('#stemStatus'));
    assert.deepEqual(await page.evaluate(()=>[activeStem,...Object.values(stemBuffers||{}).map(b=>b.length)]),['drums',384000,384000,384000,384000]);
    await page.evaluate(()=>setSelection(.17,.33,.2));
    await page.click('#search');
    await page.waitForFunction(()=>points.length>0);
    console.log('Drum candidates',await page.evaluate(()=>points.length));
    await page.click('#inspect');
    await page.waitForFunction(()=>!$('commit').disabled);
    for(const name of ['bass','vocals','other','mix']){
      await page.click('[data-stem="'+name+'"]');
      await page.waitForFunction(n=>activeStem===n&&!$('main').inert&&!$('search').disabled,name);
      assert(await page.isDisabled('#commit'));
    }
    assert.deepEqual(errors,[]);
    console.log('Passed switch, preview invalidation, fallback and separation.');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
