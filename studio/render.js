const palette=[[18,16,32],[58,27,101],[134,44,119],[225,82,74],[255,178,55],[255,248,180]];
const lut=Array.from({length:256},(_,v)=>{
  const j=Math.min(4,Math.floor(v/51)),a=v/51-j;
  return palette[j].map((k,i)=>k*(1-a)+palette[j+1][i]*a);
});
const chart=document.createElement('canvas'),mini=document.createElement('canvas');
function begin(){return clamp(center-span/2,0,duration-span)}
let tiles=[],pending=false,fullView=false,specBins=35,specLowBins=35,specCenters=null;
function viewMaxHz(){return fullView&&specBins>specLowBins?12000:300}
function hzToY(hz,plotH){
  const maxHz=viewMaxHz();
  if(!fullView||maxHz<=300)return clamp((300-hz)/270,0,1)*plotH;
  return clamp(Math.log(maxHz/clamp(hz,30,maxHz))/Math.log(maxHz/30),0,1)*plotH;
}
function yToHz(y,plotH){
  const maxHz=viewMaxHz(),r=clamp(y/Math.max(1,plotH),0,1);
  if(!fullView||maxHz<=300)return Math.round(300-270*r);
  return Math.round(maxHz*Math.pow(30/maxHz,r));
}
function prepareTiles(){
  tiles=[];
  if(!pixels)return;
  const count=Math.floor(pixels.length/specBins);
  const full=fullView&&specBins>specLowBins&&specCenters;
  const th=full?144:Math.min(35,specLowBins);
  let rowMap=null;
  if(full){
    rowMap=Array.from({length:th},(_,k)=>{
      const f=12000*Math.pow(30/12000,(k+.5)/th);
      if(f<=specCenters[0])return [0,0,0];
      const last=specBins-1;
      if(f>=specCenters[last])return [last,last,0];
      let b0=0;
      while(b0<last-1&&specCenters[b0+1]<f)b0++;
      const l0=Math.log(specCenters[b0]),l1=Math.log(specCenters[b0+1]);
      return [b0,b0+1,clamp((Math.log(f)-l0)/(l1-l0||1),0,1)];
    });
  }
  for(let start=0;start<count;start+=2048){
    const width=Math.min(2048,count-start),tile=document.createElement('canvas');
    tile.width=width;tile.height=th;
    const ctx=tile.getContext('2d'),image=ctx.createImageData(width,th);
    if(full){
      for(let i=0;i<width;i++){
        const base=(start+i)*specBins;
        for(let k=0;k<th;k++){
          const [b0,b1,t]=rowMap[k];
          const val=Math.round(pixels[base+b0]*(1-t)+pixels[base+b1]*t);
          const color=lut[val],u=4*(k*width+i);
          image.data[u]=color[0];image.data[u+1]=color[1];image.data[u+2]=color[2];image.data[u+3]=255;
        }
      }
    }else{
      for(let i=0;i<width;i++)for(let k=0;k<th;k++){
        const color=lut[pixels[(start+i)*specBins+(th-1-k)]],u=4*(k*width+i);
        image.data[u]=color[0];image.data[u+1]=color[1];image.data[u+2]=color[2];image.data[u+3]=255;
      }
    }
    ctx.putImageData(image,0,0);tiles.push(tile);
  }
}
function draw(){
  if(pending)return;
  pending=true;requestAnimationFrame(()=>{pending=false;if(!$('main').hidden)renderView()});
}
function renderView(){
  if(!pixels)return;
  const a=begin(),[left,right,pivot]=values().map(i=>i/step);
  for(const [id,bg] of [['overview',mini],['scope',chart]]){
    const canvas=$(id),w=Math.max(1,Math.round(canvas.clientWidth*1.5)),h=Math.round(canvas.clientHeight*1.5);
    if(w!==canvas.width||h!==canvas.height){
      bg.width=canvas.width=w;bg.height=canvas.height=h;
    }
    const g=bg.getContext('2d'),local=id==='scope',x=t=>local?(t-a)*w/span:t*w/duration;
    g.clearRect(0,0,w,h);
    if(local){
      const plotH=h-33,scale=w/(span*step);
      for(let j=Math.floor(a*step/2048);j<tiles.length&&j*2048<(a+span)*step;j++){
        const tile=tiles[j],start=Math.round((j*2048-a*step)*scale);
        const end=Math.round((j*2048+tile.width-a*step)*scale);
        g.drawImage(tile,start,0,end-start,plotH);
      }
      if(analysisRange){
        const [l,r]=analysisRange.map(x);
        g.fillStyle='#56ebe625';g.fillRect(l,0,r-l,plotH);
        g.strokeStyle='#56ebe6';g.lineWidth=2;g.strokeRect(l,1,r-l,plotH-2);
      }
      const maxHz=viewMaxHz();
      const [lo,hi]=limited()?hz():[30,maxHz];
      const top=hzToY(hi,plotH),bottom=hzToY(lo,plotH),height=Math.max(2,bottom-top);
      if(limited()){
        g.fillStyle='#07091377';g.fillRect(0,0,w,top);g.fillRect(0,bottom,w,plotH-bottom);
      }
      g.fillStyle='#ffdc6238';g.fillRect(x(left),top,x(right)-x(left),height);
      g.strokeStyle='#ffd266';g.lineWidth=2;g.strokeRect(x(left),top,x(right)-x(left),height);
      for(const edge of [x(left),x(right)])for(const y of [top,bottom])g.fillRect(edge-5,y-5,10,10);
      g.fillStyle='#ffd266';g.fillRect(x(pivot)-1,top,4,height);
      g.fillRect(x(pivot)-5,Math.max(0,top-2),12,5);
      g.font='17px monospace';g.fillStyle='#bfc9d6';
      const base=span*172/w,unit=10**Math.floor(Math.log10(base));
      const spacing=[1,2,5,10].find(v=>v*unit>=base)*unit;
      g.strokeStyle='#707887';g.lineWidth=1;
      for(let k=Math.ceil((a+first/rate)/spacing);k*spacing<a+first/rate+span;k++){
        const t=k*spacing-first/rate,leftX=x(t);
        g.fillRect(leftX,plotH,1,8);
        if(leftX<w-100)g.fillText(clock(t),leftX+4,h-8);
      }
      const ticks=fullView&&specBins>specLowBins?[12000,4000,1200,300,90,30]:[300,170,85,30];
      for(const f of ticks){
        const yPos=clamp(hzToY(f,plotH),18,plotH-6);
        const label=f>=1000?+(f/1000).toFixed(1)+'kHz':f+'Hz';
        const bw=label.length*11+12;
        g.fillStyle='#14141acf';g.fillRect(0,yPos-17,bw,21);g.fillStyle='white';g.fillText(label,5,yPos);
      }
    }else{
      g.fillStyle='#727e94';
      overview.forEach((v,i)=>g.fillRect(i*w/1800,h*(.5-v*.45),Math.max(1,w/1800),v*h*.9));
      g.fillStyle='#ffffff22';g.fillRect(x(a),0,w*span/duration,h);
      g.strokeStyle='#93f5c8';g.lineWidth=2;g.strokeRect(x(a),1,Math.max(3,w*span/duration),h-2);
    }
    for(const tRef of refPoints){
      if(local&&(tRef<a||tRef>a+span))continue;
      g.fillStyle='#ffb454';
      if(local){g.fillRect(x(tRef)-1,h-33-16,2,16);g.fillRect(x(tRef)-4,h-33-5,8,5)}
      else g.fillRect(x(tRef),0,1.5,14);
    }
    for(const neg of negatives){
      const tNeg=(neg[0]+(pivot-left))/step;
      if(local&&(tNeg<a||tNeg>a+span))continue;
      g.fillStyle='#ff6b7a';
      if(local){g.fillRect(x(tNeg)-1,h-33-12,2,12);g.fillRect(x(tNeg)-4,h-33-4,8,4)}
      else g.fillRect(x(tNeg),h-12,1.5,12);
    }
    if(local&&drag?.target!=null){
      g.fillStyle='#ff95cd44';
      if(drag.mode==='box')g.fillRect(x(drag.t),0,x(drag.target)-x(drag.t),h-33);
      else{g.fillStyle='#ff95cd';g.fillRect(x(drag.target)-2,0,4,h-33)}
    }
    for(const p of points){
      if(local&&(p.t<a||p.t>a+span))continue;
      g.fillStyle=selected.has(sampleOf(p))?'#ff95cd':p.manual?'#64caff':'#83ffca';
      if(local){g.fillRect(x(p.t)-1,0,2,h-33);g.fillRect(x(p.t)-5,0,10,7)}
      else g.fillRect(x(p.t),h-18,1.5,18);
    }
  }
  paint();
}
function paint(){
  if(!pixels)return;
  if(pending)return;
  const t=current();$('time').textContent=clock(t);
  for(const [id,bg] of [['overview',mini],['scope',chart]]){
    const g=$(id).getContext('2d');g.clearRect(0,0,bg.width,bg.height);g.drawImage(bg,0,0);
    g.fillStyle='#fff';g.fillRect((id==='scope'?(t-begin())/span:t/duration)*bg.width,0,2,bg.height);
  }
}
