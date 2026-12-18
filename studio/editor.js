// Time keys are integer samples in the original recording. Undo stores immutable
// references, so a drag or a batch delete always costs a single history entry.
let sourceFPS=0,sourceOffset=0,editing=false,analysisRange=null,rangeTool=false;
let selected=new Set(),past=[],future=[],pendingSearch=null;
const sampleAt=t=>first+Math.round(t*rate);
const sampleOf=p=>sampleAt(p.t);
const selectedPoints=()=>points.filter(p=>selected.has(sampleOf(p)));
function selectionUI(){
  const picked=selectedPoints();
  selected=new Set(picked.map(sampleOf));
  $('deleteSelected').textContent='删除所选 '+picked.length;
  $('deleteSelected').disabled=!picked.length;
  $('allPoints').disabled=$('clearPoints').disabled=!points.length;
  $('pointFields').hidden=false;
  $('pointFields').style.visibility=picked.length===1?'visible':'hidden';
  $('earlier').textContent=sourceFPS?'−1 帧':'−2.5 ms';
  $('later').textContent=sourceFPS?'+1 帧':'+2.5 ms';
  if(picked.length===1){
    const t=picked[0].t;
    $('pointTime').value=(first/rate+t).toFixed(6);
    $('pointFrame').textContent=sourceFPS?'原合成 '+Math.round((sourceOffset+t)*sourceFPS)+' 帧':'';
  }
  for(const [id,label,list] of [['undo','撤销',past],['redo','重做',future]]){
    $(id).disabled=!list.length;
    $(id).textContent=label+(list.length?' '+list[list.length-1].label:'');
  }
  draw();
}
function tool(edit){
  editing=edit;
  $('editMode').setAttribute('aria-pressed',String(edit));
  $('analysisMode').setAttribute('aria-pressed',String(!edit));
  $('pointTools').hidden=!edit;
  $('rangeTools').hidden=edit;
  selected.clear();selectionUI();
}
function showRange(bounds){
  analysisRange=bounds;
  $('rangeInfo').textContent=bounds?bounds.map(t=>(t+first/rate).toFixed(3)).join(' – ')+' s':'全片';
  $('resetRange').hidden=!bounds;
  draw();
}
function snapshot(label,searchState=false){
  return {label,edits:historyEdits,selected:[...selected],stem:activeStem,
    result:searchState?{peaks,template,activeMode,requestedMode,savedHz,negatives,range:analysisRange}:null};
}
function remember(state){
  past.push(state);
  if(past.length>80)past.shift();
  future=[];
}
function applyEdits(){
  edited=historyEdits.filter(e=>e.sample>=first&&e.sample<last).map(e=>({...e,t:(e.sample-first)/rate}));
  saveDraft();filter();
}
function historyStep(redo){
  const from=redo?future:past,to=redo?past:future;
  if(!from.length)return;
  const state=from.pop();
  to.push(snapshot(state.label,!!state.result));
  job++;pendingSearch=null;$('search').disabled=false;
  if(state.result){
    ({peaks,template,activeMode,requestedMode,savedHz,negatives}=state.result);
    showRange(state.result.range);
    updateNegUI();
    if(template){
      $('mode').value=requestedMode;
      if(savedHz){$('lo').value=savedHz[0];$('hi').value=savedHz[1]}
      setSelection(...template.map(i=>i/step));
    }
    resultsByStem.delete(activeStem);
    if(template)resultsByStem.set(activeStem,{key:searchKey(),peaks,template,activeMode,requestedMode,savedHz});
    refreshMode();
  }
  historyEdits=state.edits;selected=new Set(state.selected);
  applyEdits();msg((redo?'已重做':'已撤销')+state.label);
}
function commitEdit(label,removed,at){
  const events=removed.map(p=>({sample:sampleOf(p),add:false,stem:p.manual?null:activeStem}));
  if(at!=null)events.push({sample:at,add:true});
  if(!events.length)return;
  remember(snapshot(label));
  const group=++editId;
  historyEdits=historyEdits.concat(events.map(e=>({...e,uid:++editId,group})));
  selected=new Set(editing&&at!=null?[at]:[]);
  applyEdits();msg('已'+label);
}
function movePoint(p,t){
  if(!p||!Number.isFinite(t))return;
  const sample=sampleAt(t);
  if(sample<first||sample>=last){selectionUI();return msg('超出片段范围。')}
  if(sample===sampleOf(p))return;
  if(points.some(q=>q!==p&&Math.abs(sampleOf(q)-sample)<rate*.001)){
    selectionUI();return msg('这里已有卡点。');
  }
  commitEdit('移动卡点',[p],sample);
}
function pickAll(){selected=new Set(points.map(sampleOf));selectionUI()}
function removeSelected(){
  const list=selectedPoints();
  if(list.length)commitEdit('删除 '+list.length+' 点',list);
}
function resetEditor(){
  past=[];future=[];pendingSearch=null;
  rangeTool=false;$('rangeTool').setAttribute('aria-pressed','false');
  showRange(null);tool(false);
  // Imported and restored drafts can still be undone as whole transactions.
  let end=historyEdits.length;
  while(end&&past.length<80){
    let start=end-1;
    const group=historyEdits[start].group;
    while(start>0&&group&&historyEdits[start-1].group===group)start--;
    if(historyEdits.slice(start,end).some(e=>e.sample>=first&&e.sample<last)){
      past.unshift({...snapshot('修正'),edits:historyEdits.slice(0,start).concat(historyEdits.slice(end).filter(e=>e.sample<first||e.sample>=last))});
    }
    end=start;
  }
}
$('analysisMode').onclick=()=>tool(false);
$('editMode').onclick=()=>tool(true);
$('allPoints').onclick=pickAll;
$('deleteSelected').onclick=removeSelected;
$('clearPoints').onclick=()=>{if(confirm('清空当前 '+points.length+' 个卡点？可撤销。'))commitEdit('清空卡点',points)};
$('pointTime').onchange=()=>movePoint(selectedPoints()[0],$('pointTime').valueAsNumber-first/rate);
$('pointTime').onkeydown=e=>{if(e.key==='Enter')e.target.blur()};
for(const [id,sign] of [['earlier',-1],['later',1]])$(id).onclick=()=>{
  const p=selectedPoints()[0];if(p)movePoint(p,p.t+sign/(sourceFPS||step));
};
$('rangeTool').onclick=()=>{
  rangeTool=!rangeTool;$('rangeTool').setAttribute('aria-pressed',String(rangeTool));
  msg(rangeTool?'拖出要搜索的区间，黄框样本会保留。':'拖动取样，超过 500 ms 自动设为搜索范围。');
};
$('resetRange').onclick=()=>{showRange(null);dirty()};
$('undo').onclick=()=>historyStep(false);
$('redo').onclick=()=>historyStep(true);
function editorKey(e){
  const cmd=e.ctrlKey||e.metaKey;
  if(cmd&&e.code==='KeyZ')historyStep(e.shiftKey);
  else if(cmd&&e.code==='KeyY')historyStep(true);
  else if(editing&&cmd&&e.code==='KeyA')pickAll();
  else if(editing&&e.key==='Delete')removeSelected();
  else if(e.key==='Escape'){cancelGesture();selected.clear();selectionUI()}
  else return false;
  e.preventDefault();e.stopPropagation();return true;
}
