function audioCache(req,root){
  const fs=req('fs'),path=req('path'),crypto=req('crypto'),Buffer=req('buffer').Buffer;
  const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
  const key=info=>hash(JSON.stringify([info[5],info[6],info[2],info[3]]));
  fs.mkdirSync(root,{recursive:true});
  function file(id,ext){
    if(!/^[a-f0-9]{64}$/.test(id))throw Error('缓存编号无效');
    return path.join(root,id+ext);
  }
  function atomic(dest,data){
    const temp=dest+'.'+crypto.randomBytes(6).toString('hex')+'.tmp';
    try{fs.writeFileSync(temp,data);fs.renameSync(temp,dest)}
    finally{if(fs.existsSync(temp))fs.unlinkSync(temp)}
  }
  function list(){
    const entries=[];
    for(const name of fs.readdirSync(root)){
      if(!/^[a-f0-9]{64}\.json$/.test(name))continue;
      try{
        const item=JSON.parse(fs.readFileSync(path.join(root,name),'utf8'));
        if(item.key+'.json'===name&&key(item.info)===item.key)entries.push(item);
      }catch(_){}
    }
    return entries.sort((a,b)=>b.date-a.date);
  }
  return {
    root,
    key,
    list,
    stats(){
      const items=list();
      return {
        count:items.length,
        bytes:items.reduce((sum,it)=>sum+(Number(it.size)||0),0)
      };
    },
    save(info,bytes){
      if(!info[5])throw Error('未保存工程仅本次可用');
      const data=Buffer.from(bytes);
      const item={key:key(info),info,date:Date.now(),size:data.length,digest:hash(data)};
      atomic(file(item.key,'.wav'),data);
      atomic(file(item.key,'.json'),JSON.stringify(item));
      return item;
    },
    read(item){
      const bytes=fs.readFileSync(file(item.key,'.wav'));
      if(hash(bytes)!==item.digest)throw Error('缓存已损坏，请重新导出');
      return new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    },
    remove(item){
      for(const ext of ['.wav','.json']){
        const dest=file(item.key,ext);
        if(fs.existsSync(dest))fs.unlinkSync(dest);
      }
    },
    clearAll(){
      let removed=0;
      for(const name of fs.readdirSync(root)){
        if(!/^[a-f0-9]{64}\.(wav|json)$/.test(name))continue;
        const dest=path.join(root,name);
        if(fs.existsSync(dest)){
          fs.unlinkSync(dest);
          if(name.endsWith('.json'))removed++;
        }
      }
      return removed;
    }
  };
}
