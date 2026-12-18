const STEM_MODEL_NAME='htdemucs_fp16weights.onnx';
const STEM_MODEL_SIZE=165612636;
const STEM_MODEL_SHA256='d05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a';
const STEM_SOURCES={
  mirror:'https://hf-mirror.com/StemSplitio/htdemucs-onnx/resolve/main/htdemucs_fp16weights.onnx',
  hf:'https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/main/htdemucs_fp16weights.onnx'
};
const STEM_ORDER=['drums','bass','other','vocals'];

function resolveModelUrl(settings){
  if(settings?.modelSource==='custom')return (settings.customModelUrl||'').trim();
  return STEM_SOURCES[settings?.modelSource]||STEM_SOURCES.mirror;
}

function statSize(fs,p){
  try{
    if(fs.statSync)return fs.statSync(p).size;
    if(fs.existsSync?.(p))return fs.readFileSync(p).length;
  }catch(_){}
  return 0;
}

function inspectModel(req,modelDir,expectedSize=STEM_MODEL_SIZE){
  if(!req||!modelDir)return {ready:false,path:'',size:0,partPath:'',partSize:0};
  const fs=req('fs'),path=req('path');
  const dest=path.join(modelDir,STEM_MODEL_NAME);
  const part=dest+'.part';
  const size=fs.existsSync?.(dest)?statSize(fs,dest):0;
  const partSize=fs.existsSync?.(part)?statSize(fs,part):0;
  return {ready:size===expectedSize,path:dest,size,partPath:part,partSize};
}

