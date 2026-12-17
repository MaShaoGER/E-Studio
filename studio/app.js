const $=id=>document.getElementById(id), clamp=(v,l,h)=>Math.max(l,Math.min(h,v));
const rate=44100, step=400, workerURL=URL.createObjectURL(new Blob([$('engine').textContent],{type:'text/javascript'}));
@WAVE@
@CLIP@
let gen=0,job=0,worker,track,filename,duration,overview,pixels,span,center,pos=0,template=null;
let activeMode,requestedMode,peaks=[],points=[],edited=[],ac,source,clickSource,gMusic,gTick,origin,playing=false,excerpt=false;
const msg=s=>$('msg').textContent=s;
let savedHz,previewStart=0;
const hz=()=>[+$('lo').value,+$('hi').value];
const limited=()=>$('mode').value==='band';
const validBand=()=>hz()[0]>=30&&hz()[1]<=300&&hz()[1]-hz()[0]>=15;
function useBand(){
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
function stop(){
  clearTimeout(refreshTimer);
  if(!playing)return;
  pos=current();playing=false;source.onended=null;source.stop();clickSource?.stop();clickSource=null;
  $('play').textContent='▶ 播放';$('sample').textContent='试听原声';$('audition').textContent='只听频段';draw();
}
function levels(){
  if(!ac)return;
  gMusic.gain.value=excerpt ? .6 : +$('music').value/100;
  gTick.gain.value=+$('tick').value/100;
}
function cueTrack(){
  if(clickSource)clickSource.stop();
  if(!playing||excerpt)return;
  const buffer=ac.createBuffer(1,track.length,rate),x=buffer.getChannelData(0);
  for(const p of points){
    const k=Math.round(p.t*rate);
    for(let i=0;i<cue.length&&k+i<x.length;i++)x[k+i]+=cue[i];
  }
  clickSource=ac.createBufferSource();clickSource.buffer=buffer;clickSource.connect(gTick);
  const now=Math.max(ac.currentTime,origin);
  clickSource.start(now,now-origin);
}
const cue=Float32Array.from({length:Math.round(.07*rate)},(_,i)=>{
  const t=i/rate;
  return (.70*Math.sin(2*Math.PI*1780*t)+.30*Math.sin(2*Math.PI*2670*t))*Math.exp(-38*t)*Math.min(1,t/.0008,(.07-t)/.008);
});
const norm=.62/Math.max(...cue.map(Math.abs));
for(let i=0;i<cue.length;i++)cue[i]*=norm;
function play(sample=false,filtered=false){
  stop();
  const [a,b]=values().map(i=>i/step);
  if(sample&&(!(a>=0&&a<b&&b<=duration)))return msg('请先框选有效范围。');
  if(filtered&&(!validBand()||b-a>.501||b-a<.049))return msg('请框选 50–500 ms，频带宽度至少 15 Hz。');
  if(!ac){
    ac=new AudioContext();
    gMusic=ac.createGain();gTick=ac.createGain();
    const limiter=ac.createDynamicsCompressor();limiter.threshold.value=-3;limiter.ratio.value=18;limiter.knee.value=2;
    gMusic.connect(limiter);gTick.connect(limiter);limiter.connect(ac.destination);
  }
  ac.resume();excerpt=sample;levels();
  source=ac.createBufferSource();if(!filtered)source.buffer=track;source.connect(gMusic);
  if(sample){pos=a;source.loop=$('loop').checked;source.loopStart=a;source.loopEnd=b}
  previewStart=a;
  if(filtered){
    const samples=isolate(track,a,b,...hz());
    const buffer=ac.createBuffer(1,samples.length,rate);
    buffer.copyToChannel(samples,0);source.buffer=buffer;
    source.loopStart=0;source.loopEnd=buffer.duration;
  }
  if(pos>=duration-.001)pos=0;
  const when=ac.currentTime+.025;origin=when-pos;
  source.onended=()=>{playing=false;pos=sample?a:0;clickSource?.stop();clickSource=null;$('play').textContent='▶ 播放';$('sample').textContent='试听原声';$('audition').textContent='只听频段';draw()};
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
function search(){
  const [a,b,c]=values();
  if(![a,b,c].every(Number.isFinite)||a<0||b>duration*step||b-a<20||b-a>200||c<a||c>=b)
    return msg('样本长度需为 50–500 ms，锚点要在选区内且早于终点。');
  if(limited()&&!validBand())return msg('请在 30–300 Hz 内框选至少 15 Hz。');

  msg('正在匹配片段…');$('search').disabled=true;
  worker.postMessage({hz:hz(),mode:$('mode').value,selection:[a,b,c],id:++job});
}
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
  for(const e of edited){
    points=points.filter(p=>Math.abs(p.t-e.t)>.001);
    if(e.add)points.push({t:e.t,manual:true,similarity:null});
  }
  points.sort((a,b)=>a.t-b.t);
  for(const k of ['csv','json','del'])$(k).disabled=!points.length;
  $('undo').disabled=!edited.length;
  $('count').textContent=points.length;$('changes').textContent=edited.length+' 次修正';
  clearTimeout(refreshTimer);
  if(playing&&!excerpt)refreshTimer=setTimeout(cueTrack,80);
  draw();
}
function edit(add){
  const t=Math.round(current()*rate)/rate;
  const near=points.reduce((best,p)=>!best||Math.abs(p.t-t)<Math.abs(best.t-t)?p:best,null);
  if(add&&near&&Math.abs(near.t-t)<.001)return msg('这里已有卡点。');
  if(!add&&(!near||Math.abs(near.t-t)>.05))return msg('50 ms 内没有卡点，请用上一点或下一点定位。');
  if(add&&t>=duration)return;
  const time=add?t:near.t;
  const event={uid:++editId,sample:first+Math.round(time*rate),t:time,add};
  edited.push(event);historyEdits.push(event);filter();msg(add?'已补点。':'已删除最近点。');
}
function save(type){
  const entries=points.map(p=>{
    const local=Math.round(p.t*rate),abs=first+local;
    return {sample_44100:abs,seconds:+(abs/rate).toFixed(9),clip_seconds:+(local/rate).toFixed(9),similarity:p.manual?null:+p.similarity.toFixed(5),manual:p.manual};
  });
  const obj={bandHz:savedHz,mode:activeMode||'manual',filename,rate,duration:song.duration,
    clip:{startSample:first,endSampleExclusive:last,startSeconds:first/rate,endSeconds:last/rate},
    selection:template?.map(i=>first/rate+i/step)??null,selectionOrder:['start','end','anchor'],
    similarity:+$('similar').value/100,body:+$('body').value/100,gapMs:+$('gap').value,events:entries};
  const txt=type==='json'?JSON.stringify(obj,null,2):['sample_44100,seconds,clip_seconds,similarity,manual',...entries.map(p=>Object.values(p).join(','))].join('\r\n');
  const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([txt],{type:'text/plain'}));
  link.download=filename.replace(/\.[^.]+$/,'')+'-E-'+first+'-'+last+'.'+type;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),2000);
}
// Check a short PCM fingerprint before applying any delay correction.
function alignDemo(buffer,size){
  const calibration=@CALIBRATION@;
  if(size!==calibration.size||Math.abs(buffer.length-calibration.samples)>3000)return buffer;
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
let editId=0,example=null,historyEdits=[], follow=true;
async function load(file,bass=false,roll=false){
  if(historyEdits.length&&!confirm('切换音乐将清空本曲的手工标注，继续吗？'))return;
  stop();endPreview();worker?.terminate();const id=++gen;job++;
  $('main').hidden=true;$('clip').hidden=true;pixels=null;song=null;track=null;
  historyEdits=[];edited=[];peaks=[];points=[];template=null;
  $('name').textContent=filename=file?file.name:'EmoCosine, mami — Star Ride.mp3';
  $('status').textContent='';msg('正在本地解码…');
  try{
    const bytes=file?await file.arrayBuffer():Uint8Array.from(atob($('song').textContent),c=>c.charCodeAt(0)).buffer;
    const size=bytes.byteLength;
    const decoded=alignDemo(await new OfflineAudioContext(2,1,rate).decodeAudioData(bytes),size);
    if(gen!==id)return;
    if(decoded.duration<.2)throw Error('音频过短，请选择至少 0.2 秒的素材。');
    song=decoded;wave=makeWaveCache(song);$('status').textContent='全长 '+stamp(song.duration);
    example=file?null:roll?[25.75,29.73,25.93,26.01,25.955,'roll']:bass?[10.17,14.17,11.1225,11.2825,11.1475,'pulse']:[92.1,112.1,92.245,92.375,92.27,'kick'];
    showClip(example?Math.round(example[0]*rate):0,example?Math.round(example[1]*rate):song.length);
  }catch(e){if(gen===id)msg('无法读取音频。请尝试 WAV 或 MP3。 '+e.message)}
}
function startClip(a,b){
  closeClip();stop();worker?.terminate();job++;
  const id=++gen;
  first=a;last=b;
  const demo=example&&a===Math.round(example[0]*rate)&&b===Math.round(example[1]*rate)?example:null;
  $('main').inert=true;pixels=null;template=null;peaks=[];points=[];savedHz=null;activeMode=null;
  edited=historyEdits.filter(e=>e.sample>=a&&e.sample<b).map(e=>({...e,t:(e.sample-a)/rate}));
  track=new AudioBuffer({length:b-a,sampleRate:rate,numberOfChannels:song.numberOfChannels});
  const x=new Float32Array(track.length);
  for(let c=0;c<track.numberOfChannels;c++){
    const samples=song.getChannelData(c).subarray(a,b);
    track.copyToChannel(samples,c);
    for(let i=0;i<x.length;i++)x[i]+=samples[i]/track.numberOfChannels;
  }
  duration=track.duration;overview=waveform(track,1800);pos=0;setFollow(true);
  $('duration').textContent='/ '+clock(duration);
  $('window').textContent=stamp(a/rate)+' – '+stamp(b/rate);
  $('lo').value=30;$('hi').value=300;
  $('mode').value=demo?.[5]||'auto';preset($('mode').value==='roll');
  $('scoreLabel').textContent='相似度';$('activeMode').textContent='';$('gate').textContent='强度';
  msg('正在分析片段…');
  worker=new Worker(workerURL);
  worker.onerror=()=>msg('分析进程启动失败。请用 Chrome 打开本地页面。');
  worker.onmessage=({data})=>{
    if(gen!==id||(data.id!=null&&data.id!==job))return;
    if(data.error){msg(data.error);$('search').disabled=false;return}
    if(data.progress!=null){msg('正在计算片段时频图 · '+data.progress+'%');return}
    if(data.pixels){
      pixels=data.pixels;span=Math.min(duration,3.2);center=span/2;
      prepareTiles();$('main').inert=false;
      if(demo)setSelection(...demo.slice(2,5).map(t=>t-first/rate));
      else setSelection(0,.13,.025);
      filter();
      if(demo)search();
      else msg('框选一声后搜索片段，或直接按 M 在播放头处标注。');
    }else{
      activeMode=data.mode;savedHz=limited()?hz():null;requestedMode=$('mode').value;
      $('scoreLabel').textContent=activeMode==='roll'?'起音门限':'相似度';
      $('activeMode').textContent=savedHz?savedHz.join('–')+' Hz':activeMode==='roll'?'快速连击 · 短时起音':activeMode==='pulse'?'低音脉冲 · 30–85 Hz':'底鼓扫频 · 三频带';
      $('gate').textContent=savedHz?'相对强度':activeMode==='roll'?'相对响度':activeMode==='pulse'?'低音强度':'鼓身强度';
      template=values();peaks=data.peaks;dirty();filter();
      msg(points.length?'匹配完成。绿线为候选，蓝线为手工标注。':'未发现匹配。请降低强度门限或切换识别模式。');
    }
  };
  worker.postMessage({x,sr:rate},[x.buffer]);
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
  return Math.round(300-270*clamp((e.clientY-box.top)/(box.height-22),0,1));
}
let drag;
@NAV@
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
$('undo').onclick=()=>{const undo=edited.pop();if(undo)historyEdits=historyEdits.filter(e=>e.sample!==undo.sample||e.add!==undo.add||e.uid!==undo.uid);filter();msg('已撤销最近一次修正。')};
$('csv').onclick=()=>save('csv');$('json').onclick=()=>save('json');
document.onkeydown=e=>{
  if($('main').inert||$('main').hidden||e.target.matches('input,summary,select')||e.metaKey||e.ctrlKey||e.altKey)return;
  if(e.code==='KeyM'&&!e.repeat)edit(true);
  if(e.code==='Space'){e.preventDefault();$('play').click()}
  if(e.code==='ArrowRight')jump(1);if(e.code==='ArrowLeft')jump(-1);
};
window.onresize=()=>$('clip').hidden?draw():drawClip();frame();load(null);
