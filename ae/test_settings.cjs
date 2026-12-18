const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const crypto=require('node:crypto');

const settingsApi=new Function('window',fs.readFileSync(path.join(__dirname,'settings.js'),'utf8')+'\nreturn {createSettingsStore,defaultStudioDirs,compareSemver,checkLatestRelease}')({});
const stemsApi=new Function('window',fs.readFileSync(path.join(__dirname,'stems.js'),'utf8')+'\nreturn {inspectModel,downloadModel,importModelFile,resolveModelUrl,STEM_MODEL_NAME}')({});

function makeTempDir(prefix){
  fs.mkdirSync(path.resolve('.cache'),{recursive:true});
  return fs.mkdtempSync(path.resolve('.cache',prefix));
}

test('settings store persists, recovers from bad JSON, and resolves URLs',()=>{
  const dir=makeTempDir('settings-test-');
  try{
    const store=settingsApi.createSettingsStore(require,dir);
    const initial=store.load();
    assert.equal(initial.modelSource,'mirror');
    assert.equal(initial.autoCacheAudio,true);
    assert.equal(initial.markerComment,'节奏命中');
    assert.match(stemsApi.resolveModelUrl(initial),/hf-mirror\.com/);

    const updated=store.update({modelSource:'custom',customModelUrl:'https://example.com/model.onnx',markerComment:''});
    assert.equal(updated.markerComment,'');
    assert.equal(stemsApi.resolveModelUrl(updated),'https://example.com/model.onnx');
    assert.equal(store.load().customModelUrl,'https://example.com/model.onnx');

    fs.writeFileSync(store.filePath,'{broken-json');
    assert.equal(store.load().modelSource,'mirror');
  }finally{
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test('downloadModel supports redirects, Range resume, SHA-256 verification and cancel',async()=>{
  const dir=makeTempDir('dl-test-');
  const payload=crypto.randomBytes(24*1024);
  const expectedSha=crypto.createHash('sha256').update(payload).digest('hex');

  const server=http.createServer((req,res)=>{
    if(req.url==='/redirect'){
      res.writeHead(302,{Location:'/model'});
      res.end();
      return;
    }
    if(req.url==='/bad'){
      res.writeHead(200,{'Content-Length':String(payload.length)});
      res.end(Buffer.alloc(payload.length,7));
      return;
    }
    if(req.url==='/slow'){
      res.writeHead(200,{'Content-Length':String(payload.length)});
      res.write(payload.subarray(0,4096));
      const timer=setTimeout(()=>{try{res.end(payload.subarray(4096))}catch(_){}},2000);
      req.on('close',()=>clearTimeout(timer));
      return;
    }
    const range=req.headers.range;
    if(range){
      const m=/bytes=(\d+)-/.exec(range);
      const start=Number(m[1]);
      if(start>=payload.length){
        res.writeHead(416);res.end();return;
      }
      const slice=payload.subarray(start);
      res.writeHead(206,{
        'Content-Range':`bytes ${start}-${payload.length-1}/${payload.length}`,
        'Content-Length':String(slice.length)
      });
      res.end(slice);
      return;
    }
    res.writeHead(200,{'Content-Length':String(payload.length)});
    res.end(payload);
  });

  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const {port}=server.address();
  const base=`http://127.0.0.1:${port}`;

  try{
    // 1. Resume from existing .part through 302 redirect + SHA-256 verification
    const partPath=path.join(dir,stemsApi.STEM_MODEL_NAME+'.part');
    fs.writeFileSync(partPath,payload.subarray(0,8192));
    const events=[];
    const res=await stemsApi.downloadModel(require,{
      url:base+'/redirect',
      destDir:dir,
      expectedSize:payload.length,
      expectedSha256:expectedSha,
      onProgress:p=>events.push(p.percent)
    });
    assert.equal(res.size,payload.length);
    assert(events.length>0 && events[events.length-1]===100);
    assert.equal(stemsApi.inspectModel(require,dir,payload.length).ready,true);
    assert.deepEqual(fs.readFileSync(res.path),payload);

    // 2. Reject SHA-256 mismatch and clean .part
    fs.unlinkSync(res.path);
    await assert.rejects(
      ()=>stemsApi.downloadModel(require,{
        url:base+'/bad',
        destDir:dir,
        expectedSize:payload.length,
        expectedSha256:expectedSha
      }),
      /校验失败/
    );
    assert.equal(fs.existsSync(partPath),false);

    // 3. Cancel preserves partial download
    const job=stemsApi.downloadModel(require,{
      url:base+'/slow',
      destDir:dir,
      expectedSize:payload.length,
      expectedSha256:expectedSha,
      onProgress:()=>{job.cancel()}
    });
    await assert.rejects(()=>job,/已取消下载/);

    // 4. Local import verification
    const src=path.join(dir,'source.onnx');
    fs.writeFileSync(src,payload);
    const imported=await stemsApi.importModelFile(require,src,path.join(dir,'imported'),payload.length,expectedSha);
    assert.equal(stemsApi.inspectModel(require,path.join(dir,'imported'),payload.length).ready,true);
    assert.deepEqual(fs.readFileSync(imported.path),payload);
  }finally{
    server.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test('compareSemver and checkLatestRelease detect updates, current version and rate limit errors',async()=>{
  assert.equal(settingsApi.compareSemver('v0.3.2','0.3.1'),1);
  assert.equal(settingsApi.compareSemver('0.3.1','v0.3.1'),0);
  assert.equal(settingsApi.compareSemver('0.3.0','0.3.1'),-1);
  assert.equal(settingsApi.compareSemver('1.0.0','0.9.9'),1);

  const server=http.createServer((req,res)=>{
    if(req.url==='/redirect'){
      res.writeHead(302,{Location:'/latest'});res.end();return;
    }
    if(req.url==='/latest'){
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify({
        tag_name:'v0.4.0',
        name:'E Studio v0.4.0',
        html_url:'https://github.com/MaShaoGER/E-Studio/releases/tag/v0.4.0'
      }));
      return;
    }
    if(req.url==='/limit'){
      res.writeHead(403,{'Content-Type':'application/json'});
      res.end(JSON.stringify({message:'rate limit exceeded'}));
      return;
    }
    res.writeHead(404);res.end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  try{
    const newer=await settingsApi.checkLatestRelease(require,{currentVersion:'0.3.1',apiUrl:base+'/redirect'});
    assert.equal(newer.hasUpdate,true);
    assert.equal(newer.latestVersion,'0.4.0');
    assert.equal(newer.releaseUrl,'https://github.com/MaShaoGER/E-Studio/releases/tag/v0.4.0');

    const same=await settingsApi.checkLatestRelease(require,{currentVersion:'0.4.0',apiUrl:base+'/latest'});
    assert.equal(same.hasUpdate,false);

    await assert.rejects(()=>settingsApi.checkLatestRelease(require,{currentVersion:'0.3.1',apiUrl:base+'/limit'}),/受限/);
  }finally{
    server.close();
  }
});
