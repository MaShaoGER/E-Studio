// Worker. Dual-resolution stereo-safe spectrogram (30–300 Hz fine + 300–12k Hz log)
// via Radix-2 FFT, plus 2D sub-band template matching.
function asChannels(x){
  return Array.isArray(x)?x:[x];
}

function makeFFT(n){
  const half=n>>1,bits=Math.round(Math.log2(n));
  const rev=new Uint16Array(n);
  for(let i=0;i<n;i++){
    let r=0,v=i;
    for(let b=0;b<bits;b++){r=(r<<1)|(v&1);v>>=1}
    rev[i]=r;
  }
  const cos=new Float64Array(half),sin=new Float64Array(half);
  for(let i=0;i<half;i++){
    const a=-2*Math.PI*i/n;
    cos[i]=Math.cos(a);sin[i]=Math.sin(a);
  }
  const re=new Float64Array(n),im=new Float64Array(n),pow=new Float64Array(half+1),pow2=new Float64Array(half+1);
  return {
    re,im,pow,pow2,
    transform(){
      for(let i=0;i<n;i++){
        const j=rev[i];
        if(i<j){
          let t=re[i];re[i]=re[j];re[j]=t;
          t=im[i];im[i]=im[j];im[j]=t;
        }
      }
      for(let size=2;size<=n;size<<=1){
        const h=size>>1,step=n/size;
        for(let i=0;i<n;i+=size){
          for(let k=0,tw=0;k<h;k++,tw+=step){
            const c=cos[tw],s=sin[tw],idx=i+k+h;
            const tre=re[idx]*c-im[idx]*s,tim=re[idx]*s+im[idx]*c;
            re[idx]=re[i+k]-tre;im[idx]=im[i+k]-tim;
            re[i+k]+=tre;im[i+k]+=tim;
          }
        }
      }
      pow[0]=re[0]*re[0];pow2[0]=im[0]*im[0];
      for(let k=1;k<half;k++){
        const rk=re[k],ik=im[k],rn=re[n-k],in_=im[n-k];
        const a=rk+rn,b=ik-in_,c=ik+in_,d=rn-rk;
        pow[k]=.25*(a*a+b*b);
        pow2[k]=.25*(c*c+d*d);
      }
      pow[half]=re[half]*re[half];pow2[half]=im[half]*im[half];
      return pow;
    }
  };
}

