// Worker. Mid/Side-aware dual-resolution spectrogram (30–300 Hz fine + 300–12k Hz log)
// via Radix-2 FFT, stabilized 2D sub-band matching, negative samples, and band-limited snap.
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
  const rawChannels=asChannels(input),stereo=rawChannels.length>=2;
  let msChannels=rawChannels;
  if(stereo){
    const L=rawChannels[0],R=rawChannels[1],len=L.length;
    const M=new Float32Array(len),S=new Float32Array(len);
    for(let i=0;i<len;i++){M[i]=.5*(L[i]+R[i]);S[i]=.5*(L[i]-R[i])}
    msChannels=[M,S];
  }
  const lowCh=msChannels.map(ch=>downsample(ch,sr));
  const n=Math.ceil(lowCh[0].length/10)+1;
  const fft512=makeFFT(512),hann180=new Float64Array(180);
  for(let i=0;i<180;i++)hann180[i]=.5-.5*Math.cos(2*Math.PI*i/180);

  const midBands=[0,1,2].map(()=>new Float32Array(n));
  const totalBands=[0,1,2].map(()=>new Float32Array(n));
  const midSpec=new Float32Array(n*TOTAL_BINS);
  const sideSpec=stereo?new Float32Array(n*TOTAL_BINS):null;

  for(let c=0;c<msChannels.length;c++){
    const y=lowCh[c],pad=new Float32Array(y.length+200);
    pad.set(y,90);
    const targetSpec=c===0?midSpec:sideSpec;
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
        const p=pow0[b+4],bi=b<7?0:b<18?1:2;
        if(c===0)midBands[bi][j]+=p;
        totalBands[bi][j]+=p;
        targetSpec[j*TOTAL_BINS+b]+=p;
      }
      if(j+1<n){
        for(let b=0;b<LOW_BINS;b++){
          const p=pow1[b+4],bi=b<7?0:b<18?1:2;
          if(c===0)midBands[bi][j+1]+=p;
          totalBands[bi][j+1]+=p;
          targetSpec[(j+1)*TOTAL_BINS+b]+=p;
        }
      }
      if(j%12000===0)postMessage({progress:Math.round(50*(c+j/n)/msChannels.length)});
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

  for(let c=0;c<msChannels.length;c++){
    const ch=msChannels[c],len=ch.length;
    const targetSpec=c===0?midSpec:sideSpec;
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
        if(map.type==='range'){for(let k=map.k0;k<=map.k1;k++)p+=pow0[k]}
        else p=pow0[map.ka]*(1-map.frac)+pow0[map.kb]*map.frac;
        targetSpec[base0+m]+=p*map.norm;
      }
      if(j+1<n){
        const base1=(j+1)*TOTAL_BINS+LOW_BINS;
        for(let m=0;m<HIGH_BINS;m++){
          const map=binMaps[m];
          if(!map)continue;
          let p=0;
          if(map.type==='range'){for(let k=map.k0;k<=map.k1;k++)p+=pow1[k]}
          else p=pow1[map.ka]*(1-map.frac)+pow1[map.kb]*map.frac;
          targetSpec[base1+m]+=p*map.norm;
        }
      }
      if(j%12000===0)postMessage({progress:50+Math.round(50*(c+j/n)/msChannels.length)});
    }
  }

  let midSum=0,totSum=0;
  for(let b=0;b<3;b++){
    for(let i=0;i<n;i++){midSum+=midBands[b][i];totSum+=totalBands[b][i]}
  }
  const useTotalBands=stereo&&midSum<.05*totSum;
  const bands=useTotalBands?totalBands:midBands;
  for(const band of bands){
    const sorted=band.slice().sort(),v=Math.max(1e-14,sorted[Math.floor(.99*(n-1))]);
    for(let i=0;i<n;i++)band[i]=Math.min(1.3,Math.sqrt(band[i]/v));
  }

  let midTop=0,sideTop=0;
  for(let i=0;i<midSpec.length;i++){
    if(midSpec[i]>midTop)midTop=midSpec[i];
    if(sideSpec&&sideSpec[i]>sideTop)sideTop=sideSpec[i];
  }
  const useSideView=stereo&&midTop<.05*sideTop;
  const viewSpec=useSideView?sideSpec:midSpec;
  const top=useSideView?sideTop:midTop;
  const pixels=new Uint8Array(midSpec.length);
  for(let i=0;i<midSpec.length;i++)pixels[i]=Math.max(0,255+56*Math.log10(viewSpec[i]/(top||1)+1e-12));

  midSpec.bins=TOTAL_BINS;
  midSpec.lowBins=LOW_BINS;
  midSpec.maxHz=12000;
  midSpec.centers=BIN_CENTERS;
  if(sideSpec)midSpec.side=sideSpec;
  return {bands,pixels,spec:midSpec};
}

