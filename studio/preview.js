// Symmetric windowed-sinc FIR with adaptive downsampling stride so high-frequency
// audition (up to 12 kHz) remains alias-free while keeping low-band speed.
function isolate(track,start,end,lo,hi){
  const sr=track.sampleRate,first=Math.round(start*sr),len=Math.round(end*sr)-first;
  const stride=hi<=300?Math.max(1,Math.round(10*sr/44100)):Math.max(1,Math.min(10,Math.floor(sr/(3.2*hi))));
  const bw=Math.max(20,hi-lo);
  const rSec=hi<=300?.09:Math.max(.008,Math.min(.045,2.5/bw));
  const r=Math.round(rSec*sr);
  const kernel=new Float64Array(2*r+1),mono=new Float32Array(len+2*r+stride);
  for(let j=-r;j<=r;j++){
    const u=2*Math.PI*j/sr;
    kernel[r+j]=(j?(Math.sin(hi*u)-Math.sin(lo*u))/(Math.PI*j):2*(hi-lo)/sr)*(.5+.5*Math.cos(Math.PI*j/r));
  }
  for(let ch=0;ch<track.numberOfChannels;ch++){
    const data=track.getChannelData(ch);
    for(let j=0;j<mono.length;j++)mono[j]+=(data[first-r+j]||0)/track.numberOfChannels;
  }
  const low=new Float32Array(Math.ceil(len/stride)+1);
  for(let i=0;i<low.length;i++){
    let y=0;
    for(let j=0;j<kernel.length;j++)y+=kernel[j]*mono[i*stride+j];
    low[i]=y;
  }
  const out=new Float32Array(len);
  for(let i=0;i<len;i++){
    const j=Math.floor(i/stride),a=(i%stride)/stride;
    const val=stride===1?low[j]:(low[j]*(1-a)+low[j+1]*a);
    out[i]=val*Math.min(1,i/(.005*sr),(len-i-1)/(.005*sr));
  }
  return out;
}
