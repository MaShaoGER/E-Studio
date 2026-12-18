function createAESeparator(nodeRequire,root){
  const {spawn}=nodeRequire('child_process');
  const {Buffer}=nodeRequire('buffer');
  const path=nodeRequire('path'),fs=nodeRequire('fs');
  const python=path.join(root,'.cache','ai',nodeRequire('process').platform==='win32'?'Scripts/python.exe':'bin/python');
  const script=path.join(root,'ae','separate.py');
  let cancelJob=null;
  async function separate(blob){
    if(!fs.existsSync(python)||!fs.existsSync(script))
      throw Error('未找到本地分轨环境，请检查 '+root);
    let cancelled=false,child=null;
    const cancel=()=>{cancelled=true;child?.kill()};
    cancelJob=cancel;
    const input=Buffer.from(new Uint8Array(await blob.arrayBuffer()));
    if(cancelled)throw Error('已取消');
    const start=Date.now();
    return new Promise((resolve,reject)=>{
      const proc=child=spawn(python,['-I','-X','utf8',script],{cwd:root,windowsHide:true});
      const chunks=[];
      let error='';
      window.addEventListener('pagehide',cancel);
      proc.on('error',reject);
      proc.stdin.on('error',e=>{error+=e.message});
      proc.stderr.on('data',b=>{error+=b.toString()});
      proc.stdout.on('data',b=>chunks.push(b));
      proc.on('close',code=>{
        window.removeEventListener('pagehide',cancel);
        child=null;
        try{
          if(cancelled||code===null)throw Error('已取消');
          if(code!==0)throw Error(error.trim().split('\n').pop()||'进程退出 '+code);
          const data=Buffer.concat(chunks);
          let offset=0;
          const buffers=['drums','bass','other','vocals'].map(name=>{
            const size=data.readUInt32LE(offset);
            offset+=4;
            if(size<44||offset+size>data.length)throw Error('分轨数据不完整');
            const wav=new Uint8Array(size);
            wav.set(data.subarray(offset,offset+size));
            offset+=size;
            return [name,wav.buffer];
          });
          resolve({buffers,elapsed_s:((Date.now()-start)/1000).toFixed(1)});
        }catch(e){reject(e)}
      });
      proc.stdin.end(input);
    });
  }
  separate.cancel=()=>cancelJob?.();
  return separate;
}
function initAESeparator(){
  const req=window.cep_node?.require||window.require;
  if(!req)throw Error('请重启 AE 以加载分轨组件');
  return createAESeparator(req,"@PROJECT_ROOT@");
}