function chooseMode(bands,left,right,mode){
  if(mode&&mode!=='auto')return mode;
  const peak=bands.map(b=>Math.max(...b.subarray(left,right)));
  return peak[0]>1.3*peak[1]&&peak[1]<.42?'pulse':'kick';
}

function nccCurve(inputs,left,right,pivot,n){
  const w=right-left;
  const ref=inputs.map(b=>{
    const z=b.slice(left,right);
    let mean=0;
    for(let j=0;j<w;j++)mean+=z[j];
    mean/=w;
    for(let j=0;j<w;j++)z[j]-=mean;
    return z;
  });
  let energy=0;
  for(const z of ref)for(let j=0;j<w;j++)energy+=z[j]*z[j];
  if(energy<1e-6)return null;
  const scores=new Float32Array(n);
  for(let i=0;i+w<=n;i++){
    let dot=0,e=0;
    for(let b=0;b<inputs.length;b++){
      let sum=0,sq=0;
      const x=inputs[b],r=ref[b];
      for(let j=0;j<w;j++){const v=x[i+j];dot+=v*r[j];sum+=v;sq+=v*v}
      e+=Math.max(0,sq-sum*sum/w);
    }
    const k=i+pivot-left;
    if(k>=0&&k<n)scores[k]=Math.min(1,dot/(Math.sqrt(e*energy)+1e-9));
  }
  return scores;
}

function applyNegatives(scores,negCurves){
  if(!negCurves.length)return;
  for(let i=0;i<scores.length;i++){
    let maxNeg=-1;
    for(const neg of negCurves)if(neg[i]>maxNeg)maxNeg=neg[i];
    if(maxNeg>scores[i]-.03)scores[i]*=.4;
    else if(maxNeg>.55)scores[i]=Math.max(0,scores[i]-.6*(maxNeg-.55));
  }
}

