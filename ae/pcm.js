// CEP's Chromium decoder does not consistently accept AIFF. Repack PCM without resampling.
function studioWave(bytes) {
  const data = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const tag = pos => String.fromCharCode(...bytes.subarray(pos,pos+4));
  if (tag(0)!=='FORM') return bytes;
  let channels,frames,bits,sr,offset,end,codec='NONE';
  for (let i=12;i+8<=bytes.length;) {
    const name=tag(i), size=data.getUint32(i+4), p=i+8;
    if (p+size>bytes.length) throw Error('AIFF 文件不完整。');
    if (name==='COMM' && size>=18) {
      channels=data.getUint16(p); frames=data.getUint32(p+2); bits=data.getUint16(p+6);
      sr=Math.round(data.getUint32(p+10)*2**(data.getUint16(p+8)-16383-31));
      if (tag(8)==='AIFC') codec=tag(p+18);
    }
    if (name==='SSND' && size>=8) {
      offset=p+8+data.getUint32(p); end=p+size;
    }
    i=p+size+(size&1);
  }
  const width=bits/8, length=frames*width*channels;
  if (!['NONE','twos','sowt'].includes(codec) || ![16,24,32].includes(bits) ||
      ![1,2].includes(channels) || !(sr>=8000 && sr<=192000 && length>0 && offset+length<=end))
    throw Error('请使用单声道或双声道 PCM AIFF 模板。');
  const wav=new Uint8Array(44+length), header=new DataView(wav.buffer);
  const write=(i,s)=>wav.set(Array.from(s,c=>c.charCodeAt(0)),i);
  write(0,'RIFF'); write(8,'WAVEfmt '); write(36,'data');
  for (const [p,n] of [[4,36+length],[16,16],[24,sr],[28,sr*channels*width],[40,length]])
    header.setUint32(p,n,true);
  for (const [p,n] of [[20,1],[22,channels],[32,channels*width],[34,bits]])
    header.setUint16(p,n,true);
  if (codec==='sowt') wav.set(bytes.subarray(offset,offset+length),44);
  else for (let i=0;i<length;i+=width)
    for (let j=0;j<width;j++) wav[44+i+j]=bytes[offset+i+width-1-j];
  return wav;
}
