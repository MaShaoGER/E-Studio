const palette=[[18,16,32],[58,27,101],[134,44,119],[225,82,74],[255,178,55],[255,248,180]];
const lut=Array.from({length:256},(_,v)=>{
  const j=Math.min(4,Math.floor(v/51)),a=v/51-j;
  return palette[j].map((k,i)=>k*(1-a)+palette[j+1][i]*a);
});
const chart=document.createElement('canvas'),mini=document.createElement('canvas');
function begin(){return clamp(center-span/2,0,duration-span)}
let tiles=[],pending=false;
function prepareTiles(){
  tiles=[];
  const count=pixels.length/35;
  for(let start=0;start<count;start+=2048){
    const width=Math.min(2048,count-start),tile=document.createElement('canvas');
    tile.width=width;tile.height=35;
    const ctx=tile.getContext('2d'),image=ctx.createImageData(width,35);
    for(let i=0;i<width;i++)for(let k=0;k<35;k++){
      const color=lut[pixels[(start+i)*35+34-k]],u=4*(k*width+i);
      image.data[u]=color[0];image.data[u+1]=color[1];image.data[u+2]=color[2];image.data[u+3]=255;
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
      const scale=w/(span*step);
      for(let j=Math.floor(a*step/2048);j<tiles.length&&j*2048<(a+span)*step;j++){
        const tile=tiles[j],start=Math.round((j*2048-a*step)*scale);
        const end=Math.round((j*2048+tile.width-a*step)*scale);
        g.drawImage(tile,start,0,end-start,h-33);
      }
      const y=v=>clamp((300-v)/270,0,1)*(h-33);
      const [lo,hi]=limited()?hz():[30,300],top=y(hi),height=y(lo)-top;
      if(limited()){
        g.fillStyle='#07091377';g.fillRect(0,0,w,top);g.fillRect(0,y(lo),w,h-33-y(lo));
      }
      g.fillStyle='#ffdc6238';g.fillRect(x(left),top,x(right)-x(left),height);
      g.strokeStyle='#ffd266';g.lineWidth=2;g.strokeRect(x(left),top,x(right)-x(left),height);
      g.fillStyle='#ffd266';g.fillRect(x(pivot),top,4,height);
      g.font='17px monospace';g.fillStyle='#bfc9d6';
      const base=span*172/w,unit=10**Math.floor(Math.log10(base));
      const spacing=[1,2,5,10].find(v=>v*unit>=base)*unit;
      g.strokeStyle='#707887';g.lineWidth=1;
      for(let k=Math.ceil((a+first/rate)/spacing);k*spacing<a+first/rate+span;k++){
        const t=k*spacing-first/rate,left=x(t);
        g.fillRect(left,h-33,1,8);
        if(left<w-100)g.fillText(clock(t),left+4,h-8);
      }
      for(const hz of [300,170,85,30]){
        const y=clamp((300-hz)/270*(h-33),18,h-39);
        g.fillStyle='#14141acf';g.fillRect(0,y-17,66,21);g.fillStyle='white';g.fillText(hz+'Hz',5,y);
      }
    }else{
      g.fillStyle='#727e94';
      overview.forEach((v,i)=>g.fillRect(i*w/1800,h*(.5-v*.45),Math.max(1,w/1800),v*h*.9));
      g.fillStyle='#ffffff22';g.fillRect(x(a),0,w*span/duration,h);
      g.strokeStyle='#93f5c8';g.lineWidth=2;g.strokeRect(x(a),1,Math.max(3,w*span/duration),h-2);
    }
    for(const p of points){
      if(local&&(p.t<a||p.t>a+span))continue;
      g.fillStyle=p.manual?'#64caff':'#83ffca';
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
