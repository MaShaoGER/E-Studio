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
