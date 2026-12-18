if(typeof HTMLElement!=='undefined'&&!('inert' in HTMLElement.prototype)){
  Object.defineProperty(HTMLElement.prototype,'inert',{
    configurable:true,
    get(){return this.hasAttribute('inert')},
    set(v){this.toggleAttribute('inert',Boolean(v))}
  });
}
const $=id=>document.getElementById(id), clamp=(v,l,h)=>Math.max(l,Math.min(h,v));
let rate=44100;
const step=400, workerURL=URL.createObjectURL(new Blob([$('engine').textContent],{type:'text/javascript'}));
let song=null,first=0,last=0;
const stamp=t=>{
  const ms=Math.round(t*1000);
  return Math.floor(ms/60000)+':'+(ms%60000/1000).toFixed(3).padStart(6,'0');
};
const clock=t=>stamp(first/rate+t);
function waveform(buffer,width=1800){
  const peaks=new Float32Array(width),power=new Float64Array(width);
  for(let c=0;c<buffer.numberOfChannels;c++){
    const data=buffer.getChannelData(c);
    for(let i=0;i<data.length;i++){
      const k=Math.floor(i*width/data.length);
      peaks[k]=Math.max(peaks[k],Math.abs(data[i]));power[k]+=data[i]*data[i];
    }
  }
  const max=Math.max(1e-12,...power);
  return peaks.map((p,i)=>.22*Math.min(1,p)+.78*Math.sqrt(power[i]/max));
}
let gen=0,job=0,worker,track,filename='',duration=0,overview,pixels,span=1,center=.5,pos=0,template=null;
let activeMode,requestedMode,peaks=[],points=[],edited=[],ac,source,gMusic,gTick,origin,playing=false,excerpt=false;
let refPoints=[],negatives=[],hasUserFile=false;
let stemBuffers=null,activeStem='mix',aiAvailable=false,stemSwitching=false;
let localSeparator=null;
const views=new Map(),resultsByStem=new Map();
let switchingTo=null;
function searchKey(){
  return JSON.stringify([values(),hz(),$('mode').value,negatives,analysisRange]);
}
let clickNodes=[],cueTimer=0,scheduledUntil=0,cueBuffer=null;
const msg=s=>$('msg').textContent=s;
let savedHz,previewStart=0;
const hz=()=>[+$('lo').value,+$('hi').value];
const limited=()=>$('mode').value==='band';
const validBand=()=>hz()[0]>=30&&hz()[1]<=viewMaxHz()&&hz()[1]-hz()[0]>=15;
function audioBufferForPlay(){
  if($('listenStem')?.checked&&activeStem!=='mix'&&stemBuffers?.[activeStem])return stemBuffers[activeStem];
  return track;
}
function setFullView(v){
  const next=!!v&&specBins>specLowBins;
  if(fullView===next)return;
  fullView=next;
  $('viewBand').setAttribute('aria-pressed',String(fullView));
  $('scopeTitle').textContent=fullView?'全频时频图 · 30–12k Hz':'低频时频图';
  if(pixels){prepareTiles();draw()}
}
function useBand(){
  if(+$('hi').value>300&&!fullView)setFullView(true);
  if(!limited()){$('mode').value='band';preset(false)}
}
const values=()=>['left','right','pivot'].map(k=>Math.round(($(k).valueAsNumber-first/rate)*step));
function setSelection(a,b,c){
  [a,b,c].forEach((v,i)=>$(['left','right','pivot'][i]).value=(first/rate+Math.round(v*step)/step).toFixed(6));
  dirty();
}
function dirty(){
  if(excerpt&&playing)stop();
  job++;
  const changed=!template||(limited()&&hz().some((v,i)=>v!==savedHz?.[i]))||requestedMode!==$('mode').value||values().some((v,i)=>v!==template[i]);
  if(changed){msg(template?'绿线和提示音仍为上次结果。请试听新选区后搜索片段。':'选区已更新，请试听后搜索片段。')}
  else msg('当前选区与搜索模板一致。');
  $('search').disabled=false;
  draw();
}
function current(){
  if(!playing)return pos;
  const elapsed=ac.currentTime-origin;
  if(excerpt&&source.loop)return previewStart+Math.max(0,elapsed-previewStart)%(source.loopEnd-source.loopStart);
  return clamp(elapsed,0,duration);
}
function stopCues(){
  clearTimeout(cueTimer);cueTimer=0;
  for(const node of clickNodes){try{node.onended=null;node.stop();node.disconnect()}catch(_){}}
  clickNodes=[];
}
function stop(){
  clearTimeout(refreshTimer);
  stopCues();
  if(!playing)return;
  pos=current();playing=false;source.onended=null;source.stop();
  $('play').textContent='▶ 播放';$('sample').textContent='试听原声';$('audition').textContent='只听频段';draw();
}
function levels(){
  if(!ac)return;
  gMusic.gain.value=excerpt?.6:+$('music').value/100;
  gTick.gain.value=+$('tick').value/100;
}
function makeCue(sr){
  const arr=Float32Array.from({length:Math.round(.07*sr)},(_,i)=>{
    const t=i/sr;
    return (.70*Math.sin(2*Math.PI*1780*t)+.30*Math.sin(2*Math.PI*2670*t))*Math.exp(-38*t)*Math.min(1,t/.0008,(.07-t)/.008);
  });
  const norm=.62/Math.max(...arr.map(Math.abs));
  for(let i=0;i<arr.length;i++)arr[i]*=norm;
  cueBuffer=null;
  return arr;
}
let cue=makeCue(rate);
function pumpCues(){
  cueTimer=0;
  if(!playing||excerpt||!ac)return;
  if(!cueBuffer||cueBuffer.sampleRate!==rate){
    cueBuffer=ac.createBuffer(1,cue.length,rate);
    cueBuffer.copyToChannel(cue,0);
  }
  const nowTrack=Math.max(0,ac.currentTime-origin);
  const horizon=Math.min(duration,nowTrack+1.2);
  const winStart=Math.max(nowTrack-.005,scheduledUntil);
  if(horizon>winStart){
    for(const p of points){
      if(p.t<winStart)continue;
      if(p.t>=horizon)break;
      const src=ac.createBufferSource();
      src.buffer=cueBuffer;src.connect(gTick);
      src.onended=()=>{clickNodes=clickNodes.filter(n=>n!==src)};
      src.start(origin+p.t);
      clickNodes.push(src);
    }
    scheduledUntil=horizon;
  }
  if(scheduledUntil<duration)cueTimer=setTimeout(pumpCues,400);
}
function cueTrack(){
  stopCues();
  if(!playing||excerpt||!ac)return;
  scheduledUntil=Math.max(0,ac.currentTime-origin);
  pumpCues();
}
function play(sample=false,filtered=false){
  stop();
  const [a,b]=values().map(i=>i/step);
  if(sample&&(!(a>=0&&a<b&&b<=duration)))return msg('请先框选有效范围。');
  if(filtered&&(!validBand()||b-a>.501||b-a<.049))return msg('请框选 50–500 ms，频带宽度至少 15 Hz。');
  if(!ac){
    try{ac=new AudioContext({sampleRate:rate})}catch(_){ac=new AudioContext()}
    gMusic=ac.createGain();gTick=ac.createGain();
    const limiter=ac.createDynamicsCompressor();limiter.threshold.value=-3;limiter.ratio.value=18;limiter.knee.value=2;
    gMusic.connect(limiter);gTick.connect(limiter);limiter.connect(ac.destination);
  }
  ac.resume();excerpt=sample;levels();
  const buf=audioBufferForPlay();
  source=ac.createBufferSource();if(!filtered)source.buffer=buf;source.connect(gMusic);
  if(sample){pos=a;source.loop=$('loop').checked;source.loopStart=a;source.loopEnd=b}
  previewStart=a;
  if(filtered){
    const samples=isolate(buf,a,b,...hz());
    const buffer=ac.createBuffer(1,samples.length,rate);
    buffer.copyToChannel(samples,0);source.buffer=buffer;
    source.loopStart=0;source.loopEnd=buffer.duration;
  }
  if(pos>=duration-.001)pos=0;
  const when=ac.currentTime+.025;origin=when-pos;
  source.onended=()=>{stopCues();playing=false;pos=sample?a:0;$('play').textContent='▶ 播放';$('sample').textContent='试听原声';$('audition').textContent='只听频段';draw()};
  if(filtered)source.start(when);else if(sample&&!source.loop)source.start(when,pos,b-a);else source.start(when,pos);
  playing=true;cueTrack();$('play').textContent='Ⅱ 暂停';
  if(sample)$(filtered?'audition':'sample').textContent='停止试听';
}
function seek(t,recenter=true){
  if(!Number.isFinite(t))return;
  const resume=playing&&!excerpt;stop();pos=clamp(t,0,duration);
  if(recenter)center=pos;
  if(resume)play();draw();
}
function jump(d){
  const t=current();
  let p=null;
  if(d>0){
    p=points.find(pt=>pt.t>t+.002)||null;
  }else{
    for(let i=points.length-1;i>=0;i--){
      if(points[i].t<t-.002){p=points[i];break}
    }
  }
  if(p)seek(p.t);
}
function refreshMode(){
  if(!activeMode){
    $('scoreLabel').textContent='相似度';$('activeMode').textContent='';$('gate').textContent='强度';return;
  }
  $('scoreLabel').textContent=activeMode==='roll'?'起音门限':'相似度';
  $('activeMode').textContent=savedHz?savedHz.join('–')+' Hz':activeMode==='roll'?'快速连击 · 短时起音':activeMode==='pulse'?'低音脉冲 · 30–85 Hz':'底鼓扫频 · 三频带';
  $('gate').textContent=savedHz?'相对强度':activeMode==='roll'?'相对响度':activeMode==='pulse'?'低音强度':'鼓身强度';
}
function search(before){
  const [a,b,c]=values();
  if(![a,b,c].every(Number.isFinite)||a<0||b>duration*step||b-a<20||b-a>200||c<a||c>=b)
    return msg('样本长度需为 50–500 ms，锚点要在选区内且早于终点。');
  if(limited()&&!validBand())return msg('请在 30–'+viewMaxHz()+' Hz 内框选至少 15 Hz。');
  const w=b-a,validNeg=negatives.filter(([nl,nr])=>nr-nl===w&&nl>=0&&nr<=Math.floor(duration*step));
  pendingSearch={state:before?.result?before:snapshot('搜索',true),auto:before===false};
  msg('正在匹配片段…');$('search').disabled=true;
  worker.postMessage({hz:hz(),mode:$('mode').value,selection:[a,b,c],negatives:validNeg,id:++job});
}
function updateNegUI(){
  const btn=$('clearNeg');
  btn.hidden=!negatives.length;
  btn.textContent='清除反例 ('+negatives.length+')';
}
@EDITOR@
let refreshTimer;
function filter(){
  if(!pixels)return;
  const skip=new Uint8Array(Math.ceil(duration*step)+2),gap=Math.round(+$('gap').value*.4);
  points=[];
  for(const p of peaks){
    if(Math.round(p.i*rate/step)>=track.length)continue;
    if(p.v+1e-6<+$('similar').value/100)break;
    if(skip[p.i]||((activeMode==='pulse'||activeMode==='band')&&p.body<+$('body').value/100))continue;
    skip.fill(1,Math.max(0,p.i-gap+1),p.i+gap);
    if(p.body>=+$('body').value/100)points.push({t:p.i/step,similarity:p.v,manual:false});
  }
  const bySample=new Map(points.map(p=>[sampleOf(p),p]));
  for(const e of edited){
    if(e.stem&&e.stem!==activeStem)continue;
    bySample.delete(e.sample);
    if(e.add)bySample.set(e.sample,{t:e.t,manual:true,similarity:null});
  }
  points=Array.from(bySample.values());
  points.sort((a,b)=>a.t-b.t);
  $('del').disabled=!points.length;
  selectionUI();
  $('count').textContent=points.length;$('changes').textContent=edited.length+' 次修正';
  clearTimeout(refreshTimer);
  if(playing&&!excerpt)refreshTimer=setTimeout(cueTrack,80);
  draw();
}
function draftKey(){return hasUserFile&&song?'estudio:v1:'+filename+':'+song.length+':'+rate:null}
function saveDraft(){
  const key=draftKey();
  if(!key)return;
  try{
    if(!historyEdits.length)localStorage.removeItem(key);
    else localStorage.setItem(key,JSON.stringify({historyEdits}));
  }catch(_){}
}
function loadDraft(){
  const key=draftKey();
  if(!key)return [];
  try{
    const raw=localStorage.getItem(key);
    if(!raw)return [];
    const obj=JSON.parse(raw);
    if(!Array.isArray(obj?.historyEdits))return [];
    editId=Math.max(editId,...obj.historyEdits.map(e=>Number(e.group)||0));
    return obj.historyEdits.filter(e=>Number.isInteger(e.sample)&&typeof e.add==='boolean').map(e=>({
      uid:++editId,sample:e.sample,add:e.add,stem:e.stem,group:e.group
    }));
  }catch(_){return []}
}
function edit(add){
  const t=Math.round(current()*rate)/rate;
  const near=points.reduce((best,p)=>!best||Math.abs(p.t-t)<Math.abs(best.t-t)?p:best,null);
  if(add&&near&&Math.abs(near.t-t)<.001)return msg('这里已有卡点。');
  if(!add&&(!near||Math.abs(near.t-t)>.05))return msg('50 ms 内没有卡点，请用上一点或下一点定位。');
  if(add&&t>=duration)return;
  commitEdit(add?'补点':'删除卡点',add?[]:[near],add?sampleAt(t):null);
}
function addNegative(){
  const [a,b,c]=values();
  if(![a,b,c].every(Number.isFinite)||b<=a)return msg('请先框选样本。');
  const t=current();
  const near=points.reduce((best,p)=>!best||Math.abs(p.t-t)<Math.abs(best.t-t)?p:best,null);
  const targetT=near&&Math.abs(near.t-t)<=.05?near.t:t;
  const pivFrame=Math.round(targetT*step);
  const nl=pivFrame-(c-a),nr=nl+(b-a);
  if(nl<0||nr>Math.floor(duration*step))return msg('反例位置超出片段范围。');
  const before=snapshot('排除同类',true);
  negatives=negatives.concat([[nl,nr]]);
  updateNegUI();
  search(before);
}
function detectSampleRate(bytes){
  const u=new Uint8Array(bytes),v=new DataView(bytes),valid=r=>r>=8000&&r<=192000;
  if(u.length>=44&&u[0]===0x52&&u[1]===0x49&&u[2]===0x46&&u[3]===0x46&&u[8]===0x57&&u[9]===0x41&&u[10]===0x56&&u[11]===0x45){
    let pos=12;
    while(pos+8<=u.length){
      const id=String.fromCharCode(u[pos],u[pos+1],u[pos+2],u[pos+3]);
      const sz=v.getUint32(pos+4,true);
      if(id==='fmt '&&pos+16<=u.length){
        const r=v.getUint32(pos+12,true);
        if(valid(r))return r;
      }
      pos+=8+sz+(sz&1);
    }
  }
  return 44100;
}
function preset(roll){
  for(const [k,v] of Object.entries({similar:roll?55:65,gap:roll?50:80,body:35})){
    $(k).value=v;$(k).oninput();
  }
}
function snapPivot(){
  if(!pixels)return msg('请先读取工作区并完成分析。');
  const [a,b]=values();
  if(b<=a)return msg('选区太短，无法吸附起音。');
  worker.postMessage({snap:[a,b],hz:limited()?hz():null,mode:$('mode').value,id:++job});
}
function updateStemButtons(){
  for(const btn of document.querySelectorAll('.stemBtn')){
    const s=btn.dataset.stem;
    btn.disabled=s!=='mix'&&!(stemBuffers&&stemBuffers[s]);
    btn.setAttribute('aria-pressed',String(s===activeStem));
  }
  $('runStems').disabled=!track||!aiAvailable;
}
function sendBufferToWorker(buf,stem='mix'){
  const channels=[];
  for(let c=0;c<buf.numberOfChannels;c++)channels.push(buf.getChannelData(c).slice());
  worker.postMessage({channels,sr:rate,stem},channels.map(c=>c.buffer));
}
function setActiveStem(name){
  if(name!=='mix'&&!(stemBuffers&&stemBuffers[name]))return;
  if(stemSwitching||name===activeStem&&views.has(name))return;
  stop();$('main').inert=true;job++;pendingSearch=null;
  stemSwitching=true;switchingTo=name;
  if(views.has(name)){
    worker.postMessage({activate:name});
    return;
  }
  msg('正在计算分轨时频图…');
  sendBufferToWorker(name==='mix'?track:stemBuffers[name],name);
}
async function runStems(){
  if(!track||!aiAvailable||!localSeparator)return;
  const id=gen;
  $('runStems').disabled=true;
  $('stemStatus').textContent='正在准备本地 AI 分轨…';
  try{
    const data=await localSeparator(track,status=>{
      if(gen===id&&status)$('stemStatus').textContent=status;
    });
    if(gen!==id)return;
    let entries;
    if(data.audioBuffers){
      entries=Object.entries(data.audioBuffers);
    }else{
      const ctx=new OfflineAudioContext(2,1,rate);
      entries=await Promise.all(data.buffers.map(async([k,buf])=>{
        const decoded=await ctx.decodeAudioData(buf);
        if(decoded.length!==track.length)throw Error('分轨长度与工作区不一致');
        return [k,decoded];
      }));
    }
    if(gen!==id)return;
    stemBuffers=Object.fromEntries(entries);
    worker.postMessage({resetStems:true});
    for(const map of [views,resultsByStem])for(const k of map.keys())if(k!=='mix')map.delete(k);
    $('stemStatus').textContent=(data.cached?'已命中缓存':'分轨完成 · '+data.elapsed_s+'s')+'（默认听原曲，分析分轨）';
    setActiveStem('drums');
  }catch(e){
    if(gen===id){
      $('stemStatus').textContent=e.needModel?e.message:'AI 分轨失败：'+e.message;
      if(e.needModel&&typeof openSettings==='function')openSettings('model');
    }
  }finally{
    if(gen===id)updateStemButtons();
  }
}
let editId=0,historyEdits=[],follow=true;
async function load(file){
  stop();worker?.terminate();const id=++gen;job++;
  $('main').hidden=true;pixels=null;song=null;track=null;
  historyEdits=[];edited=[];peaks=[];points=[];template=null;
  negatives=[];stemBuffers=null;activeStem='mix';updateNegUI();
  hasUserFile=!!file;
  if(!file){filename='';return;}
  filename=file.name;
  msg('正在解码工作区音频…');
  const bytes=await file.arrayBuffer();
  const targetRate=detectSampleRate(bytes);
  let decoded;
  try{decoded=await new OfflineAudioContext(2,1,targetRate).decodeAudioData(bytes.slice(0))}
  catch(_){decoded=await new OfflineAudioContext(2,1,44100).decodeAudioData(bytes)}
  if(gen!==id)return;
  if(ac&&ac.sampleRate!==decoded.sampleRate){try{ac.close()}catch(_){}ac=null;cueBuffer=null}
  rate=decoded.sampleRate;cue=makeCue(rate);
  if(decoded.duration<.2)throw Error('音频过短，请选择至少 0.2 秒的工作区。');
  song=decoded;
  historyEdits=loadDraft();
}
function startClip(a,b){
  stop();worker?.terminate();job++;
  views.clear();resultsByStem.clear();switchingTo=null;
  const id=++gen;
  first=a;last=b;
  $('main').hidden=false;$('main').inert=true;pixels=null;template=null;peaks=[];points=[];savedHz=null;activeMode=null;
  negatives=[];stemBuffers=null;activeStem='mix';stemSwitching=false;
  updateNegUI();$('stemStatus').textContent='';
  edited=historyEdits.filter(e=>e.sample>=a&&e.sample<b).map(e=>({...e,t:(e.sample-a)/rate}));
  track=new AudioBuffer({length:b-a,sampleRate:rate,numberOfChannels:song.numberOfChannels});
  for(let c=0;c<track.numberOfChannels;c++)track.copyToChannel(song.getChannelData(c).subarray(a,b),c);
  updateStemButtons();
  duration=track.duration;overview=waveform(track,1800);pos=0;setFollow(true);
  resetEditor();
  $('duration').textContent='/ '+clock(duration);
  $('lo').value=30;$('hi').value=300;
  $('mode').value='auto';preset(false);
  $('scoreLabel').textContent='相似度';$('activeMode').textContent='';$('gate').textContent='强度';
  msg('正在分析工作区频谱…');
  worker=new Worker(workerURL);
  function resetSwitch(){
    if(stemSwitching){switchingTo=null;stemSwitching=false;$('main').inert=false}
  }
  worker.onerror=()=>{resetSwitch();msg('分析进程启动失败，请重新读取工作区。')};
  worker.onmessage=({data})=>{
    if(gen!==id||(data.id!=null&&data.id!==job))return;
    if(data.error){resetSwitch();msg(data.error);$('search').disabled=false;return}
    if(data.progress!=null){msg('正在计算工作区时频图 · '+data.progress+'%');return}
    if(data.snapFrame!=null){
      const [sa,sb]=values();
      setSelection(sa/step,sb/step,data.snapFrame/step);
      msg('锚点已吸附到 '+clock(data.snapFrame/step));
      return;
    }
    if(data.pixels||data.activated){
      if(data.activated)data=views.get(data.activated);
      else{
        for(const key of data.evicted||[])views.delete(key);
        views.set(data.stem,data);
      }
      if(stemSwitching){
        activeStem=switchingTo;switchingTo=null;updateStemButtons();
        selected.clear();peaks=[];
        past=past.filter(s=>!s.result);future=future.filter(s=>!s.result);
      }
      const wasSwitching=stemSwitching;stemSwitching=false;
      pixels=data.pixels;
      specBins=data.bins||35;specLowBins=data.lowBins||35;specCenters=data.centers||null;
      if(!wasSwitching){
        span=Math.min(duration,3.2);center=span/2;
        setFullView(false);
      }
      prepareTiles();$('main').inert=false;
      if(wasSwitching){
        const saved=resultsByStem.get(activeStem);
        $('search').disabled=false;
        if(saved&&saved.key===searchKey()){
          ({peaks,template,activeMode,requestedMode,savedHz}=saved);
          refreshMode();filter();msg('已恢复该轨频谱和搜索结果。');
        }else{
          filter();
          if(template)search(false);else msg('已切换分轨，请框选一声后搜索片段。');
        }
        return;
      }
      setSelection(0,.13,.025);
      filter();
      msg('框选一声后搜索片段，或直接按 M 在播放头处标注。');
    }else{
      activeMode=data.mode;savedHz=limited()?hz():null;requestedMode=$('mode').value;
      refreshMode();
      const request=pendingSearch;pendingSearch=null;
      if(request&&!request.auto)remember({...request.state,edits:historyEdits});
      template=values();
      if(analysisRange){
        const inside=p=>p.i/step>=analysisRange[0]&&p.i/step<analysisRange[1];
        peaks=peaks.filter(p=>!inside(p)).concat(data.peaks.filter(inside)).sort((a,b)=>b.v-a.v);
      }else peaks=data.peaks;
      resultsByStem.set(activeStem,{key:searchKey(),peaks,template,activeMode,requestedMode,savedHz});
      dirty();filter();
      msg(points.length?'匹配完成。绿线为候选，蓝线为手工标注。':'未发现匹配。请降低强度门限或切换识别模式。');
    }
  };
  sendBufferToWorker(track);
}

