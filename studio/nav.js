function viewAt(left,size=span){
  span=clamp(size,.1,duration);
  center=clamp(left,0,duration-span)+span/2;
  draw();
}
function setFollow(v){
  follow=v;$('follow').setAttribute('aria-pressed',String(v));
}
$('follow').onclick=()=>{setFollow(!follow);if(follow)viewAt(current()-span*.35)};
function zoomAt(r,factor){
  const anchor=begin()+span*r,size=clamp(span*factor,.1,duration);
  viewAt(anchor-r*size,size);
  if(current()<begin()||current()>begin()+span)setFollow(false);
}
function zoomButton(factor){
  const p=(current()-begin())/span;
  zoomAt((p<0||p>1)?.5:p,factor);
}
const scope=$('scope'),overviewEl=$('overview');
let hand=null,scrub=null;
function hitSelectionHandle(e){
  if(!pixels||e.shiftKey)return null;
  const box=scope.getBoundingClientRect(),plotH=Math.max(1,box.height-22);
  const xPx=e.clientX-box.left,yPx=e.clientY-box.top;
  if(yPx>plotH)return null;
  const [a,b,c]=values().map(i=>i/step);
  if(!(b>a))return null;
  const xL=(a-begin())/span*box.width,xR=(b-begin())/span*box.width,xP=(c-begin())/span*box.width;
  const [lo,hi]=limited()?hz():[30,viewMaxHz()];
  const yTop=hzToY(hi,plotH),yBot=hzToY(lo,plotH),EDGE=6;
  if(yPx>=yTop-EDGE&&yPx<=yBot+EDGE){
    if(Math.abs(xPx-xP)<=EDGE)return 'pivot';
    if(Math.abs(xPx-xL)<=EDGE)return 'left';
    if(Math.abs(xPx-xR)<=EDGE)return 'right';
  }
  if(limited()&&xPx>=xL-EDGE&&xPx<=xR+EDGE){
    if(Math.abs(yPx-yTop)<=EDGE)return 'hi';
    if(Math.abs(yPx-yBot)<=EDGE)return 'lo';
  }
  return null;
}
scope.addEventListener('wheel',e=>{
  e.preventDefault();
  if(drag||hand||!pixels)return;
  const scale=e.deltaMode===1?16:e.deltaMode===2?scope.clientWidth:1;
  if(!e.ctrlKey&&(e.shiftKey||Math.abs(e.deltaX)>Math.abs(e.deltaY))){
    setFollow(false);viewAt(begin()+(e.deltaX||e.deltaY)*scale*span/scope.clientWidth);
  }else zoomAt(cursor(e),Math.exp(clamp(e.deltaY*scale*(e.ctrlKey?.012:.0035),-1,1)));
},{passive:false});
scope.ondblclick=e=>{if(e.offsetY>=scope.clientHeight-22)viewAt(0,duration)};
scope.onpointerdown=e=>{
  if(drag||hand||e.button>1)return;
  const t=begin()+cursor(e)*span;
  if(e.button===1||e.altKey||e.offsetY>=scope.clientHeight-22){
    e.preventDefault();hand={x:e.clientX,start:begin(),t};scope.setPointerCapture(e.pointerId);
    scope.style.cursor='grabbing';return;
  }
  if(!e.shiftKey&&Math.abs(t-current())*scope.clientWidth/span<5){
    hand={scrub:true,resume:playing&&!excerpt,t};stop();scope.setPointerCapture(e.pointerId);
    scope.style.cursor='ew-resize';return;
  }
  if(e.shiftKey){$('pivot').value=(Math.round(t*step)/step+first/rate).toFixed(6);dirty();return}
  const handle=hitSelectionHandle(e);
  if(handle){
    const [a,b,c]=values().map(i=>i/step),[lo,hi]=hz();
    scope.setPointerCapture(e.pointerId);
    drag={mode:handle,t,x:e.clientX,y:e.clientY,a,b,c,lo,hi,begin:begin()};
    scope.style.cursor=handle==='pivot'?'col-resize':(handle==='lo'||handle==='hi')?'ns-resize':'ew-resize';
    return;
  }
  scope.setPointerCapture(e.pointerId);drag={mode:'create',t,x:e.clientX,hz:frequency(e),begin:begin()};
};
scope.onpointermove=e=>{
  if(hand?.scrub){pos=begin()+cursor(e)*span;paint();return}
  if(hand){
    const dx=e.clientX-hand.x;
    if(Math.abs(dx)>2)hand.moved=true;
    if(hand.moved){setFollow(false);viewAt(hand.start-dx*span/scope.clientWidth)}
    return;
  }
  if(!drag){
    if(e.altKey||e.offsetY>=scope.clientHeight-22){scope.style.cursor='grab';return}
    const h=hitSelectionHandle(e);
    scope.style.cursor=h==='pivot'?'col-resize':(h==='lo'||h==='hi')?'ns-resize':h?'ew-resize':'crosshair';
    return;
  }
  if(drag.mode==='create'&&Math.abs(drag.x-e.clientX)<4)return;
  if(drag.mode!=='create'&&Math.abs(drag.x-e.clientX)<2&&Math.abs(drag.y-e.clientY)<2)return;
  if(playing)stop();
  drag.moved=true;
  const t=clamp(drag.begin+cursor(e)*span,0,duration);
  if(drag.mode==='pivot'){
    setSelection(drag.a,drag.b,clamp(t,drag.a,Math.max(drag.a,drag.b-1/step)));
    return;
  }
  if(drag.mode==='left'){
    const a=clamp(t,Math.max(0,drag.b-.5),drag.b-.05);
    setSelection(a,drag.b,clamp(drag.c,a,drag.b-1/step));
    return;
  }
  if(drag.mode==='right'){
    const b=clamp(t,drag.a+.05,Math.min(duration,drag.a+.5));
    setSelection(drag.a,b,clamp(drag.c,drag.a,b-1/step));
    return;
  }
  if(drag.mode==='hi'||drag.mode==='lo'){
    const f=frequency(e),maxHz=viewMaxHz();
    if(drag.mode==='hi')$('hi').value=clamp(f,drag.lo+15,maxHz);
    else $('lo').value=clamp(f,30,drag.hi-15);
    useBand();dirty();
    return;
  }
  const l=Math.min(t,drag.t),r=Math.max(t,drag.t),f=frequency(e);
  if(Math.abs(f-drag.hz)>=15){
    useBand();$('lo').value=Math.min(f,drag.hz);$('hi').value=Math.max(f,drag.hz);
  }
  setSelection(l,r,l+.025);
};
scope.onpointerup=e=>{
  const g=hand||drag;hand=drag=null;scope.style.cursor='';
  if(g?.scrub){pos=begin()+cursor(e)*span;if(g.resume)play();paint();return}
  if(g&&!g.moved)seek(g.t,false);
};
scope.onpointercancel=()=>{hand=drag=null;scope.style.cursor=''};
overviewEl.onpointerdown=e=>{
  if(e.button!==0)return;
  const t=cursor(e)*duration;
  scrub={x:e.clientX,t,start:begin(),inView:t>=begin()&&t<=begin()+span};
  overviewEl.setPointerCapture(e.pointerId);
};
overviewEl.onpointermove=e=>{
  if(!scrub)return;
  if(Math.abs(e.clientX-scrub.x)>2)scrub.moved=true;
  if(!scrub.moved)return;
  setFollow(false);
  const t=cursor(e)*duration;
  viewAt(scrub.inView?scrub.start+t-scrub.t:t-span/2);
};
overviewEl.onpointerup=()=>{
  if(scrub&&!scrub.moved){setFollow(true);seek(scrub.t)}
  scrub=null;
};
overviewEl.onpointercancel=()=>scrub=null;
$('zoomIn').onclick=()=>zoomButton(.65);
$('zoomOut').onclick=()=>zoomButton(1/.65);
$('fit').onclick=()=>viewAt(0,duration);
