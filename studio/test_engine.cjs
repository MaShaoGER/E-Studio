// Regression test with the same reference PCM used for the browser demo.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const pcm=execFileSync('python3',['-c',`
import soundfile as sf,sys
x,r=sf.read("EmoCosine,mami - Star Ride (feat. mami).mp3",dtype="float32")
assert r==44100
sys.stdout.buffer.write(x.mean(axis=1).tobytes())
`],{maxBuffer:64*1024*1024});
const sandbox={postMessage(){}};
vm.runInNewContext(fs.readFileSync(__dirname+'/engine.js','utf8'),sandbox);
const {bands}=sandbox.analyze(new Float32Array(pcm.buffer,pcm.byteOffset,pcm.length/4),44100);
function local(template,mode,start,end){
  const [l,r,k]=template.map(v=>Math.round(v*400));
  assert.equal(sandbox.chooseMode(bands,l,r,'auto'),mode);
  const time=sandbox.match(bands,l,r,k,mode).filter(p=>p.v>=.65&&p.body>=.35)
    .map(p=>p.i/400).filter(t=>t>start&&t<end).sort((a,b)=>a-b);
  return time;
}
const low=local([11.1225,11.2825,11.1475],'pulse',10.17,12.35);
assert.equal(low.length,13);
assert(low.includes(11.1475));
assert(low.slice(1).every((v,i)=>Math.abs(v-low[i]-.158)<.01));
const kick=local([92.245,92.375,92.27],'kick',92.1,112.1);
assert(kick.includes(92.27));
console.log('Low pulse and kick regression passed');
const roll=sandbox.rollPeaks(sandbox.transientEnvelope(new Float32Array(pcm.buffer,pcm.byteOffset,pcm.length/4),44100),10372,10404,10382);
const selected=[];
for(const p of roll){
  if(p.v>=.55&&p.body>=.35&&!selected.some(i=>Math.abs(i-p.i)<20))selected.push(p.i);
}
const fast=selected.filter(i=>i>=27.69*400&&i<29.12*400).sort((a,b)=>a-b);
assert.equal(fast.length,19);
assert(fast.slice(1).every((v,i)=>Math.abs(v-fast[i]-31.58)<2));
assert(!selected.some(i=>i>29.13*400&&i<29.4*400));
console.log('Fast roll and pause regression passed');