function match(bands,left,right,pivot,mode='kick',negatives=[]){
  const pulse=mode==='pulse';
  const inputs=pulse?[bands[0]]:bands;
  const n=bands[0].length,w=right-left;
  const scores=nccCurve(inputs,left,right,pivot,n);
  if(!scores)throw Error('选区变化太小，请换一声更清楚的低频冲击。');
  const negCurves=[];
  for(const [nl,nr] of negatives){
    if(nr-nl===w&&nl>=0&&nr<=n){
      const ns=nccCurve(inputs,nl,nr,nl+(pivot-left),n);
      if(ns)negCurves.push(ns);
    }
  }
  applyNegatives(scores,negCurves);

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

// Short, treble-weighted attacks. Mid-safe with automatic Side fallback for anti-phase audio.
function transientEnvelope(input,sr){
  const raw=asChannels(input),stereo=raw.length>=2,len=raw[0].length;
  const outMid=new Float32Array(Math.ceil(len*400/sr));
  const outSide=stereo?new Float32Array(outMid.length):null;
  const half=Math.max(1,Math.round(.0025*sr));
  let midPeak=0,sidePeak=0;
  for(let i=0;i<outMid.length;i++){
    const c=Math.round(i*sr/400),j0=Math.max(1,c-half),j1=Math.min(len,c+half);
    if(stereo){
      const L=raw[0],R=raw[1];
      let pm=0,ps=0;
      for(let j=j0;j<j1;j++){
        const dm=.5*((L[j]-L[j-1])+(R[j]-R[j-1]));
        const ds=.5*((L[j]-L[j-1])-(R[j]-R[j-1]));
        pm+=dm*dm;ps+=ds*ds;
      }
      const vm=Math.sqrt(pm/(2*half)),vs=Math.sqrt(ps/(2*half));
      outMid[i]=vm;outSide[i]=vs;
      if(vm>midPeak)midPeak=vm;if(vs>sidePeak)sidePeak=vs;
    }else{
      const x=raw[0];
      let p=0;
      for(let j=j0;j<j1;j++){const d=x[j]-x[j-1];p+=d*d}
      outMid[i]=Math.sqrt(p/(2*half));
    }
  }
  if(stereo&&midPeak<.05*sidePeak)return outSide;
  return outMid;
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

function selectBins(spec,lo,hi){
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
  return selected;
}

// Blended 1D total envelope + balanced sub-band correlation with Mid/Side auto-pick.
function bandMatch(spec,left,right,pivot,lo,hi,negatives=[]){
  const totalBins=spec.bins||LOW_BINS;
  const selected=selectBins(spec,lo,hi);
  const n=spec.length/totalBins,w=right-left;

  let activeSpec=spec;
  if(spec.side){
    let midE=0,sideE=0;
    for(let i=left;i<right;i++){
      const off=i*totalBins;
      for(let u=0;u<selected.length;u++){
        midE+=spec[off+selected[u]];
        sideE+=spec.side[off+selected[u]];
      }
    }
    if(sideE>1.5*midE)activeSpec=spec.side;
  }

  // Balance bins across wide bands (>2.5x octave span) by 99th percentile so bass doesn't drown treble.
  const wide=hi/lo>2.5;
  const binWeight=new Float64Array(selected.length).fill(1);
  if(wide){
    const tmp=new Float32Array(n);
    for(let u=0;u<selected.length;u++){
      const b=selected[u];
      for(let i=0;i<n;i++)tmp[i]=activeSpec[i*totalBins+b];
      tmp.sort();
      binWeight[u]=1/Math.max(1e-12,tmp[Math.floor(.99*(n-1))]);
    }
  }

  const tot=new Float64Array(n);
  for(let i=0;i<n;i++){
    const off=i*totalBins;
    let e=0;
    for(let u=0;u<selected.length;u++)e+=activeSpec[off+selected[u]]*binWeight[u];
    tot[i]=Math.sqrt(e);
  }

  const totRef=tot.subarray(left,right);
  let top=0,low=Infinity;
  for(let j=0;j<w;j++){const v=totRef[j];if(v>top)top=v;if(v<low)low=v}
  if(top<1e-5||top-low<top*.06)throw Error('选区内的起伏不明显，请包含一次起音或衰减。');

  const kSub=Math.min(3,Math.max(1,Math.floor(selected.length/4)));
  const subCurves=[];
  if(kSub>1){
    for(let g=0;g<kSub;g++){
      const s=Math.floor(g*selected.length/kSub),e=Math.floor((g+1)*selected.length/kSub);
      const env=new Float64Array(n);
      for(let i=0;i<n;i++){
        const off=i*totalBins;
        let sum=0;
        for(let u=s;u<e;u++)sum+=activeSpec[off+selected[u]]*binWeight[u];
        env[i]=Math.sqrt(sum);
      }
      const sorted=Float64Array.from(env).sort();
      const scale=1/Math.max(1e-9,sorted[Math.floor(.99*(n-1))]);
      for(let i=0;i<n;i++)env[i]*=scale;
      subCurves.push(env);
    }
  }

  function scoreBand(l,r,piv){
    const sTot=nccCurve([tot],l,r,piv,n);
    if(!sTot)return null;
    if(kSub<=1)return sTot;
    const sSub=nccCurve(subCurves,l,r,piv,n);
    if(!sSub)return sTot;
    const out=new Float32Array(n);
    for(let i=0;i<n;i++)out[i]=.35*sTot[i]+.65*sSub[i];
    return out;
  }

  const scores=scoreBand(left,right,pivot);
  if(!scores)throw Error('选区内的起伏不明显，请包含一次起音或衰减。');

  const negCurves=[];
  for(const [nl,nr] of negatives){
    if(nr-nl===w&&nl>=0&&nr<=n){
      const ns=scoreBand(nl,nr,nl+(pivot-left));
      if(ns)negCurves.push(ns);
    }
  }
  applyNegatives(scores,negCurves);

  const strength=new Float32Array(n);
  for(let i=0;i+w<=n;i++){
    let mx=0;
    for(let j=0;j<w;j++)if(tot[i+j]>mx)mx=tot[i+j];
    strength[i+pivot-left]=mx/top;
  }

  const peaks=[];
  for(let i=0;i<n;i++){
    const v=scores[i];
    if(v>=.2&&v>(scores[i-1]||0)&&v>=(scores[i+1]||0))peaks.push({i,v,body:strength[i]});
  }
  return peaks.sort((a,b)=>b.v-a.v);
}

function snapOnset(spec,bands,trans,left,right,hz,mode){
  const s=Math.max(6,left),e=Math.min(bands[0].length-1,right);
  if(e<=s)return left;
  let env;
  if(hz){
    const totalBins=spec.bins||LOW_BINS,selected=selectBins(spec,hz[0],hz[1]);
    const n=spec.length/totalBins;
    let activeSpec=spec;
    if(spec.side){
      let midE=0,sideE=0;
      for(let i=left;i<right;i++){
        const off=i*totalBins;
        for(let u=0;u<selected.length;u++){midE+=spec[off+selected[u]];sideE+=spec.side[off+selected[u]]}
      }
      if(sideE>1.5*midE)activeSpec=spec.side;
    }
    env=new Float32Array(n);
    for(let i=0;i<n;i++){
      const off=i*totalBins;
      let sum=0;
      for(let u=0;u<selected.length;u++)sum+=activeSpec[off+selected[u]];
      env[i]=Math.sqrt(sum);
    }
  }else if(mode==='roll'){
    env=trans;
  }else{
    env=Float32Array.from(bands[0],(v,i)=>v+bands[1][i]);
  }
  let best=s,bestRise=-1;
  for(let j=s;j<Math.min(e,env.length);j++){
    let lo=env[j-1];
    for(let k=j-6;k<j-1;k++)if(env[k]<lo)lo=env[k];
    const r=env[j]-lo;
    if(r>bestRise){bestRise=r;best=j}
  }
  return best;
}

// One worker per clip. The UI and worker evict the same entries together.
let bands,transients,spectrum;
const spectra=new Map();
function activate(entry){
  ({bands,transients,spectrum}=entry);
}

onmessage=({data})=>{
  try{
    if(data.resetStems){
      for(const name of spectra.keys())if(name!=='mix')spectra.delete(name);
      return;
    }
    if(data.activate){
      const entry=spectra.get(data.activate);
      if(!entry)throw Error('该轨频谱已释放，请重新切换。');
      activate(entry);
      spectra.delete(data.activate);spectra.set(data.activate,entry);
      postMessage({activated:data.activate});
      return;
    }
    if(data.channels||data.x){
      const input=data.channels||data.x;
      const envelope=transientEnvelope(input,data.sr);
      const result=analyze(input,data.sr);
      const entry={transients:envelope,bands:result.bands,spectrum:result.spec};
      activate(entry);
      const evicted=[];
      if(data.stem){
        entry.size=envelope.byteLength+spectrum.byteLength+bands.reduce((sum,b)=>sum+b.byteLength,0)+result.pixels.byteLength;
        spectra.set(data.stem,entry);
        let total=Array.from(spectra.values()).reduce((sum,e)=>sum+e.size,0);
        while(total>160*1024*1024&&spectra.size>1){
          const name=spectra.keys().next().value;
          total-=spectra.get(name).size;evicted.push(name);spectra.delete(name);
        }
      }
      postMessage({
        pixels:result.pixels,evicted,stem:data.stem,
        bins:TOTAL_BINS,
        lowBins:LOW_BINS,
        maxHz:12000,
        centers:BIN_CENTERS
      },[result.pixels.buffer]);
    }else if(data.snap){
      const [l,r]=data.snap;
      const snapFrame=snapOnset(spectrum,bands,transients,l,r,data.hz,data.mode);
      postMessage({snapFrame,id:data.id});
    }else{
      const [left,right,pivot]=data.selection;
      const mode=chooseMode(bands,left,right,data.mode);
      const neg=data.negatives||[];
      const peaks=mode==='band'?bandMatch(spectrum,left,right,pivot,...data.hz,neg):mode==='roll'?rollPeaks(transients,left,right,pivot):match(bands,left,right,pivot,mode,neg);
      postMessage({peaks,mode,id:data.id});
    }
  }catch(e){postMessage({error:e.message,id:data.id})}
};
