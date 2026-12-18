function safeNodeRequire(req,name){
  if(!req)return null;
  try{return req(name)}catch(_){return null}
}

function defaultStudioDirs(req){
  const path=safeNodeRequire(req,'path');
  const fs=safeNodeRequire(req,'fs');
  const os=safeNodeRequire(req,'os');
  const proc=safeNodeRequire(req,'process')||(typeof process!=='undefined'?process:null);
  if(!path||!os){
    return {
      configDir:'e-studio-config',
      modelDir:'e-studio-models',
      audioCacheDir:'e-studio-cache'
    };
  }
  const home=os.homedir();
  const platform=proc?.platform||os.platform();
  const env=proc?.env||{};
  if(platform==='win32'){
    const roaming=env.APPDATA||path.join(home,'AppData','Roaming');
    const local=env.LOCALAPPDATA||roaming;
    return {
      configDir:path.join(roaming,'E-Studio'),
      modelDir:path.join(local,'E-Studio','models'),
      audioCacheDir:path.join(local,'E-Studio','audio-cache')
    };
  }
  if(platform==='darwin'){
    const configDir=path.join(home,'Library','Application Support','E-Studio');
    const legacyModelDir=path.join(home,'.cache','e-studio','models');
    const defaultModelDir=path.join(configDir,'models');
    const hasLegacy=!!(fs&&fs.existsSync?.(path.join(legacyModelDir,'htdemucs_fp16weights.onnx')));
    return {
      configDir,
      modelDir:hasLegacy?legacyModelDir:defaultModelDir,
      audioCacheDir:path.join(home,'Library','Caches','E-Studio','audio')
    };
  }
  const configHome=env.XDG_CONFIG_HOME||path.join(home,'.config');
  const cacheHome=env.XDG_CACHE_HOME||path.join(home,'.cache');
  return {
    configDir:path.join(configHome,'e-studio'),
    modelDir:path.join(cacheHome,'e-studio','models'),
    audioCacheDir:path.join(cacheHome,'e-studio','audio')
  };
}

function createSettingsStore(req,customConfigDir){
  const fs=safeNodeRequire(req,'fs');
  const path=safeNodeRequire(req,'path');
  const crypto=safeNodeRequire(req,'crypto');
  const dirs=defaultStudioDirs(req);
  const configDir=customConfigDir||dirs.configDir;
  const filePath=path?path.join(configDir,'settings.json'):configDir+'/settings.json';

  const defaults=()=>({
    modelDir:dirs.modelDir,
    modelSource:'mirror',
    customModelUrl:'',
    audioCacheDir:dirs.audioCacheDir,
    autoCacheAudio:true,
    markerComment:'节奏命中'
  });

  function sanitize(raw){
    const base=defaults();
    if(!raw||typeof raw!=='object')return base;
    if(typeof raw.modelDir==='string'&&raw.modelDir.trim())base.modelDir=raw.modelDir.trim();
    if(['mirror','hf','custom'].includes(raw.modelSource))base.modelSource=raw.modelSource;
    if(typeof raw.customModelUrl==='string')base.customModelUrl=raw.customModelUrl.trim();
    if(typeof raw.audioCacheDir==='string'&&raw.audioCacheDir.trim())base.audioCacheDir=raw.audioCacheDir.trim();
    if(typeof raw.autoCacheAudio==='boolean')base.autoCacheAudio=raw.autoCacheAudio;
    if(typeof raw.markerComment==='string')base.markerComment=raw.markerComment;
    return base;
  }

  function load(){
    if(!fs)return defaults();
    try{
      if(!fs.existsSync?.(filePath))return defaults();
      return sanitize(JSON.parse(fs.readFileSync(filePath,'utf8')));
    }catch(_){
      return defaults();
    }
  }

  function save(next){
    const clean=sanitize(next);
    if(!fs)return clean;
    try{fs.mkdirSync?.(configDir,{recursive:true})}catch(_){}
    const json=JSON.stringify(clean,null,2);
    const suffix=crypto?.randomBytes?crypto.randomBytes(4).toString('hex'):String(Date.now());
    const tmp=filePath+'.'+suffix+'.tmp';
    try{
      fs.writeFileSync(tmp,json,'utf8');
      if(fs.renameSync)fs.renameSync(tmp,filePath);
      else fs.writeFileSync(filePath,json,'utf8');
    }finally{
      try{if(fs.existsSync?.(tmp))fs.unlinkSync?.(tmp)}catch(_){}
    }
    return clean;
  }

  return {
    configDir,
    filePath,
    defaults,
    load,
    save,
    update(patch){
      return save({...load(),...patch});
    }
  };
}

