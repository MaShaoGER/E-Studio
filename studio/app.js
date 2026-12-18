const $=id=>document.getElementById(id), clamp=(v,l,h)=>Math.max(l,Math.min(h,v));
let rate=44100;
const step=400, workerURL=URL.createObjectURL(new Blob([$('engine').textContent],{type:'text/javascript'}));
@WAVE@
@CLIP@
let gen=0,job=0,worker,track,filename,duration,overview,pixels,span,center,pos=0,template=null;
let activeMode,requestedMode,peaks=[],points=[],edited=[],ac,source,gMusic,gTick,origin,playing=false,excerpt=false;
let refSongSeconds=[],refPoints=[],negatives=[],hasUserFile=false;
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
  const t=current(),p=d>0?points.find(p=>p.t>t+.002):points.findLast(p=>p.t<t-.002);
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
function scoreInBrowser(refSec,predSec){
  const tol=.030;
  let targets=refSec.slice().sort((a,b)=>a-b);
  let preds=Array.from(new Set(predSec)).sort((a,b)=>a-b);
  if(template){
    const l=template[0]/step,r=template[1]/step;
    const tOut=targets.filter(t=>t<l||t>=r),pOut=preds.filter(t=>t<l||t>=r);
    if(tOut.length){targets=tOut;preds=pOut}
  }
  if(!targets.length)return null;
  const m=targets.length,n=preds.length,w=n+1;
  let prevCnt=new Int32Array(w),prevErr=new Float64Array(w);
  const dirs=Array.from({length:m+1},()=>new Uint8Array(w));
  for(let r=1;r<=m;r++){
    const curCnt=new Int32Array(w),curErr=new Float64Array(w),tr=targets[r-1];
    for(let c=1;c<=n;c++){
      let bestC=prevCnt[c],bestE=prevErr[c],dir=0;
      if(curCnt[c-1]>bestC||(curCnt[c-1]===bestC&&curErr[c-1]<bestE)){
        bestC=curCnt[c-1];bestE=curErr[c-1];dir=1;
      }
      const err=Math.abs(preds[c-1]-tr);
      if(err<=tol+1e-9){
        const pc=prevCnt[c-1]+1,pe=prevErr[c-1]+err;
        if(pc>bestC||(pc===bestC&&pe<bestE)){bestC=pc;bestE=pe;dir=2}
      }
      curCnt[c]=bestC;curErr[c]=bestE;dirs[r][c]=dir;
    }
    prevCnt=curCnt;prevErr=curErr;
  }
  const absErrs=[];
  let r=m,c=n;
  while(r&&c){
    const d=dirs[r][c];
    if(d===2){absErrs.push(Math.abs(preds[c-1]-targets[r-1])*1000);r--;c--}
    else if(d===1)c--;else r--;
  }
  absErrs.sort((a,b)=>a-b);
  const hits=absErrs.length,mid=hits?(hits%2?absErrs[(hits-1)>>1]:(absErrs[hits/2-1]+absErrs[hits/2])/2):null;
  return {
    total:targets.length,hits,fp:preds.length-hits,fn:targets.length-hits,
    precision:preds.length?hits/preds.length:0,recall:hits/targets.length,medianMs:mid
  };
}
function updateEval(){
  const el=$('evalMetrics');
  refPoints=refSongSeconds.map(s=>s-first/rate).filter(t=>t>=0&&t<duration).sort((a,b)=>a-b);
  $('clearRef').hidden=!refSongSeconds.length;
  if(!refSongSeconds.length){el.hidden=true;el.textContent='';return}
  el.hidden=false;
  if(!refPoints.length){el.textContent='参考真值在当前片段内无标注点（全曲共 '+refSongSeconds.length+' 点）。';return}
  const st=scoreInBrowser(refPoints,points.map(p=>p.t));
  if(!st){el.textContent='当前片段参考真值：'+refPoints.length+' 点';return}
  const pTxt=(st.precision*100).toFixed(1)+'%',rTxt=(st.recall*100).toFixed(1)+'%';
  const mTxt=st.medianMs!=null?st.medianMs.toFixed(1)+' ms':'—';
  el.textContent='参考 '+st.total+' 点（±30 ms）· 精确率 '+pTxt+' · 召回率 '+rTxt+' · 中位误差 '+mTxt+'（命中 '+st.hits+' / 误报 '+st.fp+' / 漏报 '+st.fn+'）';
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
  for(const k of ['csv','json','del'])$(k).disabled=!points.length;
  selectionUI();
  $('count').textContent=points.length;$('changes').textContent=edited.length+' 次修正';
  updateEval();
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
  const before=snapshot("排除同类",true);
  negatives=negatives.concat([[nl,nr]]);
  updateNegUI();
  search(before);
}
function save(type){
  const entries=points.map(p=>{
    const local=Math.round(p.t*rate),abs=first+local;
    return {
      sample:abs,
      sample_44100:rate===44100?abs:Math.round(abs*44100/rate),
      seconds:+(abs/rate).toFixed(9),
      clip_seconds:+(local/rate).toFixed(9),
      similarity:p.manual?null:+p.similarity.toFixed(5),
      manual:p.manual
    };
  });
  const obj={bandHz:savedHz,mode:activeMode||'manual',stem:activeStem,filename,rate,duration:song.duration,
    clip:{startSample:first,endSampleExclusive:last,startSeconds:first/rate,endSeconds:last/rate},
    selection:template?.map(i=>first/rate+i/step)??null,selectionOrder:['start','end','anchor'],
    similarity:+$('similar').value/100,body:+$('body').value/100,gapMs:+$('gap').value,events:entries};
  let txt;
  if(type==='json')txt=JSON.stringify(obj,null,2);
  else if(rate===44100){
    txt=['sample_44100,seconds,clip_seconds,similarity,manual',...entries.map(p=>[p.sample_44100,p.seconds,p.clip_seconds,p.similarity,p.manual].join(','))].join('\r\n');
  }else{
    txt=['sample,rate,seconds,clip_seconds,similarity,manual',...entries.map(p=>[p.sample,rate,p.seconds,p.clip_seconds,p.similarity,p.manual].join(','))].join('\r\n');
  }
  const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([txt],{type:'text/plain'}));
  link.download=filename.replace(/\.[^.]+$/,'')+'-E-'+first+'-'+last+'.'+type;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),2000);
}
function parseEventsFile(text){
  const trimmed=text.trim();
  if(trimmed.startsWith('{')||trimmed.startsWith('[')){
    const obj=JSON.parse(trimmed);
    const list=Array.isArray(obj)?obj:(obj.events||[]);
    const fileRate=Number.isFinite(obj?.rate)?obj.rate:rate;
    const secs=list.map(ev=>{
      if(typeof ev==='number')return ev;
      if(Number.isFinite(ev.seconds))return ev.seconds;
      if(Number.isFinite(ev.source_seconds))return ev.source_seconds;
      if(Number.isFinite(ev.sample))return ev.sample/fileRate;
      if(Number.isFinite(ev.sample_44100))return ev.sample_44100/44100;
      return null;
    }).filter(Number.isFinite);
    return {seconds:secs,meta:Array.isArray(obj)?null:obj};
  }
  const lines=trimmed.split(/\r?\n/).filter(Boolean);
  if(lines.length<2)return {seconds:[],meta:null};
  const cols=lines[0].split(',').map(s=>s.trim());
  const idxSec=cols.findIndex(c=>c==='seconds'||c==='source_seconds');
  const idxSample=cols.findIndex(c=>c==='sample'||c==='source_sample');
  const idxRate=cols.findIndex(c=>c==='rate');
  const idx44=cols.findIndex(c=>c==='sample_44100');
  const idxClip=cols.findIndex(c=>c==='clip_seconds');
  const secs=[];
  for(let i=1;i<lines.length;i++){
    const row=lines[i].split(',').map(s=>s.trim());
    let s=null;
    if(idxSec>=0&&row[idxSec]!=='')s=parseFloat(row[idxSec]);
    else if(idxSample>=0&&row[idxSample]!==''){
      const sr=idxRate>=0&&row[idxRate]?parseFloat(row[idxRate]):rate;
      s=parseFloat(row[idxSample])/sr;
    }else if(idx44>=0&&row[idx44]!=='')s=parseFloat(row[idx44])/44100;
    else if(idxClip>=0&&row[idxClip]!=='')s=first/rate+parseFloat(row[idxClip]);
    if(Number.isFinite(s))secs.push(s);
  }
  return {seconds:secs,meta:null};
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
  if(u.length>=22&&u[0]===0x66&&u[1]===0x4c&&u[2]===0x61&&u[3]===0x43){
    const r=(u[18]<<12)|(u[19]<<4)|(u[20]>>4);
    if(valid(r))return r;
  }
  let off=0;
  if(u.length>=10&&u[0]===0x49&&u[1]===0x44&&u[2]===0x33){
    off=10+(((u[6]&0x7f)<<21)|((u[7]&0x7f)<<14)|((u[8]&0x7f)<<7)|(u[9]&0x7f));
  }
  const mp3Rates=[[11025,12000,8000],null,[22050,24000,16000],[44100,48000,32000]];
  for(let i=off;i+3<Math.min(u.length,off+65536);i++){
    if(u[i]===0xff&&(u[i+1]&0xe0)===0xe0){
      const ver=(u[i+1]>>3)&3,layer=(u[i+1]>>1)&3,srIdx=(u[i+2]>>2)&3;
      const tbl=mp3Rates[ver];
      if(layer!==0&&tbl&&srIdx<3&&valid(tbl[srIdx]))return tbl[srIdx];
    }
  }
  return 44100;
}
// Check a short PCM fingerprint before applying any delay correction.
function alignDemo(buffer,size){
  const calibration=@CALIBRATION@;
  if(!calibration||size!==calibration.size||Math.abs(buffer.length-calibration.samples)>3000)return buffer;
  const x=buffer.getChannelData(0),r=calibration.ref;
  let best=Infinity,lag=0;
  for(let j=-2205;j<=2205;j++){
    let err=0;
    for(let i=0;i<r.length;i+=2)err+=(x[44100+j+i]-r[i])**2;
    if(err<best){best=err;lag=j}
  }
  if(best/r.length>1e-5||!lag)return buffer;
  const fixed=new AudioBuffer({length:calibration.samples,sampleRate:rate,numberOfChannels:buffer.numberOfChannels});
  for(let c=0;c<buffer.numberOfChannels;c++)
    fixed.copyToChannel(buffer.getChannelData(c).subarray(Math.max(0,lag)),c,Math.max(0,-lag));
  return fixed;
}
function preset(roll){
  for(const [k,v] of Object.entries({similar:roll?55:65,gap:roll?50:80,body:35})){
    $(k).value=v;$(k).oninput();
  }
}
function snapPivot(){
  if(!pixels)return msg('请先进入片段并完成分析。');
  const [a,b]=values();
  if(b<=a)return msg('选区太短，无法吸附起音。');
  worker.postMessage({snap:[a,b],hz:limited()?hz():null,mode:$('mode').value,id:++job});
}
function encodeWav(buf){
  const nch=Math.min(2,buf.numberOfChannels),len=buf.length,sr=buf.sampleRate;
  const dataLen=len*nch*2,ab=new ArrayBuffer(44+dataLen),v=new DataView(ab);
  const str=(o,s)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i))};
  str(0,'RIFF');v.setUint32(4,36+dataLen,true);str(8,'WAVE');
  str(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,nch,true);
  v.setUint32(24,sr,true);v.setUint32(28,sr*nch*2,true);v.setUint16(32,nch*2,true);v.setUint16(34,16,true);
  str(36,'data');v.setUint32(40,dataLen,true);
  const chs=Array.from({length:nch},(_,c)=>buf.getChannelData(c));
  let off=44;
  for(let i=0;i<len;i++)for(let c=0;c<nch;c++){
    const s=Math.max(-1,Math.min(1,chs[c][i]));
    v.setInt16(off,s<0?s*32768:s*32767,true);off+=2;
  }
  return new Blob([ab],{type:'audio/wav'});
}
function updateStemButtons(){
  for(const btn of document.querySelectorAll('.stemBtn')){
    const s=btn.dataset.stem;
    btn.disabled=s!=='mix'&&!(stemBuffers&&stemBuffers[s]);
    btn.setAttribute('aria-pressed',String(s===activeStem));
  }
  $('runStems').disabled=!track||!aiAvailable;
}
function sendBufferToWorker(buf,stem="mix"){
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
async function webSeparate(wav){
  const resp=await fetch('/api/separate',{method:'POST',body:wav});
  if(!resp.ok)throw Error(await resp.text());
  const data=await resp.json();
  const buffers=await Promise.all(Object.entries(data.stems).map(async([k,url])=>{
    const response=await fetch(url);
    if(!response.ok)throw Error('分轨读取失败');
    return [k,await response.arrayBuffer()];
  }));
  return {...data,buffers};
}
async function runStems(){
  if(!track||!aiAvailable)return;
  const id=gen;
  $('runStems').disabled=true;
  $('stemStatus').textContent='正在本地分轨，耗时取决于片段长度…';
  try{
    const data=await (localSeparator||webSeparate)(encodeWav(track));
    if(gen!==id)return;
    const ctx=new OfflineAudioContext(2,1,rate);
    const entries=await Promise.all(data.buffers.map(async([k,buf])=>{
      const decoded=await ctx.decodeAudioData(buf);
      if(localSeparator && decoded.length!==track.length)throw Error('分轨长度与工作区不一致');
      return [k,decoded];
    }));
    if(gen!==id)return;
    stemBuffers=Object.fromEntries(entries);
    worker.postMessage({resetStems:true});
    for(const map of [views,resultsByStem])for(const k of map.keys())if(k!=='mix')map.delete(k);
    $('stemStatus').textContent=(data.cached?'已命中缓存':'分轨完成 · '+data.elapsed_s+'s')+'（默认听原曲，分析分轨）';
    setActiveStem('drums');
  }catch(e){
    if(gen===id)$('stemStatus').textContent='AI 分轨失败：'+e.message;
  }finally{
    if(gen===id)updateStemButtons();
  }
}
let editId=0,example=null,historyEdits=[],follow=true;
async function load(file,bass=false,roll=false){
  if(historyEdits.length&&!confirm('切换音乐将清空本曲未保存的视角状态，继续吗？'))return;
  stop();endPreview();worker?.terminate();const id=++gen;job++;
  $('main').hidden=true;$('clip').hidden=true;pixels=null;song=null;track=null;
  historyEdits=[];edited=[];peaks=[];points=[];template=null;refSongSeconds=[];refPoints=[];
  negatives=[];stemBuffers=null;activeStem='mix';updateNegUI();
  hasUserFile=!!file;
  const embedded=$('song').textContent.trim();
  if(!file&&!embedded){
    for(const btn of ['demo','bassDemo','rollDemo'])$(btn).hidden=true;
    $('name').textContent=filename='';$('status').textContent='';
    msg('请点击右上角「导入音频」载入 WAV / MP3 / FLAC 素材。');
    return;
  }
  $('name').textContent=filename=file?file.name:'EmoCosine, mami — Star Ride.mp3';
  $('status').textContent='';msg('正在本地解码…');
  try{
    const bytes=file?await file.arrayBuffer():Uint8Array.from(atob(embedded),c=>c.charCodeAt(0)).buffer;
    const size=bytes.byteLength;
    const targetRate=file?detectSampleRate(bytes):44100;
    let decoded;
    try{decoded=await new OfflineAudioContext(2,1,targetRate).decodeAudioData(bytes.slice(0))}
    catch(_){decoded=await new OfflineAudioContext(2,1,44100).decodeAudioData(bytes)}
    if(gen!==id)return;
    if(ac&&ac.sampleRate!==decoded.sampleRate){try{ac.close()}catch(_){}ac=null;cueBuffer=null}
    rate=decoded.sampleRate;cue=makeCue(rate);
    decoded=alignDemo(decoded,size);
    if(decoded.duration<.2)throw Error('音频过短，请选择至少 0.2 秒的素材。');
    song=decoded;wave=makeWaveCache(song);
    const khz=(rate/1000).toFixed(1).replace(/\.0$/,'');
    $('status').textContent='全长 '+stamp(song.duration)+' · '+khz+' kHz';
    if(file){
      historyEdits=loadDraft();
      if(historyEdits.length)msg('已自动恢复本曲上次保存的 '+historyEdits.length+' 处手工修正。');
    }
    example=file?null:roll?[25.75,29.73,25.93,26.01,25.955,'roll']:bass?[10.17,14.17,11.1225,11.2825,11.1475,'pulse']:[92.1,112.1,92.245,92.375,92.27,'kick'];
    showClip(example?Math.round(example[0]*rate):0,example?Math.round(example[1]*rate):song.length);
  }catch(e){if(gen===id)msg('无法读取音频。请尝试 WAV、FLAC 或 MP3。 '+e.message)}
}
function startClip(a,b){
  closeClip();stop();worker?.terminate();job++;
  views.clear();resultsByStem.clear();switchingTo=null;
  const id=++gen;
  first=a;last=b;
  const demo=example&&a===Math.round(example[0]*rate)&&b===Math.round(example[1]*rate)?example:null;
  $('main').inert=true;pixels=null;template=null;peaks=[];points=[];savedHz=null;activeMode=null;
  negatives=[];stemBuffers=null;activeStem='mix';stemSwitching=false;
  updateNegUI();$('stemStatus').textContent='';
  edited=historyEdits.filter(e=>e.sample>=a&&e.sample<b).map(e=>({...e,t:(e.sample-a)/rate}));
  track=new AudioBuffer({length:b-a,sampleRate:rate,numberOfChannels:song.numberOfChannels});
  for(let c=0;c<track.numberOfChannels;c++)track.copyToChannel(song.getChannelData(c).subarray(a,b),c);
  updateStemButtons();
  duration=track.duration;overview=waveform(track,1800);pos=0;setFollow(true);
  resetEditor();
  $('duration').textContent='/ '+clock(duration);
  $('window').textContent=stamp(a/rate)+' – '+stamp(b/rate);
  $('lo').value=30;$('hi').value=300;
  $('mode').value=demo?.[5]||'auto';preset($('mode').value==='roll');
  $('scoreLabel').textContent='相似度';$('activeMode').textContent='';$('gate').textContent='强度';
  updateEval();
  msg('正在分析片段…');
  worker=new Worker(workerURL);
  function resetSwitch(){
    if(stemSwitching){switchingTo=null;stemSwitching=false;$('main').inert=false}
  }
  worker.onerror=()=>{resetSwitch();msg('分析进程启动失败，请重新载入音频。')};
  worker.onmessage=({data})=>{
    if(gen!==id||(data.id!=null&&data.id!==job))return;
    if(data.error){resetSwitch();msg(data.error);$('search').disabled=false;return}
    if(data.progress!=null){msg('正在计算片段时频图 · '+data.progress+'%');return}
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
        setFullView(demo?.[5]==='roll');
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
      if(demo)setSelection(...demo.slice(2,5).map(t=>t-first/rate));
      else setSelection(0,.13,.025);
      filter();
      if(demo)search();
      else msg('框选一声后搜索片段，或直接按 M 在播放头处标注。');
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
$('file').onchange=e=>{if(e.target.files.length)load(e.target.files[0]);e.target.value=''};
$('importFile').onchange=async e=>{
  const f=e.target.files[0];e.target.value='';if(!f||!song)return;
  try{
    const {seconds,meta}=parseEventsFile(await f.text());
    if(!seconds.length)return msg('未在文件中找到有效时间点。');
    remember(snapshot('导入标注'));
    historyEdits=seconds.map(s=>({uid:++editId,sample:Math.round(s*rate),add:true}));
    edited=historyEdits.filter(ev=>ev.sample>=first&&ev.sample<last).map(ev=>({...ev,t:(ev.sample-first)/rate}));
    if(meta?.bandHz){
      $('lo').value=meta.bandHz[0];$('hi').value=meta.bandHz[1];
      if(meta.bandHz[1]>300)setFullView(true);
    }
    if(meta?.mode&&['band','auto','pulse','kick','roll'].includes(meta.mode))$('mode').value=meta.mode;
    if(Array.isArray(meta?.selection)&&meta.selection.length===3){
      const [s0,s1,sp]=meta.selection;
      if(s0>=first/rate&&s1<=last/rate)setSelection(s0-first/rate,s1-first/rate,sp-first/rate);
    }
    saveDraft();filter();msg('已导入 '+seconds.length+' 个标注点。');
  }catch(err){msg('导入标注失败：'+err.message)}
};
$('refFile').onchange=async e=>{
  const f=e.target.files[0];e.target.value='';if(!f||!song)return;
  try{
    const {seconds}=parseEventsFile(await f.text());
    if(!seconds.length)return msg('未在参考文件中找到有效时间点。');
    refSongSeconds=seconds;filter();msg('已加载参考真值 '+seconds.length+' 点，橙色标为参考。');
  }catch(err){msg('加载参考失败：'+err.message)}
};
$('clearRef').onclick=()=>{refSongSeconds=[];filter();msg('已清除参考真值。')};
$('addNeg').onclick=addNegative;
$('clearNeg').onclick=()=>{
  const before=snapshot('清除反例',true);negatives=[];updateNegUI();
  if(template)search(before);else{remember(before);selectionUI()}
};
$('mode').onchange=()=>{preset($('mode').value==='roll');dirty()};
$('rollDemo').onclick=()=>load(null,false,true);
$('bassDemo').onclick=()=>load(null,true);
$('demo').onclick=()=>load(null);
$('play').onclick=()=>playing?stop():play();
$('sample').onclick=()=>playing&&excerpt&&$('sample').textContent==='停止试听'?stop():play(true);
$('prev').onclick=()=>jump(-1);$('next').onclick=()=>jump(1);
$('search').onclick=search;
$('home').onclick=()=>seek(values()[2]/step);
$('add').onclick=()=>edit(true);$('del').onclick=()=>edit(false);
$('csv').onclick=()=>save('csv');$('json').onclick=()=>save('json');
document.onkeydown=e=>{
  if($('main').inert||$('main').hidden||e.target.matches('input:not([type=range]):not([type=checkbox]),summary,select,textarea,[contenteditable=true]')||e.altKey||editorKey(e)||e.metaKey||e.ctrlKey)return;
  if(e.code==='KeyM'&&!e.repeat)edit(true);
  if(e.code==='Space'){e.preventDefault();$('play').click()}
  if(e.code==='ArrowRight')jump(1);if(e.code==='ArrowLeft')jump(-1);
};
if(location.protocol.startsWith('http')){
  fetch('/api/capabilities').then(r=>r.ok?r.json():null).then(cap=>{
    if(cap?.aiStems){aiAvailable=true;$('stemBar').hidden=false;updateStemButtons()}
  }).catch(()=>{});
}
window.onresize=()=>$('clip').hidden?draw():drawClip();frame();load(null);
