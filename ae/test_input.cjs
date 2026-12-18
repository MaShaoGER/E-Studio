const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const read=new Function(fs.readFileSync(__dirname+'/pcm.js','utf8')+'\nreturn readStudioAudio')();
test('read exact bytes through Node even when CEP Base64 is invalid',()=>{
  const expected=fs.readFileSync(__filename);
  const result=read(__filename,{readFile:()=>({err:0,data:'RIFF\0WAVE'})},require);
  assert.deepEqual(Buffer.from(result),expected);
});
test('decode valid CEP audio when Node is unavailable',()=>{
  const expected=Buffer.from([0,128,255,47,1]);
  const result=read('sample',{readFile:()=>({err:0,data:expected.toString('base64')})});
  assert.deepEqual(Buffer.from(result),expected);
});
test('report a transport error for invalid Base64',()=>{
  assert.throws(()=>read('sample',{readFile:()=>({err:0,data:'RIFF\0WAVE'})}),/无效的 Base64/);
});
