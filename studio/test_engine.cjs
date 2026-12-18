// Pure JS regression test for studio/engine.js without Python dependencies.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const path=require('node:path');

const sandbox={postMessage(){}};
vm.runInNewContext(fs.readFileSync(__dirname+'/engine.js','utf8'),sandbox);

// 1. Synthetic kick + low-pulse + fast-roll benchmarks (zero external media required)
(function syntheticRegression(){
  const sr=44100, step=400;
  // Kick sweep (140 -> 50 Hz) + steady bass distraction
  const kickDur=4, kickPcm=new Float32Array(kickDur*sr);
  const kickHits=[0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5];
  for(const t of kickHits){
    const c=Math.round(t*sr), len=Math.round(0.11*sr);
    for(let i=0;i<len && c+i<kickPcm.length;i++){
      const u=i/sr, env=Math.exp(-u*28)*Math.min(1,u/0.002);
      const phase=2*Math.PI*(50*u + (90/(22))*(1-Math.exp(-22*u)));
      kickPcm[c+i]+=0.8*env*Math.sin(phase);
    }
  }
  const {bands:kickBands}=sandbox.analyze(kickPcm,sr);
  const [kl,kr,kk]=[0.47,0.60,0.50].map(v=>Math.round(v*step));
  const kickMode=sandbox.chooseMode(kickBands,kl,kr,'auto');
  assert.equal(kickMode,'kick');
  const kickRes=sandbox.match(kickBands,kl,kr,kk,kickMode).filter(p=>p.v>=0.65&&p.body>=0.35);
  const pickedKick=[];
  for(const p of kickRes)if(!pickedKick.some(x=>Math.abs(x-p.i)<32))pickedKick.push(p.i);
  pickedKick.sort((a,b)=>a-b);
  assert.equal(pickedKick.length,kickHits.length);
  kickHits.forEach((t,i)=>assert(Math.abs(pickedKick[i]/step-t)<=0.01));

  // Low pulse (30-85 Hz) with a separate 130 Hz hit elsewhere so band 1 normalizes realistically
  const pulsePcm=new Float32Array(4*sr);
  const pulseHits=[0.4, 0.9, 1.4, 1.9, 2.4, 2.9, 3.4];
  for(const t of pulseHits){
    const c=Math.round(t*sr), half=Math.round(0.08*sr);
    for(let o=-half;o<=half;o++){
      const env=0.5+0.5*Math.cos(Math.PI*o/half);
      pulsePcm[c+o]+=0.7*env*Math.cos(2*Math.PI*55*o/sr);
    }
  }
  {
    const c=Math.round(3.75*sr), half=Math.round(0.05*sr);
    for(let o=-half;o<=half;o++)pulsePcm[c+o]+=0.8*(0.5+0.5*Math.cos(Math.PI*o/half))*Math.cos(2*Math.PI*130*o/sr);
  }
  const {bands:pulseBands}=sandbox.analyze(pulsePcm,sr);
  const [pl,pr,pk]=[0.31,0.48,0.40].map(v=>Math.round(v*step));
  assert.equal(sandbox.chooseMode(pulseBands,pl,pr,'auto'),'pulse');
  const pulseRes=sandbox.match(pulseBands,pl,pr,pk,'pulse').filter(p=>p.v>=0.65&&p.body>=0.35);
  const pickedPulse=[];
  for(const p of pulseRes)if(!pickedPulse.some(x=>Math.abs(x-p.i)<32))pickedPulse.push(p.i);
  pickedPulse.sort((a,b)=>a-b);
  assert.equal(pickedPulse.length,pulseHits.length);

  // Fast roll (125 ms spacing = 8 Hz bursts)
  const rollPcm=new Float32Array(3*sr);
  const rollHits=[];
  for(let t=0.4;t<1.95;t+=0.125)rollHits.push(t);
  for(const t of rollHits){
    const c=Math.round(t*sr), len=Math.round(0.04*sr);
    for(let i=0;i<len && c+i<rollPcm.length;i++){
      const u=i/sr, env=Math.exp(-u*90)*Math.min(1,u/0.001);
      rollPcm[c+i]+=0.7*env*(Math.sin(2*Math.PI*2800*u)+0.6*Math.sin(2*Math.PI*5200*u));
    }
  }
  const rollRes=sandbox.rollPeaks(sandbox.transientEnvelope(rollPcm,sr),Math.round(0.38*step),Math.round(0.46*step),Math.round(0.40*step));
  const pickedRoll=[];
  for(const p of rollRes)if(p.v>=0.55&&p.body>=0.35&&!pickedRoll.some(x=>Math.abs(x-p.i)<20))pickedRoll.push(p.i);
  assert.equal(pickedRoll.length,rollHits.length);
  console.log('Synthetic kick, low pulse and fast roll regression passed');
})();

// 2. Optional Star Ride reference regression when local audio + soundfile exist
const songPath=path.resolve(__dirname,'..','EmoCosine,mami - Star Ride (feat. mami).mp3');
if(!fs.existsSync(songPath)){
  console.log('Star Ride mp3 not present; skipped optional track regression.');
  process.exit(0);
}
let pcm;
try{
  pcm=execFileSync('python3',['-c',`
import soundfile as sf,sys
x,r=sf.read(sys.argv[1],dtype="float32")
assert r==44100
sys.stdout.buffer.write(x.mean(axis=1).tobytes())
`,songPath],{maxBuffer:64*1024*1024,stdio:['ignore','pipe','ignore']});
}catch(_){
  console.log('Python soundfile unavailable; skipped optional Star Ride regression.');
  process.exit(0);
}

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