@RENDER@
function frame(){
  if(pixels&&playing&&!$('main').hidden){
    const t=current();
    if(follow&&!excerpt&&!drag&&!hand&&(t>begin()+span||t<begin()-.04)){center=t+span*.3;draw()}else paint();
  }
  requestAnimationFrame(frame);
}
function cursor(e){
  const box=e.currentTarget.getBoundingClientRect();
  return clamp((e.clientX-box.left)/box.width,0,1);
}
function frequency(e){
  const box=$('scope').getBoundingClientRect();
  return yToHz(e.clientY-box.top,Math.max(1,box.height-22));
}
let drag;
@NAV@
$('viewBand').onclick=()=>setFullView(!fullView);
$('snapPivot').onclick=snapPivot;
$('runStems').onclick=runStems;
$('listenStem').onchange=()=>{if(playing&&!excerpt){const t=current();stop();pos=t;play()}};
for(const btn of document.querySelectorAll('.stemBtn'))btn.onclick=()=>setActiveStem(btn.dataset.stem);
for(const k of ['lo','hi'])$(k).oninput=()=>{useBand();dirty()};
$('resetBand').onclick=()=>{$('lo').value=30;$('hi').value=300;$('mode').value='auto';preset(false);dirty()};
$('audition').onclick=()=>playing&&excerpt&&$('audition').textContent==='停止试听'?stop():play(true,true);
for(const k of ['left','right','pivot'])$(k).oninput=dirty;
for(const k of ['music','tick','similar','body','gap']){
  const el=$(k);
  el.oninput=()=>{
    el.nextElementSibling.value=el.value+(k==='gap'?' ms':'%');
    if(k==='music'||k==='tick')levels();else filter();
  };el.oninput();
}
function mix(m,t){$('music').value=m;$('tick').value=t;$('music').oninput();$('tick').oninput()}
$('solo').onclick=()=>mix(0,85);$('original').onclick=()=>mix(60,0);$('clear').onclick=()=>mix(22,85);
$('addNeg').onclick=addNegative;
$('clearNeg').onclick=()=>{
  const before=snapshot('清除反例',true);negatives=[];updateNegUI();
  if(template)search(before);else{remember(before);selectionUI()}
};
$('mode').onchange=()=>{preset($('mode').value==='roll');dirty()};
$('play').onclick=()=>playing?stop():play();
$('sample').onclick=()=>playing&&excerpt&&$('sample').textContent==='停止试听'?stop():play(true);
$('prev').onclick=()=>jump(-1);$('next').onclick=()=>jump(1);
$('search').onclick=search;
$('home').onclick=()=>seek(values()[2]/step);
$('add').onclick=()=>edit(true);$('del').onclick=()=>edit(false);
document.onkeydown=e=>{
  if($('main').inert||$('main').hidden||e.target.matches('input:not([type=range]):not([type=checkbox]),summary,select,textarea,[contenteditable=true]')||e.altKey||editorKey(e)||e.metaKey||e.ctrlKey)return;
  if(e.code==='KeyM'&&!e.repeat)edit(true);
  if(e.code==='Space'){e.preventDefault();$('play').click()}
  if(e.code==='ArrowRight')jump(1);if(e.code==='ArrowLeft')jump(-1);
};
window.onresize=()=>{if(!$('main').hidden)draw()};frame();
