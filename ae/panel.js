(() => {
  const cep = window.__adobe_cep__, fs = window.cep?.fs;
  const APP_VERSION = '@APP_VERSION@';
  // CEP may forward editing shortcuts to AE before Chromium gets keydown.
  try{
    const mod=/Mac/.test(navigator.platform)?'metaKey':'ctrlKey';
    cep?.registerKeyEventsInterest?.(JSON.stringify([
      {keyCode:90,[mod]:true},{keyCode:90,[mod]:true,shiftKey:true},
      {keyCode:89,[mod]:true},{keyCode:65,[mod]:true},{keyCode:46},{keyCode:27}
    ]));
  }catch(_){}
  let token = '', busy = false, preview = '';
  const report = (text, error=false) => {
    $('report').textContent = text;
    $('report').classList.toggle('error', error);
  };
  const times = () => points.map(p => (first + Math.round(p.t * rate)) / rate);
  function controls() {
    $('reuse').disabled=$('removeAudio').disabled=busy;
    const ready = !busy && !stemSwitching && token && pixels && points.length && !$('main').inert;
    $('capture').disabled = busy || stemSwitching || !cep || !fs;
    $('inspect').disabled = !ready;
    $('commit').disabled = !ready || !preview || preview !== JSON.stringify(times());
  }
  new MutationObserver(() => {
    if (preview && preview !== JSON.stringify(times())) {
      preview = '';
      report('卡点有变化，请重新预检。');
    }
    controls();
  }).observe($('count'), {childList:true});

  const req=window.cep_node?.require||window.require;
  const settingsStore=createSettingsStore(req);
  let settings=settingsStore.load();
  const extDir=resolveExtensionDir(req,cep);

  function host(method, seconds=[], comment=settings.markerComment) {
    return new Promise((resolve,reject) => {
      const args = [method,token,seconds,sourceStart,sourceLength,comment].map(v=>JSON.stringify(v)).join(',');
      cep.evalScript('$.global.eStudioAE('+args+')', raw => {
        try {
          const [state,...values] = raw.split('|').map(decodeURIComponent);
          if (state !== 'ok') throw Error(state === 'error' ? values[0] : 'AE 脚本未加载，请重启 AE 后再试。');
          resolve(values);
        } catch (e) { reject(e); }
      });
    });
  }
  async function run(action) {
    if (busy) return;
    busy = true;
    controls();
    stop();
    try { await action(); }
    catch (e) { preview=''; report(e.message,true); }
    finally { busy=false; controls(); }
  }

  let sourceStart=0,sourceLength=0,cache,items=[];
  function updateCacheStats(){
    if(!cache){$('cacheStats').textContent='缓存未启用';return}
    try{
      const st=cache.stats();
      $('cacheStats').textContent=st.count+' 条缓存 · '+(st.bytes/1048576).toFixed(1)+' MB';
    }catch(_){$('cacheStats').textContent=''}
  }
  function recordings(selected){
    if(!cache){items=[];$('cacheBar').hidden=true;updateCacheStats();return}
    items=cache.list();
    $('recordings').replaceChildren();
    for(const item of items){
      const [comp,,start,len,,file]=item.info;
      const name=file.split(/[\\/]/).pop();
      const option=new Option(name+' · '+comp+' · '+(+start).toFixed(2)+'s / '+(+len).toFixed(2)+'s · '+new Date(item.date).toLocaleString()+' · '+(item.size/1048576).toFixed(1)+' MB',item.key);
      option.title=file;
      $('recordings').add(option);
    }
    if(items.some(i=>i.key===selected))$('recordings').value=selected;
    $('cacheBar').hidden=!items.length;
    $('reuse').textContent=$('recordings').selectedIndex>0?'加载音频':'加载上次音频';
    updateCacheStats();
  }
  function bindCacheDir(dir){
    if(!req)return;
    try{
      cache=audioCache(req,dir);
      recordings();
    }catch(e){
      cache=null;
      recordings();
      report('音频缓存不可用：'+e.message,true);
    }
  }
  $('recordings').onchange=()=>recordings($('recordings').value);
  const selectedItem=()=>items.find(i=>i.key===$('recordings').value);
  const replaceOK=()=>!points.length||confirm('载入音频会替换当前搜索结果，继续吗？');
  async function openAudio(info,wav,id,item){
    const [comp,,start,length,fps,project]=info;
    token=preview='';
    historyEdits=[];
    let warning='';
    // Use the audio digest for drafts. A new capture ID alone cannot survive a restart.
    if(cache&&project&&!item&&settings.autoCacheAudio){
      try{
        const digest=req('crypto').createHash('sha256').update(req('buffer').Buffer.from(wav)).digest('hex');
        id=cache.key(info)+'-'+digest;
      }catch(e){warning=e.message}
    }
    await load(new window.File([wav],'EStudio-'+id+'.wav'));
    if(!song)throw Error('工作区音频解码失败。');
    if(Math.abs(song.duration-Number(length))>Math.max(1/Number(fps),.005))throw Error('音频时长与工作区不一致。');
    let audible=false;
    for(let c=0;c<song.numberOfChannels;c++)if(song.getChannelData(c).some(x=>Math.abs(x)>1e-6))audible=true;
    if(!audible)throw Error('工作区为静音，请检查音频开关、独奏和工作区范围。');
    if(!item&&project&&cache&&settings.autoCacheAudio){
      try{recordings(cache.save(info,wav).key)}catch(e){warning=e.message}
    }
    sourceStart=Number(start);sourceLength=Number(length);
    sourceFPS=Number(fps);sourceOffset=sourceStart;
    $('binding').textContent='来源 · '+comp+'  /  '+sourceStart.toFixed(3)+' s  ·  '+sourceFPS.toFixed(3)+' fps';
    $('capture').textContent='重新导出混音';
    $('welcome').hidden=true;
    token=id;
    startClip(0,song.length);
    report(item?'已载入缓存。若声音有变化，可重新导出混音。':
      !project?'已读取。保存工程后重新导出即可留存音频。':
      !settings.autoCacheAudio?'已读取（设置已关闭自动混音留存）。':
      warning||!cache?'已读取，缓存不可用。'+warning:'已读取并保存混音。导出时任选一个图层。');
  }
  async function capture(){
    if(!replaceOK())return;
    report('AE 正在渲染工作区混音…');
    const [id,path,...info]=await host('capture');
    let bytes;
    try{bytes=readStudioAudio(path,fs,req)}finally{fs.deleteFile(path)}
    await openAudio(info,studioWave(bytes),id);
  }
  $('reuse').onclick=()=>run(async()=>{
    const item=selectedItem();
    if(!item||!replaceOK())return;
    const bytes=cache.read(item);
    await openAudio(item.info,bytes,item.key+'-'+item.digest,item);
    const info=await host('info').catch(()=>[]);
    if(info[5]!==item.info[5]||info[7]!==item.info[7])report('当前合成或混音可能已变化，仍按缓存原时间导出。');
  });
  $('removeAudio').onclick=()=>run(async()=>{
    const item=selectedItem();
    if(item&&confirm('删除这份本地混音缓存？当前已加载的音频不受影响。')){
      cache.remove(item);recordings();report('已删除所选缓存。');
    }
  });
  if(req){
    bindCacheDir(settings.audioCacheDir);
    if(items.length&&cep)host('info').then(info=>{
      if(!busy&&!token&&info[5])recordings(cache.key(info));
    }).catch(()=>{});
  }
  async function markers(write) {
    const list = times(), key = JSON.stringify(list);
    if (!list.length || (write && preview!==key)) throw Error('请先预检当前卡点。');
    preview='';
    const [add,dup,conf,out,comp,layer,index,fps] = await host(write?'write':'preview',list,settings.markerComment);
    if (!write && +add && key===JSON.stringify(times())) preview=key;
    const range=(sourceStart+list[0]).toFixed(3)+'–'+(sourceStart+list[list.length-1]).toFixed(3)+' s';
    report(comp+' / #'+index+' '+layer+' · '+(+fps).toFixed(2)+' fps · '+range+' · '+(write?'已写入 ':'可新增 ')+add+'  ·  重复 '+dup+'  ·  冲突 '+conf+'  ·  越界 '+out+(write?'  ·  可在 AE 中撤销':''));
  }

  // Settings UI & in-panel model downloader
  let downloadJob=null;
  function refreshModelStatus(hintText=''){
    const info=inspectModel(req,settings.modelDir);
    if(downloadJob){
      $('modelState').textContent='下载中…';
    }else if(info.ready){
      $('modelState').textContent='已就绪 (158 MB)';
      if(!hintText)hintText='模型位置：'+info.path;
    }else{
      $('modelState').textContent=info.partSize?'未完成 ('+(info.partSize/1048576).toFixed(1)+' MB)':'未安装';
      if(!hintText)hintText=info.partSize?'检测到未完成的临时文件，点「下载模型」可断点续传。':'点击「下载模型」或导入本地 htdemucs_fp16weights.onnx 后即可使用 AI 分轨。';
    }
    $('modelHint').textContent=hintText;
    $('downloadModel').disabled=!!downloadJob||!req;
    $('importModel').disabled=!!downloadJob||!req;
    $('cancelDownload').hidden=!downloadJob;
  }
  function syncSettingsUI(){
    $('setModelDir').value=settings.modelDir;
    $('setModelSource').value=settings.modelSource;
    $('setCustomUrl').value=settings.customModelUrl;
    $('customUrlRow').hidden=settings.modelSource!=='custom';
    $('setAutoCache').checked=settings.autoCacheAudio;
    $('setCacheDir').value=settings.audioCacheDir;
    $('setMarkerComment').value=settings.markerComment;
    updateCacheStats();
    refreshModelStatus();
  }
  let savedTimer=0;
  function saveSettingsPatch(patch){
    const prevCacheDir=settings.audioCacheDir;
    const prevComment=settings.markerComment;
    settings=settingsStore.update(patch);
    if(settings.audioCacheDir!==prevCacheDir)bindCacheDir(settings.audioCacheDir);
    if(settings.markerComment!==prevComment&&preview){
      preview='';
      controls();
      report('标记文字已更改，请重新预检。');
    }
    $('settingsSaved').textContent='已保存';
    clearTimeout(savedTimer);
    savedTimer=setTimeout(()=>{$('settingsSaved').textContent=''},1500);
    syncSettingsUI();
  }
  window.openSettings=(focus)=>{
    syncSettingsUI();
    $('settingsPanel').hidden=false;
    $('toggleSettings').setAttribute('aria-expanded','true');
    if(focus==='model')$('settingsPanel').scrollIntoView({block:'nearest'});
  };
  function closeSettings(){
    $('settingsPanel').hidden=true;
    $('toggleSettings').setAttribute('aria-expanded','false');
  }
  $('toggleSettings').onclick=()=>$('settingsPanel').hidden?openSettings():closeSettings();
  $('closeSettings').onclick=closeSettings;

  function pickDialog(selectFolder,title,initialPath,exts){
    if(!fs?.showOpenDialogEx)return null;
    const res=fs.showOpenDialogEx(false,selectFolder,title,initialPath||'',exts);
    if(res&&res.err===0&&Array.isArray(res.data)&&res.data[0])return res.data[0];
    return null;
  }
  $('setModelDir').onchange=()=>saveSettingsPatch({modelDir:$('setModelDir').value.trim()||settingsStore.defaults().modelDir});
  $('browseModelDir').onclick=()=>{
    const picked=pickDialog(true,'选择 AI 模型存储目录',settings.modelDir);
    if(picked)saveSettingsPatch({modelDir:picked});
  };
  $('resetModelDir').onclick=()=>saveSettingsPatch({modelDir:settingsStore.defaults().modelDir});
  $('setModelSource').onchange=()=>saveSettingsPatch({modelSource:$('setModelSource').value});
  $('setCustomUrl').onchange=()=>saveSettingsPatch({customModelUrl:$('setCustomUrl').value.trim()});
  $('setAutoCache').onchange=()=>saveSettingsPatch({autoCacheAudio:$('setAutoCache').checked});
  $('setCacheDir').onchange=()=>saveSettingsPatch({audioCacheDir:$('setCacheDir').value.trim()||settingsStore.defaults().audioCacheDir});
  $('browseCacheDir').onclick=()=>{
    const picked=pickDialog(true,'选择混音缓存目录',settings.audioCacheDir);
    if(picked)saveSettingsPatch({audioCacheDir:picked});
  };
  $('resetCacheDir').onclick=()=>saveSettingsPatch({audioCacheDir:settingsStore.defaults().audioCacheDir});
  $('clearAllCache').onclick=()=>{
    if(!cache)return;
    const st=cache.stats();
    if(!st.count)return report('当前没有可清理的混音缓存。');
    if(confirm('清空全部 '+st.count+' 条混音缓存（共 '+(st.bytes/1048576).toFixed(1)+' MB）？当前正在分析的音频不受影响。')){
      cache.clearAll();
      recordings();
      report('已清空全部本地混音缓存。');
    }
  };
  $('setMarkerComment').onchange=()=>saveSettingsPatch({markerComment:$('setMarkerComment').value});
  let latestReleaseUrl='https://github.com/MaShaoGER/E-Studio/releases';
  function openExternalUrl(url){
    if(cep?.openURLInDefaultBrowser){
      try{cep.openURLInDefaultBrowser(url);return;}catch(_){}
    }
    window.open(url,'_blank','noopener');
  }
  $('openRelease').onclick=()=>openExternalUrl(latestReleaseUrl);
  $('checkUpdate').onclick=async()=>{
    const btn=$('checkUpdate'),status=$('updateStatus'),openBtn=$('openRelease');
    btn.disabled=true;
    status.classList.remove('error');
    status.textContent='正在检查最新版本…';
    openBtn.hidden=true;
    try{
      const info=await checkLatestRelease(req,{currentVersion:APP_VERSION});
      latestReleaseUrl=info.releaseUrl;
      if(info.hasUpdate){
        status.textContent='发现新版 v'+info.latestVersion;
        openBtn.hidden=false;
      }else{
        status.textContent='已是最新版 (v'+info.currentVersion+')';
      }
    }catch(e){
      latestReleaseUrl='https://github.com/MaShaoGER/E-Studio/releases';
      status.classList.add('error');
      status.textContent=e.message;
      openBtn.hidden=false;
    }finally{
      btn.disabled=false;
    }
  };

  $('downloadModel').onclick=async()=>{
    if(downloadJob||!req)return;
    const url=resolveModelUrl(settings);
    if(!url){
      $('modelHint').textContent='请先填写自定义模型下载地址。';
      return;
    }
    const bar=$('modelProgress');
    bar.hidden=false;bar.value=0;
    const job=downloadJob=downloadModel(req,{
      url,
      destDir:settings.modelDir,
      onProgress({received,total,percent}){
        bar.value=percent;
        $('modelState').textContent='下载中 '+percent+'%';
        $('modelHint').textContent=(received/1048576).toFixed(1)+' / '+(total/1048576).toFixed(1)+' MB';
      }
    });
    refreshModelStatus('正在连接下载源…');
    try{
      await job;
      downloadJob=null;bar.hidden=true;
      refreshModelStatus('模型下载并校验完成。');
      if($('stemStatus').textContent.includes('尚未安装'))$('stemStatus').textContent='模型已就绪，点击「AI 分轨 (HTDemucs)」即可开始。';
    }catch(e){
      downloadJob=null;bar.hidden=true;
      refreshModelStatus(e.message);
    }
  };
  $('cancelDownload').onclick=()=>downloadJob?.cancel();
  $('importModel').onclick=async()=>{
    if(downloadJob||!req)return;
    const picked=pickDialog(false,'选择 htdemucs_fp16weights.onnx 模型文件',settings.modelDir,['onnx']);
    if(!picked)return;
    refreshModelStatus('正在校验并导入本地模型…');
    try{
      await importModelFile(req,picked,settings.modelDir);
      refreshModelStatus('本地模型校验通过，已导入。');
    }catch(e){
      refreshModelStatus('导入失败：'+e.message);
    }
  };
  syncSettingsUI();

  aiAvailable=true;
  localSeparator=async (trackBuf,onStatus)=>{
    const separator=initAESeparator(()=>({modelDir:settings.modelDir,extDir}));
    $('cancelStems').hidden=false;
    $('cancelStems').onclick=separator.cancel;
    try{return await separator(trackBuf,onStatus)}
    finally{$('cancelStems').hidden=true;$('cancelStems').onclick=null}
  };
  $('runStems').onclick=()=>run(async()=>{
    $('main').inert=true;
    try{await runStems()}
    finally{if(!stemSwitching)$('main').inert=false}
  });
  $('stemBar').addEventListener('click',event=>{
    if(event.target.matches('.stemBtn,#runStems')){
      stop();
      preview='';
      controls();
    }
  },true);
  new MutationObserver(controls).observe($('main'),{attributes:true,attributeFilter:['inert']});
  $('capture').onclick=()=>run(capture);
  $('inspect').onclick=()=>run(()=>markers(false));
  $('commit').onclick=()=>run(()=>markers(true));
  msg('');
  $('scopeTitle').after($('search'));
  if (!cep || !fs) report('请在 AE 的「窗口 → 扩展」中打开 E Studio。',true);
  controls();
})();
