(() => {
  const cep = window.__adobe_cep__, fs = window.cep?.fs;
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
  function host(method, seconds=[]) {
    return new Promise((resolve,reject) => {
      const args = [method,token,seconds,sourceStart,sourceLength].map(v=>JSON.stringify(v)).join(',');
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
  const req=window.cep_node?.require||window.require;
  function recordings(selected){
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
    if(cache&&project&&!item){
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
    if(!item&&project&&cache){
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
  if(req)try{
    cache=audioCache(req,req('path').join("@PROJECT_ROOT@",'.cache','audio'));
    recordings();
    if(items.length&&cep)host('info').then(info=>{
      if(!busy&&!token&&info[5])recordings(cache.key(info));
    }).catch(()=>{});
  }catch(e){report('音频缓存不可用。'+e.message,true)}
  async function markers(write) {
    const list = times(), key = JSON.stringify(list);
    if (!list.length || (write && preview!==key)) throw Error('请先预检当前卡点。');
    preview='';
    const [add,dup,conf,out,comp,layer,index,fps] = await host(write?'write':'preview',list);
    if (!write && +add && key===JSON.stringify(times())) preview=key;
    const range=(sourceStart+list[0]).toFixed(3)+'–'+(sourceStart+list[list.length-1]).toFixed(3)+' s';
    report(comp+' / #'+index+' '+layer+' · '+(+fps).toFixed(2)+' fps · '+range+' · '+(write?'已写入 ':'可新增 ')+add+'  ·  重复 '+dup+'  ·  冲突 '+conf+'  ·  越界 '+out+(write?'  ·  可在 AE 中撤销':''));
  }
  $('stemBar').hidden=false;
  aiAvailable=true;
  localSeparator=async wav=>{
    const separator=initAESeparator();
    $('cancelStems').hidden=false;
    $('cancelStems').onclick=separator.cancel;
    try{return await separator(wav)}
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
  $('file').onchange=null;
  // Keep search next to the spectrum when the floating window is short.
  $('scopeTitle').after($('search'));
  if (!cep || !fs) report('请在 AE 的「窗口 → 扩展」中打开 E Studio。',true);
  controls();
})();
