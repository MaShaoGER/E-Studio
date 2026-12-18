const fs=require('node:fs'),assert=require('node:assert/strict'),{test}=require('node:test');
const bridge=fs.readFileSync(__dirname+'/bridge.jsx','utf8').replace('// @MARKERS@',fs.readFileSync(__dirname+'/markers.jsx','utf8'));
class CompItem{
  constructor(id){
    Object.assign(this,{id,name:'comp',selectedLayers:[],workAreaStart:2,workAreaDuration:8,
      frameDuration:1/30,frameRate:30,numLayers:0,duration:300,openInViewer(){}});
  }
}
class MarkerValue{
  constructor(comment){this.comment=comment}
  setParameters(params){this.params=params}
  getParameters(){return this.params}
}
function target(comp,id){
  const keys=[];
  const marker={get numKeys(){return keys.length},keyTime(i){return keys[i-1].t},keyValue(i){return keys[i-1].v},
    addKey(t){return keys.push({t})},setValueAtKey(i,v){keys[i-1].v=v}};
  return {marker,id,index:id,name:'text',hasAudio:false,containingComp:comp,inPoint:0,outPoint:300};
}
test('capture without selection, retarget, recheck frame plan and export to another comp',()=>{
  const a=new CompItem(1),b=new CompItem(2),project={activeItem:a,file:{fsName:'music.aep'}};
  const app={project,beginUndoGroup(){},endUndoGroup(){}},$={global:{}};
  new Function('$','CompItem','app','File','Folder','MarkerValue','esRender',bridge)($,CompItem,app,class {},{temp:{}},MarkerValue,()=>({fsName:'tmp.wav'}));
  const call=$.global.eStudioAE;
  const fields=call('capture').split('|');
  assert.equal(fields[0],'ok');
  const invoke=method=>decodeURIComponent(call(method,fields[1],[1],+fields[5],+fields[6]));
  a.workAreaStart=12;a.workAreaDuration=220;
  const first=target(a,1),second=target(a,2);
  a.selectedLayers=[first];
  assert.match(invoke('preview'),/^ok\|1/);
  a.selectedLayers=[second];
  assert.match(invoke('write'),/重新预检/);
  assert.equal(second.marker.numKeys,0);
  project.activeItem=b;
  b.frameDuration=1/25;b.frameRate=25;
  const other=target(b,3);b.selectedLayers=[other];
  assert.match(invoke('preview'),/^ok\|1/);
  b.numLayers=3;b.workAreaStart=10;
  assert.match(invoke('write'),/^ok\|1/);
  assert.equal(other.marker.keyTime(1),3);
  assert.match(invoke('preview'),/^ok\|0\|1/);
});

test('custom marker comment invalidates preview when changed and writes custom text',()=>{
  const a=new CompItem(1),project={activeItem:a,file:{fsName:'music.aep'}};
  const app={project,beginUndoGroup(){},endUndoGroup(){}},$={global:{}};
  new Function('$','CompItem','app','File','Folder','MarkerValue','esRender',bridge)($,CompItem,app,class {},{temp:{}},MarkerValue,()=>({fsName:'tmp.wav'}));
  const call=$.global.eStudioAE;
  const fields=call('capture').split('|');
  const layer=target(a,1);a.selectedLayers=[layer];
  assert.match(decodeURIComponent(call('preview',fields[1],[1],+fields[5],+fields[6],'鼓点')),/^ok\|1/);
  assert.match(decodeURIComponent(call('write',fields[1],[1],+fields[5],+fields[6],'')),/重新预检/);
  assert.match(decodeURIComponent(call('preview',fields[1],[1],+fields[5],+fields[6],'')),/^ok\|1/);
  assert.match(decodeURIComponent(call('write',fields[1],[1],+fields[5],+fields[6],'')),/^ok\|1/);
  assert.equal(layer.marker.keyValue(1).comment,'');
});
