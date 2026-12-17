// Symmetric windowed-sinc FIR evaluated at 1/10 rate, with source context
// on both sides of the selection. Centering avoids shifting the anchor.
function isolate(track,start,end,lo,hi){
  const sr=track.sampleRate,first=Math.round(start*sr),len=Math.round(end*sr)-first;
  const r=Math.round(.09*sr),stride=10;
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
    const j=Math.floor(i/stride),a=i%stride/stride;
    out[i]=(low[j]*(1-a)+low[j+1]*a)*Math.min(1,i/(.005*sr),(len-i-1)/(.005*sr));
  }
  return out;
}
