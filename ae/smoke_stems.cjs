const {chromium}=require(process.argv[2]);
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),os=require('node:os'),path=require('node:path');
const {pathToFileURL}=require('node:url');

const MODEL_PATH=path.join(os.homedir(),'.cache','e-studio','models','htdemucs_fp16weights.onnx');

(async()=>{
  assert(fs.existsSync(MODEL_PATH),'Expected local HTDemucs ONNX model at '+MODEL_PATH);
  const vendorDir=path.resolve('.cache/E-Studio-CEP/vendor');
  const server=http.createServer((req,res)=>{
    if(req.url==='/model.onnx'){
      res.writeHead(200,{'Access-Control-Allow-Origin':'*'});
      fs.createReadStream(MODEL_PATH).pipe(res);
      return;
    }
    const name=path.basename(req.url);
    const file=path.join(vendorDir,name);
    if(fs.existsSync(file)){
      res.writeHead(200,{'Access-Control-Allow-Origin':'*'});
      fs.createReadStream(file).pipe(res);
      return;
    }
    res.writeHead(404);res.end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const {port}=server.address();

  const browser=await chromium.launch({executablePath:process.argv[3],args:['--mute-audio']});
  try{
    const page=await browser.newPage({viewport:{width:640,height:700}});
    const errors=[];
    page.on('pageerror',e=>{errors.push(e);console.error(e)});
    await page.addInitScript(data=>{
      const audio=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
      const vfs=window.__vfs=new Map();
      const fsMock={
        mkdirSync(){},
        readdirSync(){return []},
        existsSync(p){return vfs.has(p)},
        statSync(p){return {size:vfs.get(p).length}},
        readFileSync(p,enc){
          if(p==='dummy')return audio;
          const v=vfs.get(p);
          if(!v)throw Error('ENOENT: '+p);
          if(enc==='utf8')return new TextDecoder().decode(v);
          return v;
        },
        writeFileSync(p,v){vfs.set(p,typeof v==='string'?new TextEncoder().encode(v):new Uint8Array(v))},
        renameSync(a,b){vfs.set(b,vfs.get(a));vfs.delete(a)},
        unlinkSync(p){vfs.delete(p)}
      };
      const mods={
        fs:fsMock,
        path:{join:(...a)=>a.join('/').replace(/\/+/g,'/'),dirname:p=>p.split('/').slice(0,-1).join('/')||'.',resolve:p=>p},
        buffer:{Buffer:{from:x=>x}},
        crypto:{randomBytes:()=>'001',createHash:()=>({update:()=>({digest:()=>'a'.repeat(64)})})}
      };
      window.cep={fs:{readFile:()=>({err:0,data:'RIFF\0WAVE'}),deleteFile:()=>({err:0})}};
      window.cep_node={require:name=>{if(mods[name])return mods[name];throw Error('Unmocked: '+name)}};
      window.__adobe_cep__={evalScript:(expr,cb)=>cb(expr.includes('"capture"')?'ok|123|dummy|F|Star Ride|0|8|15':'ok|1|0|0|0|Comp|Text|1|15')};
    },fs.readFileSync(process.argv[4]).toString('base64'));

    await page.goto(pathToFileURL(process.cwd()+'/.cache/E-Studio-CEP/index.html').href);
    await page.click('#capture');
    await page.waitForFunction(()=>pixels&&!$('main').inert||$('report').classList.contains('error'));
    assert(await page.evaluate(()=>!!pixels),await page.innerText('#report'));

    // 1. Missing model opens settings panel cleanly instead of crashing
    await page.click('#runStems');
    await page.waitForFunction(()=>$('stemStatus').textContent.includes('尚未安装')&&!$('settingsPanel').hidden&&!$('main').inert);

    // 2. Stage real vendor WASM + 158 MB ONNX model into virtual FS and run real WASM Worker separation
    await page.evaluate(async(base)=>{
      const loadFile=async(url,dest)=>{
        const buf=new Uint8Array(await (await fetch(url)).arrayBuffer());
        window.__vfs.set(dest,buf);
      };
      await loadFile(base+'/ort.wasm.min.js','./vendor/ort.wasm.min.js');
      await loadFile(base+'/ort-wasm-simd.wasm','./vendor/ort-wasm-simd.wasm');
      await loadFile(base+'/ort-wasm.wasm','./vendor/ort-wasm.wasm');
      await loadFile(base+'/model.onnx','e-studio-models/htdemucs_fp16weights.onnx');
    },`http://127.0.0.1:${port}`);

    await page.click('#closeSettings');
    await page.click('#runStems');
    await page.waitForFunction(()=>activeStem==='drums'&&!$('main').inert,null,{timeout:120000});
    console.log('WASM stem status:',await page.innerText('#stemStatus'));
    assert.deepEqual(await page.evaluate(()=>[activeStem,...Object.values(stemBuffers||{}).map(b=>b.length)]),['drums',384000,384000,384000,384000]);

    await page.evaluate(()=>setSelection(.17,.33,.2));
    await page.click('#search');
    await page.waitForFunction(()=>points.length>0);
    console.log('Drum candidates:',await page.evaluate(()=>points.length));
    await page.click('#inspect');
    await page.waitForFunction(()=>!$('commit').disabled);
    for(const name of ['bass','vocals','other','mix']){
      await page.click('[data-stem="'+name+'"]');
      await page.waitForFunction(n=>activeStem===n&&!$('main').inert&&!$('search').disabled,name);
      assert(await page.isDisabled('#commit'));
    }
    assert.deepEqual(errors,[]);
    console.log('Passed real WASM HTDemucs separation, switching and preview invalidation.');
  }finally{
    await browser.close();
    server.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1});
