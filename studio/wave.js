function makeWaveCache(buffer){
  const ch=buffer.numberOfChannels, n=buffer.length, sr=buffer.sampleRate;
  const data=[];
  for(let c=0;c<ch;c++) data.push(buffer.getChannelData(c));
  // 第0级: 每64采样一桶; 之后每级合并4个桶
  const base=64, levels=[];
  let cnt=Math.ceil(n/base);
  let mn=new Float32Array(cnt), mx=new Float32Array(cnt), sq=new Float32Array(cnt);
  for(let b=0;b<cnt;b++){
    const s=b*base, e=Math.min(n,s+base);
    let lo=1e9, hi=-1e9, sum=0;
    for(let c=0;c<ch;c++){
      const d=data[c];
      for(let i=s;i<e;i++){ const v=d[i]; if(v<lo)lo=v; if(v>hi)hi=v; sum+=v*v; }
    }
    mn[b]=lo; mx[b]=hi; sq[b]=sum; // sq为平方和
  }
  levels.push({size:base,mn,mx,sq,cnt});
  while(cnt>1){
    const nc=Math.ceil(cnt/4), p=levels[levels.length-1];
    const a=new Float32Array(nc), z=new Float32Array(nc), q=new Float32Array(nc);
    for(let b=0;b<nc;b++){
      let lo=1e9, hi=-1e9, sum=0;
      for(let k=b*4;k<Math.min(cnt,b*4+4);k++){
        if(p.mn[k]<lo)lo=p.mn[k]; if(p.mx[k]>hi)hi=p.mx[k]; sum+=p.sq[k];
      }
      a[b]=lo; z[b]=hi; q[b]=sum;
    }
    levels.push({size:p.size*4,mn:a,mx:z,sq:q,cnt:nc});
    cnt=nc;
  }
  return {levels,n,ch,sr,data};
}

function drawWave(g,w,h,cache,left,span){
  const {levels,n,ch,data}=cache;
  if(span<=0||w<=0) return;
  const spp=span/w; // 每像素采样数
  const mid=h/2, amp=h/2;
  let L=null;
  if(spp>=levels[0].size){ // 选择桶尺寸不超过每像素采样数的最粗级别
    for(let i=levels.length-1;i>=0;i--) if(levels[i].size<=spp){L=levels[i];break;}
  }
  for(let x=0;x<w;x++){
    const s=Math.max(0,Math.floor(left+x*spp));
    const e=Math.min(n,Math.max(s+1,Math.floor(left+(x+1)*spp)));
    if(s>=n) break;
    let lo=1e9, hi=-1e9, sum=0, cntS=0;
    if(L){
      const b0=Math.floor(s/L.size), b1=Math.min(L.cnt-1,Math.floor((e-1)/L.size));
      for(let b=b0;b<=b1;b++){
        if(L.mn[b]<lo)lo=L.mn[b]; if(L.mx[b]>hi)hi=L.mx[b];
        sum+=L.sq[b]; cntS+=Math.min(L.size,n-b*L.size)*ch;
      }
    }else{ // 细节缩放: 直接读原始采样(范围很小)
      for(let c=0;c<ch;c++){
        const d=data[c];
        for(let i=s;i<e;i++){ const v=d[i]; if(v<lo)lo=v; if(v>hi)hi=v; sum+=v*v; }
      }
      cntS=(e-s)*ch;
    }
    if(lo>hi) continue;
    const rms=Math.sqrt(sum/Math.max(1,cntS));
    g.globalAlpha=0.4;
    g.fillRect(x,mid-hi*amp,1,Math.max(1,(hi-lo)*amp)); // 峰值
    g.globalAlpha=1;
    g.fillRect(x,mid-rms*amp,1,Math.max(1,2*rms*amp));  // RMS
  }
  g.globalAlpha=1;
}