function resolveExtensionDir(req,cep){
  const path=safeNodeRequire(req,'path');
  const url=safeNodeRequire(req,'url');
  if(path&&url&&typeof window!=='undefined'&&window.location?.href?.startsWith('file:')){
    try{return path.dirname(url.fileURLToPath(window.location.href))}catch(_){}
  }
  try{
    const ext=cep?.getSystemPath?.('extension');
    if(ext)return ext;
  }catch(_){}
  return '.';
}

function compareSemver(a,b){
  const parse=v=>String(v||'').trim().replace(/^v/i,'').split(/[-+]/)[0].split('.').slice(0,3).map(n=>{
    const x=parseInt(n,10);
    return Number.isFinite(x)?x:0;
  });
  const pa=parse(a),pb=parse(b);
  for(let i=0;i<3;i++){
    const da=pa[i]||0,db=pb[i]||0;
    if(da>db)return 1;
    if(da<db)return -1;
  }
  return 0;
}

const DEFAULT_RELEASES_URL='https://github.com/MaShaoGER/E-Studio/releases';
const DEFAULT_RELEASE_API='https://api.github.com/repos/MaShaoGER/E-Studio/releases/latest';

function checkLatestRelease(req,{currentVersion='0.0.0',apiUrl=DEFAULT_RELEASE_API,timeoutMs=12000}={}){
  if(!req)return Promise.reject(Error('当前环境不支持网络检查更新'));
  const http=safeNodeRequire(req,'http'),https=safeNodeRequire(req,'https'),urlMod=safeNodeRequire(req,'url');
  if(!http||!https||!urlMod?.URL)return Promise.reject(Error('缺少网络模块，无法检查更新'));

  const fetchJson=(targetUrl,hops)=>new Promise((resolve,reject)=>{
    let parsed;
    try{parsed=new urlMod.URL(targetUrl)}catch(_){return reject(Error('更新检查地址无效'))}
    const client=parsed.protocol==='http:'?http:https;
    const request=client.get(targetUrl,{
      headers:{
        'User-Agent':'E-Studio/'+(currentVersion||'0.3.1'),
        'Accept':'application/vnd.github+json'
      }
    },res=>{
      const code=res.statusCode||0;
      if([301,302,303,307,308].includes(code)&&res.headers.location){
        res.resume();
        if(hops>=5)return reject(Error('检查更新重定向次数过多'));
        return resolve(fetchJson(new urlMod.URL(res.headers.location,targetUrl).href,hops+1));
      }
      const chunks=[];
      res.on('data',chunk=>chunks.push(chunk));
      res.on('error',reject);
      res.on('end',()=>{
        if(code===403)return reject(Error('GitHub API 请求受限，请稍后重试或直接查看 Releases 页面'));
        if(code===404)return reject(Error('暂未找到已发布的版本信息'));
        if(code!==200)return reject(Error('检查更新失败 (HTTP '+code+')'));
        try{
          const text=Buffer.concat(chunks).toString('utf8');
          resolve(JSON.parse(text));
        }catch(_){
          reject(Error('更新信息解析失败'));
        }
      });
    });
    request.setTimeout?.(timeoutMs,()=>request.destroy(Error('检查更新超时，请检查网络连接')));
    request.on('error',reject);
  });

  return fetchJson(apiUrl,0).then(data=>{
    const rawTag=String(data?.tag_name||data?.name||'').trim();
    if(!rawTag)throw Error('返回的版本信息缺少版本号');
    const latestVersion=rawTag.replace(/^v/i,'');
    const current=String(currentVersion||'0.0.0').trim().replace(/^v/i,'');
    return {
      hasUpdate:compareSemver(latestVersion,current)>0,
      currentVersion:current,
      latestVersion,
      releaseUrl:String(data?.html_url||DEFAULT_RELEASES_URL),
      title:String(data?.name||rawTag)
    };
  });
}