// Convert decoded mono/channel PCM to 4 kHz with a windowed-sinc low pass.
function downsample(x,rate){
  const ratio=rate/4000,r=Math.ceil(ratio*8),y=new Float32Array(Math.ceil(x.length/ratio));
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

const LOW_BINS=35,HIGH_BINS=37,TOTAL_BINS=LOW_BINS+HIGH_BINS;
const LOG_EDGES=Array.from({length:HIGH_BINS+1},(_,m)=>300*Math.pow(12000/300,m/HIGH_BINS));
const BIN_CENTERS=Float32Array.from({length:TOTAL_BINS},(_,b)=>
  b<LOW_BINS?(b+4)*4000/512:Math.sqrt(LOG_EDGES[b-LOW_BINS]*LOG_EDGES[b-LOW_BINS+1])
);

function analyze(input,sr){
  const channels=asChannels(input),numCh=channels.length;
  const lowCh=channels.map(ch=>downsample(ch,sr));
  const n=Math.ceil(lowCh[0].length/10)+1;
  const fft512=makeFFT(512),hann180=new Float64Array(180);
  for(let i=0;i<180;i++)hann180[i]=.5-.5*Math.cos(2*Math.PI*i/180);

  const bands=[0,1,2].map(()=>new Float32Array(n)),spec=new Float32Array(n*TOTAL_BINS);
  for(let c=0;c<numCh;c++){
    const y=lowCh[c],pad=new Float32Array(y.length+200);
    pad.set(y,90);
    for(let j=0;j<n;j+=2){
      fft512.re.fill(0);fft512.im.fill(0);
      const off0=j*10;
      for(let i=0;i<180;i++)fft512.re[i]=pad[off0+i]*hann180[i];
      if(j+1<n){
        const off1=(j+1)*10;
        for(let i=0;i<180;i++)fft512.im[i]=pad[off1+i]*hann180[i];
      }
      fft512.transform();
      const pow0=fft512.pow,pow1=fft512.pow2;
      for(let b=0;b<LOW_BINS;b++){
        const p=pow0[b+4]/numCh;
        bands[b<7?0:b<18?1:2][j]+=p;
        spec[j*TOTAL_BINS+b]+=p;
      }
      if(j+1<n){
        for(let b=0;b<LOW_BINS;b++){
          const p=pow1[b+4]/numCh;
          bands[b<7?0:b<18?1:2][j+1]+=p;
          spec[(j+1)*TOTAL_BINS+b]+=p;
        }
      }
      if(j%12000===0)postMessage({progress:Math.round(50*(c+j/n)/numCh)});
    }
  }

  // Short-window 1024-pt FFT for 300–12,000 Hz log bands on the same 400 fps grid.
  const winLen=Math.max(64,Math.min(1024,Math.round(.012*sr)|1));
  const halfWin=Math.floor(winLen/2);
  const hannHigh=new Float64Array(winLen);
  for(let i=0;i<winLen;i++)hannHigh[i]=.5-.5*Math.cos(2*Math.PI*i/winLen);
  const fft1024=makeFFT(1024),nyquist=sr/2,highScale=(180/winLen)*(180/winLen);
  const binMaps=Array.from({length:HIGH_BINS},(_,m)=>{
    const lo=LOG_EDGES[m],hi=LOG_EDGES[m+1];
    if(lo>=nyquist)return null;
    const k0=Math.max(1,Math.ceil(lo*1024/sr)),k1=Math.min(511,Math.floor(Math.min(hi,nyquist)*1024/sr));
    if(k0<=k1)return {type:'range',k0,k1,norm:highScale/(k1-k0+1)};
    const fMid=Math.sqrt(lo*Math.min(hi,nyquist))*1024/sr;
    const ka=Math.max(1,Math.min(511,Math.floor(fMid))),kb=Math.min(511,ka+1),frac=fMid-ka;
    return {type:'lerp',ka,kb,frac,norm:highScale};
  });

  for(let c=0;c<numCh;c++){
    const ch=channels[c],len=ch.length;
    for(let j=0;j<n;j+=2){
      fft1024.re.fill(0);fft1024.im.fill(0);
      const s0=Math.round(j*sr/400)-halfWin;
      const i0=Math.max(0,-s0),i1=Math.min(winLen,len-s0);
      for(let i=i0;i<i1;i++)fft1024.re[i]=ch[s0+i]*hannHigh[i];
      if(j+1<n){
        const s1=Math.round((j+1)*sr/400)-halfWin;
        const k0=Math.max(0,-s1),k1=Math.min(winLen,len-s1);
        for(let i=k0;i<k1;i++)fft1024.im[i]=ch[s1+i]*hannHigh[i];
      }
      fft1024.transform();
      const pow0=fft1024.pow,pow1=fft1024.pow2;
      const base0=j*TOTAL_BINS+LOW_BINS;
      for(let m=0;m<HIGH_BINS;m++){
        const map=binMaps[m];
        if(!map)continue;
        let p=0;
        if(map.type==='range'){
          for(let k=map.k0;k<=map.k1;k++)p+=pow0[k];
        }else{
          p=pow0[map.ka]*(1-map.frac)+pow0[map.kb]*map.frac;
        }
        spec[base0+m]+=p*map.norm/numCh;
      }
      if(j+1<n){
        const base1=(j+1)*TOTAL_BINS+LOW_BINS;
        for(let m=0;m<HIGH_BINS;m++){
          const map=binMaps[m];
          if(!map)continue;
          let p=0;
          if(map.type==='range'){
            for(let k=map.k0;k<=map.k1;k++)p+=pow1[k];
          }else{
            p=pow1[map.ka]*(1-map.frac)+pow1[map.kb]*map.frac;
          }
          spec[base1+m]+=p*map.norm/numCh;
        }
      }
      if(j%12000===0)postMessage({progress:50+Math.round(50*(c+j/n)/numCh)});
    }
  }

  for(const band of bands){
    const sorted=band.slice().sort(),v=Math.max(1e-14,sorted[Math.floor(.99*(n-1))]);
    for(let i=0;i<n;i++)band[i]=Math.min(1.3,Math.sqrt(band[i]/v));
  }
  let top=0;
  for(let i=0;i<spec.length;i++)if(spec[i]>top)top=spec[i];
  const pixels=new Uint8Array(spec.length);
  for(let i=0;i<spec.length;i++)pixels[i]=Math.max(0,255+56*Math.log10(spec[i]/(top||1)+1e-12));
  spec.bins=TOTAL_BINS;
  spec.lowBins=LOW_BINS;
  spec.maxHz=12000;
  spec.centers=BIN_CENTERS;
  return {bands,pixels,spec};
}

function chooseMode(bands,left,right,mode){
  if(mode&&mode!=='auto')return mode;
  const peak=bands.map(b=>Math.max(...b.subarray(left,right)));
  return peak[0]>1.3*peak[1]&&peak[1]<.42?'pulse':'kick';
}

function match(bands,left,right,pivot,mode='kick'){
  const pulse=mode==='pulse';
  const inputs=pulse?[bands[0]]:bands;
  const n=bands[0].length,w=right-left;
  const ref=inputs.map(b=>{
    const z=b.slice(left,right),mean=z.reduce((a,v)=>a+v,0)/w;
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
  const strength=Math.max(...sample),contrast=strength-Math.min(...sample);
  if(pulse&&contrast<.015)throw Error('低音起伏太小，请框住一轮明显的强弱变化。');
  for(let i=1;i<n-1;i++){
    const v=scores[i];
    if(v>=.2&&v>scores[i-1]&&v>=scores[i+1]){
      let body=0;
      if(pulse){
        const start=i-pivot+left;
        let lo=Infinity,hi=0,mid=0;
        for(let j=start;j<start+w;j++){
          lo=Math.min(lo,bands[0][j]);hi=Math.max(hi,bands[0][j]);
          mid=Math.max(mid,bands[1][j]);
        }
        if(hi-lo<Math.max(.012,.22*contrast)||mid>Math.max(.42,hi*.85))continue;
        body=hi/strength;
      }else for(let j=i+5;j<Math.min(i+21,n);j++)body=Math.max(body,bands[1][j]);
      peaks.push({i,v,body});
    }
  }
  return peaks.sort((a,b)=>b.v-a.v);
}

// Short, treble-weighted attacks across stereo channels. No beat grid or inferred hits.
function transientEnvelope(input,sr){
  const channels=asChannels(input),numCh=channels.length,len=channels[0].length;
  const out=new Float32Array(Math.ceil(len*400/sr));
  const half=Math.max(1,Math.round(.0025*sr));
  for(let i=0;i<out.length;i++){
    const c=Math.round(i*sr/400);
    let power=0;
    const j0=Math.max(1,c-half),j1=Math.min(len,c+half);
    for(let ch=0;ch<numCh;ch++){
      const x=channels[ch];
      for(let j=j0;j<j1;j++){const diff=x[j]-x[j-1];power+=diff*diff}
    }
    out[i]=Math.sqrt(power/(2*half*numCh));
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

// 2D multi-subband normalized cross-correlation inside the selected rectangle.
function bandMatch(spec,left,right,pivot,lo,hi){
  const totalBins=spec.bins||LOW_BINS,maxHz=spec.maxHz||300;
  if(!(lo>=30&&hi<=maxHz&&hi-lo>=15))throw Error('请在 30–'+maxHz+' Hz 内框选至少 15 Hz。');
  const selected=[];
  if(lo<300){
    const first=Math.max(0,Math.ceil(lo*512/4000)-4);
    const last=Math.min(LOW_BINS-1,Math.floor(Math.min(hi,300)*512/4000)-4);
    for(let b=first;b<=last;b++)selected.push(b);
  }
  if(totalBins>LOW_BINS&&hi>300){
    const hiStart=Math.max(300,lo);
    for(let m=0;m<HIGH_BINS;m++){
      const e0=LOG_EDGES[m],e1=LOG_EDGES[m+1],cm=BIN_CENTERS[LOW_BINS+m];
      if(cm>=hiStart&&cm<=hi)selected.push(LOW_BINS+m);
      else if(e1>hiStart&&e0<hi&&selected.length===0)selected.push(LOW_BINS+m);
    }
    if(selected.length===0){
      let best=LOW_BINS,bestDist=Infinity,mid=(hiStart+hi)/2;
      for(let m=0;m<HIGH_BINS;m++){
        const d=Math.abs(BIN_CENTERS[LOW_BINS+m]-mid);
        if(d<bestDist){bestDist=d;best=LOW_BINS+m}
      }
      selected.push(best);
    }
  }
  if(!selected.length)throw Error('所选频段内无有效频点，请略微放宽上下限。');

  const kSub=Math.min(4,Math.max(1,Math.floor(selected.length/2)));
  const groups=Array.from({length:kSub},(_,g)=>{
    const s=Math.floor(g*selected.length/kSub),e=Math.floor((g+1)*selected.length/kSub);
    return selected.slice(s,e);
  });

  const n=spec.length/totalBins,w=right-left;
  const envs=groups.map(()=>new Float64Array(n)),tot=new Float64Array(n);
  for(let i=0;i<n;i++){
    const off=i*totalBins;
    let totalE=0;
    for(let g=0;g<kSub;g++){
      let e=0;
      const grp=groups[g];
      for(let u=0;u<grp.length;u++)e+=spec[off+grp[u]];
      envs[g][i]=Math.sqrt(e);
      totalE+=e;
    }
    tot[i]=Math.sqrt(totalE);
  }

  const totRef=tot.subarray(left,right);
  let top=0,low=Infinity;
  for(let j=0;j<w;j++){const v=totRef[j];if(v>top)top=v;if(v<low)low=v}
  if(top<1e-5||top-low<top*.06)throw Error('选区内的起伏不明显，请包含一次起音或衰减。');

  const refs=envs.map(env=>{
    const r=new Float64Array(w);
    let mean=0;
    for(let j=0;j<w;j++)mean+=env[left+j];
    mean/=w;
    for(let j=0;j<w;j++)r[j]=env[left+j]-mean;
    return r;
  });
  let power=0;
  for(let g=0;g<kSub;g++)for(let j=0;j<w;j++)power+=refs[g][j]*refs[g][j];
  if(power<1e-10)throw Error('选区内的起伏不明显，请包含一次起音或衰减。');

  const scores=new Float32Array(n),strength=new Float32Array(n);
  for(let i=0;i+w<=n;i++){
    let dot=0,e=0,max=0;
    for(let g=0;g<kSub;g++){
      let sum=0,sq=0;
      const env=envs[g],ref=refs[g];
      for(let j=0;j<w;j++){const a=env[i+j];sum+=a;sq+=a*a;dot+=a*ref[j]}
      e+=Math.max(0,sq-sum*sum/w);
    }
    for(let j=0;j<w;j++)if(tot[i+j]>max)max=tot[i+j];
    if(e<.0225*power)continue;
    const k=i+pivot-left;
    scores[k]=Math.min(1,dot/Math.sqrt(power*e));
    strength[k]=max/top;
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
    if(data.channels||data.x){
      const input=data.channels||data.x;
      transients=transientEnvelope(input,data.sr);
      const result=analyze(input,data.sr);
      bands=result.bands;spectrum=result.spec;
      const transCopy=transients.slice();
      postMessage({
        pixels:result.pixels,
        bins:TOTAL_BINS,
        lowBins:LOW_BINS,
        maxHz:12000,
        centers:BIN_CENTERS,
        transients:transCopy
      },[result.pixels.buffer,transCopy.buffer]);
    }else{
      const [left,right,pivot]=data.selection;
      const mode=chooseMode(bands,left,right,data.mode);
      const peaks=mode==='band'?bandMatch(spectrum,left,right,pivot,...data.hz):mode==='roll'?rollPeaks(transients,left,right,pivot):match(bands,left,right,pivot,mode);
      postMessage({peaks,mode,id:data.id});
    }
  }catch(e){postMessage({error:e.message,id:data.id})}
};
