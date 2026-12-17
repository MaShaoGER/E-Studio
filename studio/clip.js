// Source positions use integer PCM samples. The analysis worker sees only [start,end).
let song=null, wave,first=0,last=0,selectionStart=0,selectionEnd=0,clipSource,clipContext,clipAnim,clipDrag;
const stamp=t=>{
  const ms=Math.round(t*1000);
  return Math.floor(ms/60000)+':'+(ms%60000/1000).toFixed(3).padStart(6,'0');
};
const clock=t=>stamp(first/rate+t);
function waveform(buffer,width=3000){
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
let clipLeft=0,clipSpan=0,clipHead=null,clipPending=false;
function requestClipDraw(){
  if(clipPending)return;
  clipPending=true;
  requestAnimationFrame(()=>{clipPending=false;drawClip(clipHead)});
}
function drawClip(head=null){
  clipHead=head;
  if(!song||$('clip').hidden||!clipSpan)return;
  const el=$('songWave'),g=el.getContext('2d'),w=Math.round(el.clientWidth*1.5),h=el.height;
  if(el.width!==w)el.width=w;
  const x=s=>(s-clipLeft)/clipSpan*w,a=x(selectionStart),b=x(selectionEnd);
  g.fillStyle='#101319';g.fillRect(0,0,w,h);
  g.fillStyle='#8291a1';drawWave(g,w,h-33,wave,clipLeft,clipSpan);
  if(Number.isFinite(a+b)){
    g.fillStyle='#0e1016ac';g.fillRect(0,0,a,h-33);g.fillRect(b,0,w-b,h-33);
    g.fillStyle='#83efbb26';g.fillRect(a,0,b-a,h-33);
    g.fillStyle='#93f5c8';
    for(const edge of [a,b])if(edge>=0&&edge<=w){
      g.fillRect(edge-1.5,0,3,h-33);g.fillRect(clamp(edge-5,0,w-10),0,10,24);
    }
  }
  const base=clipSpan/rate*175/w,unit=10**Math.floor(Math.log10(base));
  const spacing=[1,2,5,10].find(n=>n*unit>=base)*unit;
  g.font='17px monospace';g.textAlign='left';g.fillStyle='#b8c5d3';
  for(let k=Math.ceil(clipLeft/rate/spacing);k*spacing*rate<clipLeft+clipSpan;k++){
    const left=x(k*spacing*rate);g.fillRect(left,h-33,1,7);
    if(left<w-105)g.fillText(stamp(k*spacing),left+3,h-8);
  }
  if(head!=null){g.fillStyle='#fff';g.fillRect(x(head),0,3,h-33)}
  $('clipViewport').textContent=stamp(clipLeft/rate)+' – '+stamp((clipLeft+clipSpan)/rate);
  $('clipFit').disabled=$('applyClip').disabled;
}
function endPreview(){
  cancelAnimationFrame(clipAnim);
  if(clipSource){clipSource.onended=null;clipSource.stop();clipSource=null}
  $('previewClip').textContent='▶ 试听片段';drawClip();
}
function range(a,b,write=true){
  if(clipSource)endPreview();
  selectionStart=Math.round(a);selectionEnd=Math.round(b);
  if(write){
    $('from').value=+(a/rate).toFixed(6);$('to').value=+(b/rate).toFixed(6);
  }
  const valid=Number.isFinite(a+b)&&selectionStart>=0&&selectionEnd<=song.length&&selectionEnd-selectionStart>=rate*.2;
  $('applyClip').disabled=$('previewClip').disabled=!valid;
  $('length').textContent=valid?'时长 '+((selectionEnd-selectionStart)/rate).toFixed(3)+' 秒':'请在原曲范围内选取至少 0.2 秒';
  drawClip();
}
function showClip(a,b){
  stop();endPreview();$('main').hidden=true;$('clip').hidden=false;
  $('cancelClip').hidden=!pixels;
  clipLeft=0;clipSpan=song.length;range(a,b);msg('在全曲波形上拖出片段，拖两端微调。按住 Shift 拖动可平移整段。');
}
function closeClip(){
  endPreview();$('clip').hidden=true;$('main').hidden=false;
}
$('cancelClip').onclick=()=>{closeClip();msg('已保留原片段和标注。');draw()};
$('changeClip').onclick=()=>showClip(first,last);
$('all').onclick=()=>range(0,song.length);
for(const id of ['from','to'])$(id).oninput=()=>range($('from').valueAsNumber*rate,$('to').valueAsNumber*rate,false);
$('previewClip').onclick=()=>{
  if(clipSource)return endPreview();
  clipContext??=new AudioContext();clipContext.resume();
  const src=clipSource=clipContext.createBufferSource(),gain=clipContext.createGain();
  gain.gain.value=.55;src.buffer=song;src.connect(gain);gain.connect(clipContext.destination);
  const start=clipContext.currentTime;
  src.onended=()=>{clipSource=null;endPreview()};
  src.start(start,selectionStart/rate,(selectionEnd-selectionStart)/rate);
  $('previewClip').textContent='停止试听';
  function tick(){drawClip(selectionStart+(clipContext.currentTime-start)*rate);clipAnim=requestAnimationFrame(tick)}
  tick();
};
const waveEl=$('songWave');
function clipView(left, span) {
  if (!song || !song.length) return false;
  const total = song.length;
  const minSpan = Math.min(total, rate * 0.1);
  const nextSpan = clamp(Number.isFinite(span) ? span : total, minSpan, total);
  const nextLeft = clamp(Number.isFinite(left) ? left : 0, 0, Math.max(0, total - nextSpan));
  if (clipSpan > 0 && Math.abs(nextLeft - clipLeft) < 1e-6 && Math.abs(nextSpan - clipSpan) < 1e-6) return false;
  clipLeft = nextLeft;
  clipSpan = nextSpan;
  requestClipDraw();
  return true;
}

function clipZoom(ratio, factor) {
  if (!song || !song.length || !Number.isFinite(factor) || factor <= 0) return false;
  const total = song.length;
  const minSpan = Math.min(total, rate * 0.1);
  const curSpan = clipSpan > 0 ? clamp(clipSpan, minSpan, total) : total;
  const curLeft = clamp(clipLeft, 0, Math.max(0, total - curSpan));
  const r = clamp(Number.isFinite(ratio) ? ratio : 0.5, 0, 1);
  const anchor = curLeft + curSpan * r;
  const nextSpan = clamp(curSpan * factor, minSpan, total);
  return clipView(anchor - nextSpan * r, nextSpan);
}

waveEl.addEventListener('wheel', (e) => {
  if (!song || !song.length) return;
  e.preventDefault();
  if (clipDrag) return;
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? (waveEl.clientWidth || 600) : 1;
  const dx = e.deltaX * unit;
  const dy = e.deltaY * unit;
  const total = song.length;
  const minSpan = Math.min(total, rate * 0.1);
  const curSpan = clipSpan > 0 ? clamp(clipSpan, minSpan, total) : total;
  const curLeft = clamp(clipLeft, 0, Math.max(0, total - curSpan));

  if (!e.ctrlKey && (e.shiftKey || Math.abs(dx) > Math.abs(dy))) {
    const delta = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
    if (!delta || curSpan >= total) return;
    const width = waveEl.clientWidth || waveEl.width || 1;
    clipView(curLeft + (delta / width) * curSpan, curSpan);
    return;
  }

  if (!dy) return;
  const sens = e.ctrlKey ? 0.01 : 0.0025;
  clipZoom(cursor(e), Math.exp(clamp(dy, -400, 400) * sens));
}, { passive: false });

$('clipPlus')?.addEventListener('click', () => {
  if (!clipDrag) clipZoom(0.5, 0.5);
});

$('clipMinus')?.addEventListener('click', () => {
  if (!clipDrag) clipZoom(0.5, 2);
});

$('clipFit')?.addEventListener('click', () => {
  if (clipDrag || !song || !song.length) return;
  const total = song.length;
  const a = clamp(Math.min(selectionStart, selectionEnd), 0, total);
  const b = clamp(Math.max(selectionStart, selectionEnd), 0, total);
  const sel = b - a;
  if (sel <= 0) {
    clipView(0, total);
    return;
  }
  const minSpan = Math.min(total, rate * 0.1);
  const nextSpan = clamp(sel * 1.2, minSpan, total);
  clipView((a + b - nextSpan) * 0.5, nextSpan);
});

$('clipReset')?.addEventListener('click', () => {
  if (clipDrag || !song || !song.length) return;
  clipView(0, song.length);
});
(() => {
  const EDGE = 9, RULER = 22, SCROLL_ZONE = 28, MIN_SEL = 1;
  let mode = null, startX = 0, startLeft = 0, startSpan = 0, anchor = 0;
  let selA = 0, selB = 0, lastX = 0, pid = null, raf = 0, moved = false;

  const total = () => song ? song.length : 0;
  const view = () => ({ left: clipSpan > 0 ? clipLeft : 0, span: clipSpan > 0 ? clipSpan : total() });
  const rectOf = () => waveEl.getBoundingClientRect();
  const xToSample = (clientX) => {
    const r = rectOf(), v = view();
    const t = clamp((clientX - r.left) / Math.max(1, r.width), 0, 1);
    return clamp(v.left + t * v.span, 0, total());
  };
  const sampleToX = (s) => {
    const r = rectOf(), v = view();
    return r.left + ((s - v.left) / v.span) * r.width;
  };
  const inRuler = (e) => e.clientY >= rectOf().bottom - RULER;
  const hasSel = () => selectionEnd - selectionStart >= MIN_SEL;
  const setSel = (a, b) => {
    const n = total();
    a = clamp(a, 0, n); b = clamp(b, 0, n);
    if (a > b) { const t = a; a = b; b = t; }
    range(Math.round(a), Math.round(b));
  };
  const panTo = (left) => {
    const v = view(), n = total();
    clipView(clamp(left, 0, Math.max(0, n - v.span)), v.span);
  };
  const edgeHit = (clientX) => {
    if (!hasSel()) return null;
    const xs = sampleToX(selectionStart), xe = sampleToX(selectionEnd);
    const ds = Math.abs(clientX - xs), de = Math.abs(clientX - xe);
    if (ds <= EDGE && ds <= de) return 'start';
    if (de <= EDGE) return 'end';
    return null;
  };
  const setCursor = (c) => { waveEl.style.cursor = c; };

  const hoverCursor = (e) => {
    if (inRuler(e)) return setCursor('grab');
    if (edgeHit(e.clientX)) return setCursor('ew-resize');
    if (e.shiftKey && hasSel() && e.clientX >= sampleToX(selectionStart) && e.clientX <= sampleToX(selectionEnd)) return setCursor('move');
    setCursor('crosshair');
  };

  const autoScroll = () => {
    raf = 0;
    if (!mode || mode === 'pan') return;
    const r = rectOf(), v = view(), n = total();
    let dir = 0, speed = 0;
    if (lastX < r.left + SCROLL_ZONE) { dir = -1; speed = (r.left + SCROLL_ZONE - lastX) / SCROLL_ZONE; }
    else if (lastX > r.right - SCROLL_ZONE) { dir = 1; speed = (lastX - (r.right - SCROLL_ZONE)) / SCROLL_ZONE; }
    if (dir) {
      speed = Math.min(speed, 4);
      const step = dir * v.span * 0.02 * Math.max(0.15, speed);
      const nl = clamp(v.left + step, 0, Math.max(0, n - v.span));
      if (nl !== v.left) { clipView(nl, v.span); apply(lastX); }
      raf = requestAnimationFrame(autoScroll);
    }
  };
  const kick = () => { if (!raf) raf = requestAnimationFrame(autoScroll); };

  const apply = (clientX) => {
    const s = xToSample(clientX);
    if (mode === 'create') {
      if (Math.abs(clientX - startX) > 2) moved = true;
      if (moved) setSel(anchor, s);
    } else if (mode === 'start') {
      setSel(Math.min(s, selB - MIN_SEL), selB);
    } else if (mode === 'end') {
      setSel(selA, Math.max(s, selA + MIN_SEL));
    } else if (mode === 'move') {
      const len = selB - selA, n = total();
      const delta = s - anchor;
      let a = clamp(selA + delta, 0, n - len);
      setSel(a, a + len);
    }
  };

  waveEl.onpointerdown = (e) => {
    if (mode || !song || (e.button !== 0 && e.button !== 1)) return;
    e.preventDefault();
    pid = e.pointerId;
    try { waveEl.setPointerCapture(pid); } catch (_) {}
    startX = lastX = e.clientX;
    startLeft = view().left; startSpan = view().span;
    moved = false;
    if (e.button === 1 || e.altKey || inRuler(e)) {
      mode = 'pan'; setCursor('grabbing');
    } else {
      const hit = edgeHit(e.clientX);
      selA = selectionStart; selB = selectionEnd;
      if (hit) { mode = hit; setCursor('ew-resize'); }
      else if (e.shiftKey && hasSel() && xToSample(e.clientX) >= selA && xToSample(e.clientX) <= selB) {
        mode = 'move'; anchor = xToSample(e.clientX); setCursor('move');
      } else {
        mode = 'create'; anchor = xToSample(e.clientX); setCursor('crosshair');
      }
    }
    clipDrag = mode;
  };

  waveEl.onpointermove = (e) => {
    if (!mode) return hoverCursor(e);
    if (e.pointerId !== pid) return;
    lastX = e.clientX;
    if (mode === 'pan') {
      const r = rectOf(), n = total();
      const dx = e.clientX - startX;
      const nl = clamp(startLeft - (dx / Math.max(1, r.width)) * startSpan, 0, Math.max(0, n - startSpan));
      clipView(nl, startSpan);
    } else {
      apply(e.clientX);
      kick();
    }
  };

  const finish = (e) => {
    if (!mode) return;
    if (e && e.pointerId !== undefined && e.pointerId !== pid) return;

    mode = null; clipDrag = null;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    try { if (pid !== null) waveEl.releasePointerCapture(pid); } catch (_) {}
    pid = null;
    
    if (e && e.clientX !== undefined) hoverCursor(e); else setCursor('crosshair');
  };

  waveEl.onpointerup = finish;
  waveEl.onpointercancel = finish;
  waveEl.onlostpointercapture = () => finish(null);
  waveEl.addEventListener('auxclick', (e) => e.preventDefault());
  waveEl.style.touchAction = 'none';
})();

$('applyClip').onclick=()=>{
  if(pixels&&first===selectionStart&&last===selectionEnd)return $('cancelClip').click();
  startClip(selectionStart,selectionEnd);
};
