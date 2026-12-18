const {chromium}=require(process.argv[2]||'../.cache/browser/node_modules/playwright-core');
const assert=require('node:assert/strict'),fs=require('node:fs');
const {pathToFileURL}=require('node:url');
(async()=>{
 const browser=await chromium.launch({executablePath:process.argv[3]||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args:['--mute-audio']});
 try{
 const page=await browser.newPage({viewport:{width:520,height:850}});
 page.setDefaultTimeout(5000);
 const errors=[];
 page.on('pageerror',e=>{errors.push(e);console.error(e)});
 await page.addInitScript(data=>{
    window.spectrumBuilds=0;
    const send=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(data,...args){
      if(data.channels)window.spectrumBuilds++;
      return send.call(this,data,...args);
    };
    window.captures=0;
    window.evalCalls=[];
    const files={
      mkdirSync(){},
      readdirSync(){return Object.keys(localStorage).filter(k=>k.startsWith('test/')).map(k=>k.slice(5))},
      readFileSync(path){
        if(path==='dummy')return Uint8Array.from(atob(data),c=>c.charCodeAt(0));
        const raw=localStorage.getItem(path);
        return path.endsWith('.wav')?Uint8Array.from(atob(raw),c=>c.charCodeAt(0)):raw;
      },
      writeFileSync(path,v){localStorage.setItem(path,typeof v==='string'?v:data)},
      renameSync(a,b){localStorage.setItem(b,localStorage.getItem(a));localStorage.removeItem(a)},
      existsSync(path){return !!localStorage.getItem(path)},
      unlinkSync(path){localStorage.removeItem(path)}
    };
    const modules={fs:files,path:{join:(...args)=>'test/'+args.pop()},buffer:{Buffer:{from:x=>x}},
      crypto:{randomBytes:()=>'001',createHash:()=>({update:x=>({digest:()=>typeof x==='string'?'a'.repeat(64):'b'.repeat(64)})})}};
    window.cep_node={require:key=>modules[key]};
    window.cep={fs:{readFile:()=>({data,err:0}),deleteFile:()=>({err:0})}};
    window.__adobe_cep__={evalScript:(expr,cb)=>{
      evalCalls.push(expr);
      if(expr.includes('"capture"'))captures++;
      if(expr.includes('"info"'))return cb('ok|Test||2|8|30|project|5|signature');
      cb(expr.includes('"capture"')?'ok|123|dummy|Test||2|8|30|project|5|signature':'ok|1|0|0|0|Comp|Text|1|30')}};
 },fs.readFileSync(process.argv[4]||'.cache/beat.wav').toString('base64'));
 await page.goto(pathToFileURL(process.cwd()+'/.cache/E-Studio-CEP/index.html').href);
 const run=f=>page.evaluate(f), click=id=>page.click('#'+id);
 await click('capture');
 await page.waitForFunction(()=>pixels&&!$('main').inert);

 assert(await page.isVisible('#reuse'));
 async function drag(a,b,y=50){
    await run(()=>$('scope').scrollIntoView({block:'center'}));
    const box=await page.locator('#scope').boundingBox();
    const x=t=>box.x+t*box.width/3.2;
    await page.mouse.move(x(a),box.y+40);await page.mouse.down();
    await page.mouse.move(x(b),box.y+y,{steps:6});await page.mouse.up();
 }
 await drag(.6,.8,40);

 assert(await run(()=>Math.abs(values()[0]-240)<3));
 await run(()=>seek(.6));
 await drag(.6,.9,40);
 assert(await run(()=>Math.abs(values()[1]-360)<3),'drag across playhead');
 await run(()=>seek(1));await click('add');await page.keyboard.press('Control+z');
 assert.equal(await run(()=>points.length),0);
 await page.keyboard.press('Control+y');assert.equal(await run(()=>points.length),1);
 await click('editMode');await drag(1,1.3);
 assert(await run(()=>Math.abs(points[0].t-1.3)<.01));
 await run(()=>seek(2,false));await click('add');await drag(1,2.5);
 await page.keyboard.press('Delete');assert.equal(await run(()=>points.length),0);
 await click('undo');assert.equal(await run(()=>points.length),2);
 await click('redo');assert.equal(await run(()=>points.length),0);
 await click('analysisMode');await drag(.3,2.5);
 assert(await run(()=>analysisRange&&analysisRange[1]>2.4));
 await click('search');await page.waitForFunction(()=>!!template);
 assert(await run(()=>points.every(p=>p.t>=analysisRange[0]&&p.t<analysisRange[1])));
 await click('resetRange');
 await run(()=>setSelection(.17,.33,.2));
 await click('search');await page.waitForFunction(()=>!$('search').disabled&&points.length>=12);
 const original=await run(()=>points.map(sampleOf));
 await click('editMode');
 await run(()=>{selected=new Set([sampleOf(points[0])]);selectionUI()});
 await click('later');
 assert(await run(()=>points.some(p=>p.manual)));
 await run(()=>{selected=new Set(points.slice(0,12).map(sampleOf));selectionUI()});
 await click('deleteSelected');assert.equal(await run(()=>points.length),original.length-12);
 await click('undo');await click('undo');assert.deepEqual(await run(()=>points.map(sampleOf)),original);
 await click('analysisMode');
 await run(()=>{stemBuffers={drums:track,bass:track};updateStemButtons()});
 for(const name of ['drums','bass','drums','mix']){
   await page.click('[data-stem="'+name+'"]');
   await page.waitForFunction(n=>activeStem===n&&!stemSwitching&&!$('search').disabled,name);
 }
 assert.equal(await run(()=>spectrumBuilds),3);
 assert.deepEqual(await run(()=>points.map(sampleOf)),original);
 await click('snapPivot');
 await page.waitForFunction(()=>$('msg').textContent.includes('已吸附'));
 await run(()=>{seek(5.6);edit(true)});
 await click('inspect');
 assert(!(await page.isDisabled('#commit')));
 assert.equal(await run(()=>captures),1);

 // Settings panel, version label & custom marker comment invalidation
 await click('toggleSettings');
 assert.equal(await run(()=>$('settingsPanel').hidden),false);
 assert.equal(await page.innerText('#appVersion'),'当前版本 v0.3.1');
 assert(await page.isVisible('#checkUpdate'));
 await page.fill('#setMarkerComment','重拍');
 await page.dispatchEvent('#setMarkerComment','change');
 assert(await page.isDisabled('#commit'),'changing marker comment must require re-preview');
 await click('closeSettings');
 await click('inspect');
 assert(!(await page.isDisabled('#commit')));
 await click('commit');
 assert(await run(()=>evalCalls[evalCalls.length-1].includes('"重拍"')));

 await page.reload();
 await click('reuse');
 await page.waitForFunction(()=>pixels&&!$('main').inert);
 assert.equal(await run(()=>captures),0);
 assert(await run(()=>sourceOffset===2&&points.some(p=>p.manual&&p.t===5.6)));
 await click('undo');
 assert(await run(()=>!points.some(p=>p.t===5.6)));
 await click('redo');assert(await run(()=>points.some(p=>p.t===5.6)));
 await click('inspect');await click('commit');
 assert((await page.innerText('#report')).includes('Text'));
 console.log('Reload, settings, draft undo and marker preview passed');

 // Verify CEP 11 / Chromium 88 compatibility shims (no native .inert, no Array.prototype.findLast)
 const legacyPage=await browser.newPage({viewport:{width:520,height:850}});
 legacyPage.setDefaultTimeout(5000);
 legacyPage.on('pageerror',e=>{errors.push(e);console.error(e)});
 await legacyPage.addInitScript(data=>{
   delete HTMLElement.prototype.inert;
   delete Array.prototype.findLast;
   window.cep={fs:{readFile:()=>({data,err:0}),deleteFile:()=>({err:0})}};
   window.__adobe_cep__={evalScript:(expr,cb)=>cb(expr.includes('"capture"')?'ok|123|dummy|Test||2|8|30||5|sig':'ok|1|0|0|0|Comp|Text|1|30')};
 },fs.readFileSync(process.argv[4]||'.cache/beat.wav').toString('base64'));
 await legacyPage.goto(pathToFileURL(process.cwd()+'/.cache/E-Studio-CEP/index.html').href);
 await legacyPage.click('#capture');
 await legacyPage.waitForFunction(()=>pixels&&!$('main').hasAttribute('inert'));
 await legacyPage.evaluate(()=>{seek(1);edit(true);seek(3);edit(true)});
 await legacyPage.click('#prev');
 assert(await legacyPage.evaluate(()=>Math.abs(current()-1)<0.02),'prev jump works without findLast');
 await legacyPage.click('#inspect');
 assert(!(await legacyPage.isDisabled('#commit')),'MutationObserver enables commit without native inert');
 await legacyPage.close();
 console.log('Legacy Chromium 88 (CEP 11) compatibility passed');

 assert.deepEqual(errors,[]);
 console.log('Panel interactions passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
