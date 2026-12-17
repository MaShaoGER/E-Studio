// Worker. Convert the decoded mono mix to 4 kHz with a windowed-sinc low pass.
function downsample(x,rate) {
  const ratio=rate/4000, r=Math.ceil(ratio*8), y=new Float32Array(Math.ceil(x.length/ratio));
  const kernels=Array.from({length:161},(_,p)=>{
    const h=new Float64Array(2*r+1);
    let sum=0;
    for(let i=-r;i<=r;i++){
      const t=(i-p/160)/ratio;
      h[i+r]=(t===0?1:Math.sin(Math.PI*t)/(Math.PI*t))*(.5+.5*Math.cos(Math.PI*t/8));
      sum+=h[i+r];
    }
    return h.map(v=>v/sum);
  });
  for(let j=0;j<y.length;j++){
    const u=j*ratio,k=Math.floor(u),h=kernels[Math.round((u-k)*160)];
    let sum=0;
    for(let i=Math.max(0,k-r);i<=Math.min(x.length-1,k+r);i++)sum+=x[i]*h[i-k+r];
    y[j]=sum;
  }
  return y;
}
function analyze(x,sr){
  const y=downsample(x,sr), n=Math.ceil(y.length/10)+1;
  // Evaluate only the 512-point DFT bins in [30,300) Hz. Periodic 45 ms Hann.
  const basis=Array.from({length:35},(_,b)=>{
    const c=new Float64Array(180),s=c.slice();
    for(let i=0;i<180;i++){
      const w=.5-.5*Math.cos(2*Math.PI*i/180),a=2*Math.PI*i*(b+4)/512;
      c[i]=w*Math.cos(a);s[i]=w*Math.sin(a);
    }
    return [c,s];
  });
  const bands=[0,1,2].map(()=>new Float32Array(n)), spec=new Float32Array(n*35);
  const pad=new Float32Array(y.length+200);pad.set(y,90);
  let top=0;
  for(let j=0;j<n;j++){
    for(let b=0;b<35;b++){
      const [c,s]=basis[b];
      let a=0,d=0;
      for(let i=0;i<180;i++){const v=pad[j*10+i];a+=v*c[i];d+=v*s[i]}
      const power=a*a+d*d;
      bands[b<7?0:b<18?1:2][j]+=power;
      spec[j*35+b]=power;top=Math.max(top,power);
    }
    if(j%8000===0)postMessage({progress:Math.round(100*j/n)});
  }
  for(const band of bands){
    const sorted=band.slice().sort(),v=Math.max(1e-14,sorted[Math.floor(.99*(n-1))]);
    for(let i=0;i<n;i++)band[i]=Math.min(1.3,Math.sqrt(band[i]/v));
  }
  const pixels=new Uint8Array(spec.length);
  for(let i=0;i<spec.length;i++)pixels[i]=Math.max(0,255+56*Math.log10(spec[i]/(top||1)+1e-12));
  return {bands,pixels,spec};
}
function chooseMode(bands,left,right,mode){
  if(mode && mode!=='auto')return mode;
  const peak=bands.map(b=>Math.max(...b.subarray(left,right)));
  return peak[0]>1.3*peak[1] && peak[1]<.42 ? 'pulse':'kick';
}
function match(bands,left,right,pivot,mode='kick'){
  const pulse=mode==='pulse';
  const inputs=pulse?[bands[0]]:bands;
  const n=bands[0].length,w=right-left;
  const ref=inputs.map(b=>{
    const z=b.slice(left,right),mean=z.reduce((a,b)=>a+b,0)/w;
    return z.map(v=>v-mean);
  });
  const energy=ref.reduce((a,z)=>a+z.reduce((s,v)=>s+v*v,0),0);
  if(energy<1e-6)throw Error('选区变化太小，请换一声更清楚的低频冲击。');
  const scores=new Float32Array(n);
  for(let i=0;i+w<=n;i++){
    let dot=0,e=0;
    for(let b=0;b<inputs.length;b++){
      let sum=0,sq=0;
      const x=inputs[b],r=ref[b];
      for(let j=0;j<w;j++){const v=x[i+j];dot+=v*r[j];sum+=v;sq+=v*v}
      e+=Math.max(0,sq-sum*sum/w);
    }
    scores[i+pivot-left]=Math.min(1,dot/(Math.sqrt(e*energy)+1e-9));
  }
  const peaks=[];
  const sample=bands[0].subarray(left,right);
  const strength=Math.max(...sample), contrast=strength-Math.min(...sample);
  if(pulse && contrast<.015)throw Error('低音起伏太小，请框住一轮明显的强弱变化。');
  for(let i=1;i<n-1;i++){
    const v=scores[i];
    if(v>=.2&&v>scores[i-1]&&v>=scores[i+1]){
      let body=0;
      if(pulse){
        // Measure the same time span as the template, independent of anchor position.
        const start=i-pivot+left;
        let lo=Infinity,hi=0,mid=0;
        for(let j=start;j<start+w;j++){
          lo=Math.min(lo,bands[0][j]);hi=Math.max(hi,bands[0][j]);
          mid=Math.max(mid,bands[1][j]);
        }
        // Reject steady notes and sweeps that happen to have a similar bass tail.
        if(hi-lo<Math.max(.012,.22*contrast)||mid>Math.max(.42,hi*.85))continue;
        body=hi/strength;
      }else for(let j=i+5;j<Math.min(i+21,n);j++)body=Math.max(body,bands[1][j]);
      peaks.push({i,v,body});
    }
  }
  return peaks.sort((a,b)=>b.v-a.v);
}
// Short, treble-weighted attacks. No beat grid or inferred hits.
function transientEnvelope(x,sr){
  const out=new Float32Array(Math.ceil(x.length*400/sr));
  const half=Math.round(.0025*sr);
  for(let i=0;i<out.length;i++){
    const c=Math.round(i*sr/400);
    let power=0;
    for(let j=Math.max(1,c-half);j<Math.min(x.length,c+half);j++){
      const diff=x[j]-x[j-1];power+=diff*diff;
    }
    out[i]=Math.sqrt(power/(2*half));
  }
  return out;
}
function rollPeaks(env,left,right,pivot){
  const rise=env.map((v,i)=>i<6?0:Math.max(0,v-Math.min(...env.subarray(i-6,i-1))));
  let ref=left;
  for(let i=left;i<right;i++)if(rise[i]>rise[ref])ref=i;
  if(!(rise[ref]>.00001))throw Error('请重新框选一声清楚的连击。');
  const peaks=[];
  for(let j=6;j<env.length-1;j++){
    if(rise[j]<=rise[j-1]||rise[j]<rise[j+1])continue;
    const i=j+pivot-ref;
    if(i<0||i>=env.length)continue;
    const body=env[j]/env[ref];
    const v=Math.sqrt(Math.min(1,body)*Math.min(1,rise[j]/rise[ref]));
    if(v>=.2)peaks.push({i,v,body});
  }
  return peaks.sort((a,b)=>b.v-a.v);
}
// One envelope per rectangle. Only bins inside the selected band contribute.
function bandMatch(spec,left,right,pivot,lo,hi){
  if(!(lo>=30 && hi<=300 && hi-lo>=15))throw Error('请在 30–300 Hz 内框选至少 15 Hz。');
  const n=spec.length/35,w=right-left,env=new Float64Array(n);
  const first=Math.ceil(lo*512/4000)-4,last=Math.floor(hi*512/4000)-4;
  for(let i=0;i<n;i++){
    let e=0;
    for(let j=first;j<=last;j++)e+=spec[i*35+j];
    env[i]=Math.sqrt(e);
  }
  const ref=env.slice(left,right),top=Math.max(...ref),mean=ref.reduce((a,b)=>a+b,0)/w;
  if(top<1e-5||top-Math.min(...ref)<top*.06)throw Error('选区内的起伏不明显，请包含一次起音或衰减。');
  for(let j=0;j<w;j++)ref[j]-=mean;
  const power=ref.reduce((a,b)=>a+b*b,0);
  const scores=new Float32Array(n),strength=new Float32Array(n);
  for(let i=0;i+w<=n;i++){
    let sum=0,sq=0,dot=0,max=0;
    for(let j=0;j<w;j++){
      const a=env[i+j];
      sum+=a;sq+=a*a;dot+=a*ref[j];max=Math.max(max,a);
    }
    const e=sq-sum*sum/w;
    if(e<.0225*power)continue;
    const k=i+pivot-left;
    scores[k]=Math.min(1,dot/Math.sqrt(power*e));strength[k]=max/top;
  }
  const peaks=[];
  for(let i=0;i<n;i++){
    const v=scores[i];
    if(v>=.2&&v>(scores[i-1]||0)&&v>=(scores[i+1]||0))peaks.push({i,v,body:strength[i]});
  }
  return peaks.sort((a,b)=>b.v-a.v);
}
let bands,transients,spectrum;
onmessage=({data})=>{
  try{
    if(data.x){
      transients=transientEnvelope(data.x,data.sr);
      const result=analyze(data.x,data.sr);bands=result.bands;spectrum=result.spec;
      postMessage({pixels:result.pixels},[result.pixels.buffer]);
    }else{
      const [left,right,pivot]=data.selection;
      const mode=chooseMode(bands,left,right,data.mode);
      const peaks=mode==='band'?bandMatch(spectrum,left,right,pivot,...data.hz):mode==='roll'?rollPeaks(transients,left,right,pivot):match(bands,left,right,pivot,mode);
      postMessage({peaks,mode,id:data.id});
    }
  }catch(e){postMessage({error:e.message,id:data.id})}
};
