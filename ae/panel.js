(() => {
  const cep = window.__adobe_cep__, fs = window.cep?.fs;
  let token = '', busy = false, preview = '';
  const report = (text, error=false) => {
    $('report').textContent = text;
    $('report').classList.toggle('error', error);
  };
  const times = () => points.map(p => (first + Math.round(p.t * rate)) / rate);
  function controls() {
    const ready = !busy && token && pixels && points.length && !$('main').inert;
    $('capture').disabled = busy || !cep || !fs;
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
      const args = [method,token,seconds].map(v=>JSON.stringify(v)).join(',');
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
  async function capture() {
    if (points.length && !confirm('重新读取将替换当前卡点，继续吗？')) return;
    report('AE 正在渲染工作区混音…');
    const [id,path,comp,layer,start,length,fps] = await host('capture');
    token = preview = '';
    $('binding').textContent = comp+'  /  '+layer+'  ·  起点 '+Number(start).toFixed(3)+' s  ·  '+Number(fps).toFixed(3)+' fps';
    const raw = fs.readFile(path,'Base64');
    const cleanup = fs.deleteFile(path);
    if (raw.err || !raw.data) throw Error('无法读取临时音频，错误码 '+raw.err);
    const binary = atob(raw.data), bytes = new Uint8Array(binary.length);
    for (let i=0;i<bytes.length;i++) bytes[i]=binary.charCodeAt(i);
    historyEdits = [];
    await load(new File([studioWave(bytes)],'EStudio-'+id+'.wav'));
    if (!song) throw Error('工作区音频解码失败。');
    if (Math.abs(song.duration-Number(length)) > Math.max(1/Number(fps),.005))
      throw Error('音频时长与工作区不一致，已停止写入。');
    let audible = false;
    for (let c=0;c<song.numberOfChannels;c++)
      if (song.getChannelData(c).some(x=>Math.abs(x)>1e-6)) audible=true;
    if (!audible) throw Error('工作区为静音，请检查音频开关、独奏和工作区范围。');
    $('welcome').hidden=true;
    token=id;
    startClip(0,song.length);
    report(cleanup.err ? '已载入，但未能清除临时音频。' : '已读取合成混音。修改音效或剪辑后请重新读取。');
  }
  async function markers(write) {
    const list = times(), key = JSON.stringify(list);
    if (!list.length || (write && preview!==key)) throw Error('请先预检当前卡点。');
    preview='';
    const [add,dup,conf,out] = await host(write?'write':'preview',list);
    if (!write && +add && key===JSON.stringify(times())) preview=key;
    report((write?'已写入 ':'可新增 ')+add+'  ·  重复 '+dup+'  ·  冲突 '+conf+'  ·  越界 '+out+(write?'  ·  可在 AE 中撤销':''));
  }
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