function verifyFileSha256(req,filePath){
  const fs=req('fs'),crypto=req('crypto');
  if(!fs.createReadStream){
    return Promise.resolve(crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex'));
  }
  return new Promise((resolve,reject)=>{
    const hash=crypto.createHash('sha256');
    const stream=fs.createReadStream(filePath);
    stream.on('data',chunk=>hash.update(chunk));
    stream.on('error',reject);
    stream.on('end',()=>resolve(hash.digest('hex')));
  });
}

function downloadModel(req,{url,destDir,onProgress,expectedSize=STEM_MODEL_SIZE,expectedSha256=STEM_MODEL_SHA256}){
  if(!req)return Promise.reject(Error('当前环境不支持本地下载'));
  if(!/^https?:\/\//i.test(url||''))return Promise.reject(Error('请输入有效的 http(s) 模型下载地址'));
  const fs=req('fs'),path=req('path'),http=req('http'),https=req('https');
  const {URL}=req('url');
  fs.mkdirSync?.(destDir,{recursive:true});
  const destPath=path.join(destDir,STEM_MODEL_NAME);
  const partPath=destPath+'.part';

  let cancelled=false,activeReq=null,activeWrite=null;
  const cancel=()=>{
    cancelled=true;
    try{activeReq?.destroy()}catch(_){}
    try{activeWrite?.destroy()}catch(_){}
  };

  const promise=(async()=>{
    let currentUrl=url;
    let resumeOffset=fs.existsSync?.(partPath)?statSize(fs,partPath):0;
    if(resumeOffset>=expectedSize){
      try{fs.unlinkSync?.(partPath)}catch(_){}
      resumeOffset=0;
    }

    const runFetch=(targetUrl,hops,allowRange)=>new Promise((resolve,reject)=>{
      if(cancelled)return reject(Error('已取消下载'));
      let parsed;
      try{parsed=new URL(targetUrl)}catch(_){return reject(Error('下载地址格式无效'))}
      const client=parsed.protocol==='http:'?http:https;
      const headers={'User-Agent':'E-Studio/0.3.0'};
      if(allowRange&&resumeOffset>0)headers.Range='bytes='+resumeOffset+'-';
      const request=client.get(targetUrl,{headers},res=>{
        const code=res.statusCode||0;
        if([301,302,303,307,308].includes(code)&&res.headers.location){
          res.resume();
          if(hops>=8)return reject(Error('重定向次数过多'));
          const nextUrl=new URL(res.headers.location,targetUrl).href;
          resolve(runFetch(nextUrl,hops+1,allowRange));
          return;
        }
        if(code===416&&allowRange&&resumeOffset>0){
          res.resume();
          try{fs.unlinkSync?.(partPath)}catch(_){}
          resumeOffset=0;
          resolve(runFetch(targetUrl,hops,false));
          return;
        }
        if(code!==200&&code!==206){
          res.resume();
          return reject(Error('下载失败 (HTTP '+code+')'));
        }
        const isPartial=code===206&&allowRange&&resumeOffset>0;
        let received=isPartial?resumeOffset:0;
        const contentLen=Number(res.headers['content-length']||0);
        const total=isPartial?(received+contentLen):(contentLen||expectedSize);
        const out=activeWrite=fs.createWriteStream(partPath,{flags:isPartial?'a':'w'});
        let settled=false;
        const fail=err=>{
          if(settled)return;
          settled=true;
          try{out.destroy()}catch(_){}
          reject(err);
        };
        out.on('error',fail);
        res.on('error',fail);
        res.on('aborted',()=>fail(Error(cancelled?'已取消下载':'连接意外中断')));
        res.on('data',chunk=>{
          received+=chunk.length;
          if(onProgress)onProgress({received,total:Math.max(total,received),percent:Math.min(100,Math.round(received/(total||expectedSize)*100))});
        });
        out.on('finish',()=>{
          if(settled)return;
          settled=true;
          if(cancelled)return reject(Error('已取消下载'));
          resolve();
        });
        res.pipe(out);
      });
      activeReq=request;
      request.setTimeout?.(30000,()=>request.destroy(Error('网络请求超时')));
      request.on('error',err=>{
        if(cancelled)reject(Error('已取消下载'));
        else reject(err);
      });
    });

    await runFetch(currentUrl,0,true);
    const size=statSize(fs,partPath);
    if(size!==expectedSize){
      try{fs.unlinkSync?.(partPath)}catch(_){}
      throw Error('模型文件大小不匹配（收到 '+size+' 字节，预期 '+expectedSize+' 字节）');
    }
    const sha=await verifyFileSha256(req,partPath);
    if(sha!==expectedSha256){
      try{fs.unlinkSync?.(partPath)}catch(_){}
      throw Error('模型 SHA-256 校验失败，请更换下载源重试');
    }
    fs.renameSync(partPath,destPath);
    return {path:destPath,size};
  })();

  promise.cancel=cancel;
  return promise;
}

async function importModelFile(req,srcPath,destDir,expectedSize=STEM_MODEL_SIZE,expectedSha256=STEM_MODEL_SHA256){
  if(!req)throw Error('当前环境不支持导入本地文件');
  const fs=req('fs'),path=req('path');
  if(!srcPath||!fs.existsSync?.(srcPath))throw Error('未找到所选模型文件');
  const size=statSize(fs,srcPath);
  if(size!==expectedSize)throw Error('文件大小不匹配，请选择有效的 htdemucs_fp16weights.onnx（158 MB）');
  const sha=await verifyFileSha256(req,srcPath);
  if(sha!==expectedSha256)throw Error('文件 SHA-256 校验不通过，请确认模型完整');
  fs.mkdirSync?.(destDir,{recursive:true});
  const destPath=path.join(destDir,STEM_MODEL_NAME);
  if(path.resolve(srcPath)===path.resolve(destPath))return {path:destPath,size};
  const partPath=destPath+'.part';
  if(fs.copyFileSync)fs.copyFileSync(srcPath,partPath);
  else fs.writeFileSync(partPath,fs.readFileSync(srcPath));
  fs.renameSync(partPath,destPath);
  return {path:destPath,size};
}

function hasWasmSimd(){
  try{
    return typeof WebAssembly==='object'&&WebAssembly.validate(
      new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11])
    );
  }catch(_){return false}
}

async function resampleAudioBuffer(audioBuffer,targetRate,targetLength){
  const len=targetLength||Math.max(1,Math.round(audioBuffer.length*targetRate/audioBuffer.sampleRate));
  if(audioBuffer.sampleRate===targetRate&&audioBuffer.length===len){
    const ch0=new Float32Array(audioBuffer.getChannelData(0));
    const ch1=audioBuffer.numberOfChannels>1?new Float32Array(audioBuffer.getChannelData(1)):new Float32Array(ch0);
    return [ch0,ch1];
  }
  const ctx=new OfflineAudioContext(2,len,targetRate);
  const src=ctx.createBufferSource();
  src.buffer=audioBuffer;
  src.connect(ctx.destination);
  src.start(0);
  const rendered=await ctx.startRendering();
  return [new Float32Array(rendered.getChannelData(0)),new Float32Array(rendered.getChannelData(1))];
}

