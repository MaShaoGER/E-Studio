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
  zoomAt((p<0||p>1) ? .5 : p,factor);
}
const scope=$('scope'),overviewEl=$('overview');
let hand=null,scrub=null;
scope.addEventListener('wheel',e=>{
  e.preventDefault();
  if(drag||hand||!pixels)return;
  const scale=e.deltaMode===1?16:e.deltaMode===2?scope.clientWidth:1;
  if(!e.ctrlKey&&(e.shiftKey||Math.abs(e.deltaX)>Math.abs(e.deltaY))){
    setFollow(false);viewAt(begin()+(e.deltaX||e.deltaY)*scale*span/scope.clientWidth);
  }else zoomAt(cursor(e),Math.exp(clamp(e.deltaY*scale*(e.ctrlKey ? .012 : .0035),-1,1)));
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
  scope.setPointerCapture(e.pointerId);drag={t,x:e.clientX,hz:frequency(e),begin:begin()};
};
scope.onpointermove=e=>{
  if(hand?.scrub){pos=begin()+cursor(e)*span;paint();return}
  if(hand){
    const dx=e.clientX-hand.x;
    if(Math.abs(dx)>2)hand.moved=true;
    if(hand.moved){setFollow(false);viewAt(hand.start-dx*span/scope.clientWidth)}
    return;
  }
  if(!drag){scope.style.cursor=e.altKey||e.offsetY>=scope.clientHeight-22?'grab':'crosshair';return}
  if(Math.abs(drag.x-e.clientX)<4)return;
  if(playing)stop();
  drag.moved=true;
  const t=drag.begin+cursor(e)*span,l=Math.min(t,drag.t),r=Math.max(t,drag.t);
  const f=frequency(e);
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
