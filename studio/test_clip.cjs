const {chromium}=require(process.argv[2]||'playwright'),fs=require('fs'),assert=require('assert');
(async()=>{const browser=await chromium.launch({executablePath:process.argv[3],args:['--mute-audio']});try{
const p=await browser.newPage({viewport:{width:1200,height:960}});p.setDefaultTimeout(6000);
const errors=[];p.on('pageerror',e=>{console.log(e);errors.push(e)});
await p.goto(require('url').pathToFileURL(process.cwd()+'/E-Studio.html').href);
const run=f=>p.evaluate(f),wait=f=>p.waitForFunction(f);
await p.waitForSelector('#clip');
await require('./test_zoom.cjs')(p,assert);
await p.click('#demo');await p.waitForSelector('#clip');
await p.click('#previewClip');await p.waitForTimeout(150);await p.click('#previewClip');
await p.click('#applyClip');await wait(()=>template&&points.length>0);
console.log('demo',await run(()=>[duration,points.length,first,values(),begin()]));

const b=await p.locator('#scope').boundingBox();
await p.mouse.move(b.x+b.width*.25,b.y+44);
const anchor=await run(()=>begin()+span*.25);await p.mouse.wheel(0,-130);await p.waitForTimeout(100);
const drift=await run(()=>begin()+span*.25)-anchor;assert(Math.abs(drift)<.01);console.log('drift',drift);
await p.mouse.wheel(200,0);await p.waitForTimeout(100);
const before=await run(()=>[begin(),values(),current(),follow]);console.log(before);
await p.mouse.move(b.x+b.width*.6,b.y+b.height-10);await p.mouse.down();await p.mouse.move(b.x+b.width*.3,b.y+b.height-10,{steps:15});await p.mouse.up();
assert(await run(()=>begin())>before[0]);assert.deepEqual(await run(()=>values()),before[1]);
await p.click('#changeClip');await p.fill('#from','93');await p.fill('#to','99');await p.click('#applyClip');await wait(()=>pixels&&!$('main').inert);
assert(await run(()=>track.length===44100*6&&points.length===0));
await p.keyboard.press('m');assert(await run(()=>points.length===1));
await p.click('#search');await wait(()=>!!template);assert(await run(()=>points[0].manual));
await p.click('#changeClip');await p.fill('#from','92');await p.click('#applyClip');await wait(()=>pixels&&!$('main').inert);
assert(await run(()=>points.length===1&&points[0].t===1));
const download=p.waitForEvent('download');await p.click('#json');const jsonPath=await(await download).path();const data=JSON.parse(fs.readFileSync(jsonPath));
console.log(data.clip,data.events);assert.equal(data.events[0].seconds,93);
await p.click('#undo');assert(await run(()=>!points.length));
// Test new full-band view toggle, onset snap, reference scoring, and annotation import
await p.click('#viewBand');assert.equal(await run(()=>fullView),true);
assert.equal(await p.getAttribute('#viewBand','aria-pressed'),'true');
await p.click('#snapPivot');
await wait(()=>$('msg').textContent.includes('锚点已吸附'));
assert(await run(()=>{const [l,r,c]=values();return c>=l&&c<r}));
await run(()=>seek(2));
await p.click('#addNeg');await wait(()=>!$('clearNeg').hidden&&!!template);
await p.click('#clearNeg');await wait(()=>$('clearNeg').hidden&&!!template);
await p.setInputFiles('#refFile',jsonPath);
await wait(()=>!$('evalMetrics').hidden);
assert((await p.textContent('#evalMetrics')).includes('精确率'));
await p.click('#clearRef');
assert(await run(()=>$('evalMetrics').hidden));
await p.setInputFiles('#importFile',jsonPath);
await wait(()=>points.length===1);
assert.equal(await run(()=>points[0].manual),true);
await p.click('#undo');assert(await run(()=>!points.length));
await p.click('#viewBand');assert.equal(await run(()=>fullView),false);
await p.click('#changeClip');await p.click('#cancelClip');await p.click('#play');await p.waitForTimeout(250);await p.click('#play');
console.log('pan timing',await run(async()=>{
 const times=[];let t=performance.now();
 for(let i=0;i<65;i++){viewAt((i%35)/15);await new Promise(requestAnimationFrame);const n=performance.now();times.push(n-t);t=n}
 return times.slice(5).sort((a,b)=>a-b).filter((v,i)=>[29,56,59].includes(i))
}));
for(const [button,mode] of [['bassDemo','pulse'],['rollDemo','roll']]){
 await p.click('#'+button);await p.click('#applyClip');await wait(()=>template&&points.length>0);
 console.log(button,await run(()=>[activeMode,points.length,duration]));
 assert.equal(await run(()=>activeMode),mode);
}
await p.setInputFiles('#file','results/star-ride/original.wav');
await p.waitForSelector('#clip');
const w=await p.locator('#songWave').boundingBox();
await p.mouse.move(w.x+w.width*.25,w.y+60);await p.mouse.down();await p.mouse.move(w.x+w.width*.5,w.y+60,{steps:10});await p.mouse.up();
assert(await run(()=>Math.abs((selectionEnd-selectionStart)/rate-5)<.04));
await p.click('#applyClip');await wait(()=>pixels&&!$('main').inert);
assert(await run(()=>!template&&duration<5.1));
await p.click('#changeClip');await p.fill('#from','15');await p.fill('#to','14');
assert(await p.isDisabled('#applyClip'));
await p.click('#cancelClip');
// Verify clean blank distribution build opens with zero errors
const pBlank=await browser.newPage({viewport:{width:1200,height:960}});pBlank.setDefaultTimeout(6000);
pBlank.on('pageerror',e=>{console.log(e);errors.push(e)});
await pBlank.goto(require('url').pathToFileURL(process.cwd()+'/E-Studio-blank.html').href);
await pBlank.waitForFunction(()=>$('demo').hidden&&$('msg').textContent.includes('导入音频'));
await pBlank.close();
assert(!errors.length);
}finally{await browser.close()}})()