function toArrayBuffer(view){
  return view.buffer.slice(view.byteOffset,view.byteOffset+view.byteLength);
}

const STEM_WORKER_SOURCE=`
self.onmessage=async function(e){
  const msg=e.data;
  let wasmUrl='';
  try{
    const ort=self.ort;
    if(!ort)throw new Error('onnxruntime-web 未正确加载');
    wasmUrl=URL.createObjectURL(new Blob([msg.wasmBuf],{type:'application/wasm'}));
    ort.env.wasm.numThreads=1;
    ort.env.wasm.proxy=false;
    ort.env.wasm.simd=!!msg.simd;
    ort.env.wasm.wasmPaths={
      'ort-wasm-simd.wasm':wasmUrl,
      'ort-wasm.wasm':wasmUrl
    };
    self.postMessage({type:'status',text:'正在初始化 AI 分轨模型…'});
    const session=await ort.InferenceSession.create(new Uint8Array(msg.modelBuf),{
      executionProviders:['wasm'],
      graphOptimizationLevel:'disabled',
      enableCpuMemArena:false,
      enableMemPattern:false
    });
    const MODEL_RATE=44100;
    const SEGMENT=Math.floor(7.8*MODEL_RATE);
    const OVERLAP=Math.floor(SEGMENT/4);
    const STRIDE=SEGMENT-OVERLAP;
    const left=new Float32Array(msg.left);
    const right=new Float32Array(msg.right);
    const total=left.length;
    const nChunks=Math.max(1,Math.ceil(total/STRIDE));
    const win=new Float32Array(SEGMENT);
    win.fill(1);
    for(let i=0;i<OVERLAP;i++){
      const fade=OVERLAP>1?i/(OVERLAP-1):1;
      win[i]=fade;
      win[SEGMENT-1-i]=fade;
    }
    const out=[0,1,2,3].map(()=>[new Float32Array(total),new Float32Array(total)]);
    const weight=new Float32Array(total);
    const chunk=new Float32Array(2*SEGMENT);
    for(let c=0;c<nChunks;c++){
      self.postMessage({type:'status',text:'正在本地 AI 分轨 ('+(c+1)+'/'+nChunks+')…'});
      const start=c*STRIDE;
      const end=Math.min(start+SEGMENT,total);
      const clen=end-start;
      chunk.fill(0);
      chunk.set(left.subarray(start,end),0);
      chunk.set(right.subarray(start,end),SEGMENT);
      const tensor=new ort.Tensor('float32',chunk,[1,2,SEGMENT]);
      const res=await session.run({mix:tensor});
      const stemsData=res.stems.data;
      for(let s=0;s<4;s++){
        const baseL=s*2*SEGMENT;
        const baseR=(s*2+1)*SEGMENT;
        const outL=out[s][0],outR=out[s][1];
        for(let i=0;i<clen;i++){
          const w=win[i];
          outL[start+i]+=stemsData[baseL+i]*w;
          outR[start+i]+=stemsData[baseR+i]*w;
        }
      }
      for(let i=0;i<clen;i++)weight[start+i]+=win[i];
      if(typeof tensor.dispose==='function')tensor.dispose();
      if(typeof res.stems.dispose==='function')res.stems.dispose();
    }
    for(let i=0;i<total;i++){
      const inv=1/Math.max(weight[i],1e-8);
      for(let s=0;s<4;s++){out[s][0][i]*=inv;out[s][1][i]*=inv;}
    }
    if(typeof session.release==='function')await session.release();
    const transfer=[];
    const tracks=out.map(([l,r])=>{transfer.push(l.buffer,r.buffer);return [l.buffer,r.buffer];});
    self.postMessage({type:'done',tracks},transfer);
  }catch(err){
    self.postMessage({type:'error',message:err&&err.message?err.message:String(err)});
  }finally{
    if(wasmUrl)URL.revokeObjectURL(wasmUrl);
  }
};
`;

function createAESeparator(req,getOptions){
  let cancelCurrent=null;
  async function separate(audioBuffer,onStatus){
    if(!req)throw Error('请在 AE 中打开面板以启用本地分轨');
    const fs=req('fs'),path=req('path');
    const opts=typeof getOptions==='function'?getOptions():(getOptions||{});
    const info=inspectModel(req,opts.modelDir);
    if(!info.ready){
      const err=Error('尚未安装 AI 分轨模型，请在「⚙ 设置」中下载或导入 '+STEM_MODEL_NAME);
      err.needModel=true;
      throw err;
    }
    const extDir=opts.extDir||'.';
    const simd=hasWasmSimd();
    const ortJsPath=path.join(extDir,'vendor','ort.wasm.min.js');
    const wasmName=simd?'ort-wasm-simd.wasm':'ort-wasm.wasm';
    const wasmPath=path.join(extDir,'vendor',wasmName);
    if(!fs.existsSync?.(ortJsPath)||!fs.existsSync?.(wasmPath)){
      throw Error('缺少本地 WASM 推理引擎文件（'+wasmName+'），请重新安装扩展');
    }

    let cancelled=false,worker=null,workerUrl='';
    const cleanup=()=>{
      if(worker){try{worker.terminate()}catch(_){}worker=null;}
      if(workerUrl){try{URL.revokeObjectURL(workerUrl)}catch(_){}workerUrl='';}
    };
    const cancel=()=>{
      cancelled=true;
      cleanup();
    };
    cancelCurrent=cancel;

    try{
      if(onStatus)onStatus('正在重采样工作区音频…');
      const [left44,right44]=await resampleAudioBuffer(audioBuffer,44100);
      if(cancelled)throw Error('已取消');

      const ortJs=fs.readFileSync(ortJsPath,'utf8');
      const wasmBuf=toArrayBuffer(fs.readFileSync(wasmPath));
      const modelBuf=toArrayBuffer(fs.readFileSync(info.path));
      if(cancelled)throw Error('已取消');

      workerUrl=URL.createObjectURL(new Blob(
        ['var module=undefined,exports=undefined;\n',ortJs,'\n',STEM_WORKER_SOURCE],
        {type:'text/javascript'}
      ));
      const started=Date.now();
      const rawTracks=await new Promise((resolve,reject)=>{
        worker=new Worker(workerUrl);
        const origCancel=cancelCurrent;
        cancelCurrent=()=>{
          cancelled=true;
          cleanup();
          reject(Error('已取消'));
        };
        if(cancelled)return origCancel();
        worker.onerror=e=>reject(Error(e.message||'AI 分轨线程异常'));
        worker.onmessage=e=>{
          const data=e.data;
          if(data.type==='status'&&onStatus)onStatus(data.text);
          else if(data.type==='error')reject(Error(data.message||'AI 分轨失败'));
          else if(data.type==='done')resolve(data.tracks);
        };
        worker.postMessage(
          {wasmBuf,modelBuf,left:left44.buffer,right:right44.buffer,simd},
          [wasmBuf,modelBuf,left44.buffer,right44.buffer]
        );
      });
      cleanup();
      if(cancelled)throw Error('已取消');

      if(onStatus)onStatus('正在对齐采样率…');
      const out={};
      for(let i=0;i<STEM_ORDER.length;i++){
        const name=STEM_ORDER[i];
        const l=new Float32Array(rawTracks[i][0]);
        const r=new Float32Array(rawTracks[i][1]);
        const buf44=new AudioBuffer({length:l.length,sampleRate:44100,numberOfChannels:2});
        buf44.copyToChannel(l,0);
        buf44.copyToChannel(r,1);
        if(audioBuffer.sampleRate===44100&&buf44.length===audioBuffer.length){
          out[name]=buf44;
        }else{
          const [rl,rr]=await resampleAudioBuffer(buf44,audioBuffer.sampleRate,audioBuffer.length);
          const aligned=new AudioBuffer({length:audioBuffer.length,sampleRate:audioBuffer.sampleRate,numberOfChannels:2});
          aligned.copyToChannel(rl,0);
          aligned.copyToChannel(rr,1);
          out[name]=aligned;
        }
      }
      return {audioBuffers:out,elapsed_s:((Date.now()-started)/1000).toFixed(1)};
    }finally{
      cleanup();
      cancelCurrent=null;
    }
  }
  separate.cancel=()=>cancelCurrent?.();
  return separate;
}

function initAESeparator(getOptions){
  const req=window.cep_node?.require||window.require;
  if(!req)throw Error('请重启 AE 以加载分轨组件');
  return createAESeparator(req,getOptions);
}
