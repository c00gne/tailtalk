const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {snapshot,encode,receive,partsOK}=require('../src/transfer');
const {startServer}=require('../src/server');
const {connect}=require('../src/client');
const {shares}=require('../src/shares');
const {once}=require('node:events');
const {EventEmitter}=require('node:events');
async function folder(t){
  const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'tt-share-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:3}));
  return root;
}
test('frozen folder, resume, integrity and changed source',async t=>{
  const root=await folder(t);
  const dir=path.join(root,'src');
  await fs.mkdir(dir);
  const src=path.join(dir,'large.dat');
  await fs.writeFile(src,Buffer.alloc(800000,77));
  const offer=await snapshot(dir);
  await fs.writeFile(path.join(dir,'private'),'late');
  const job={temp:path.join(root,'partial'),dest:path.join(root,'dest'),offset:0,written:new Map()};
  async function* cut(){
    let i=0;
    for await(const b of encode(offer,0)){if(++i===5)throw Error('cut');yield b}
  }
  await assert.rejects(receive(cut(),offer,job),/cut/);
  assert.equal(job.offset,262144);
  await receive(encode(offer,job.offset),offer,job);
  assert.deepEqual(await fs.readdir(job.dest),['large.dat']);
  assert.deepEqual(await fs.readFile(path.join(job.dest,'large.dat')),await fs.readFile(src));
  await fs.appendFile(src,'changed');
  await assert.rejects(async()=>{for await(const b of encode(offer,0))assert(b)},/changed/);
  assert(!partsOK(['..','file']));
  assert(!partsOK(['D:\\','file']));
});
test('large sparse file can seek beyond 50 GiB and stream its final block',async t=>{
  const root=await folder(t);
  const src=path.join(root,'large.bin');
  const handle=await fs.open(src,'wx');
  const size=50*1024**3+123;
  try{
    if(process.platform==='win32'){
      const sparse=require('node:child_process').spawnSync('fsutil.exe',['sparse','setflag',src],{windowsHide:true});
      if(sparse.status!==0)return t.skip('Sparse files unavailable');
    }
    await handle.truncate(size)
  }finally{await handle.close()}
  const offer=await snapshot(src);
  assert.equal(offer.size,size);
  const blocks=[];
  for await(const b of encode(offer,size-123))blocks.push(b.length);
  assert.equal(blocks[3],123);
});
for(const via of [false,true])test('offer, authorization, transfer and revocation '+(via?'via host':'direct'),{timeout:15000},async t=>{
  const root=await folder(t);
  const address='127.0.0.1';
  const identify=async()=> 'member@test';
  const host=await startServer({host:address,port:0,identify});
  const events=new EventEmitter();
  function peer(name,port){
    const manager=shares({address,identify,client:()=>client,notify:e=>events.emit(name+e.type,e),port,confirm:async()=>false});
    const client=connect({ip:address,port:host.port,name,onClose:()=>manager.offline(),onEvent:e=>{
      manager.event(e).catch(err=>events.emit('error',err));
      if(e.type==='welcome')events.emit(name+'ready');
    }});
    return {manager,client};
  }
  const a=peer('a',47821),b=peer('b',via?47822:47821);
  try{
    await Promise.all([once(events,'aready'),once(events,'bready')]);
    const src=path.join(root,'example.txt');
    const dest=path.join(root,'received.txt');
    await fs.writeFile(src,Buffer.alloc(600000,97));
    const announce=once(events,'boffer');
    await a.manager.add(src,{channel:'general',allow:[],ask:false});
    const [{offer}]=await announce;
    const steps=[];
    events.on('bprogress',e=>steps.push(e.route));
    await b.manager.download(offer.id,dest);
    assert.deepEqual(await fs.readFile(dest),await fs.readFile(src));
    assert.equal(steps[0],via?'Via host':'Direct');
    const revoked=once(events,'brevoke');
    a.manager.control({action:'all'});
    await revoked;
    await assert.rejects(b.manager.download(offer.id,dest),/Offline/);
    const restricted=once(events,'boffer');
    await a.manager.add(src,{channel:'general',allow:['other@test']});
    const [card]=await restricted;
    const paused=once(events,'bpaused');
    await b.manager.download(card.offer.id,dest);
    assert.match((await paused)[0].error,/denied/);
  }finally{a.manager.close();b.manager.close();a.client.close();b.client.close();await host.close()}
});
test('chunk corruption, interrupted writes, cancellation and free space failures keep final path absent',async t=>{
  const root=await folder(t);
  const src=path.join(root,'item');
  await fs.writeFile(src,Buffer.alloc(600000,81));
  const offer=await snapshot(src);
  const job=()=>({temp:path.join(root,crypto.randomUUID()+'.part'),dest:path.join(root,'final'),written:new Map(),offset:0});
  async function* corrupt(){
    let i=0;
    for await(const b of encode(offer,0)){
      if(++i===4)b[10]^=1;
      yield b;
    }
  }
  await assert.rejects(receive(corrupt(),offer,job()),/verification/);
  const ctrl=new AbortController();
  const cancelled=job();cancelled.signal=ctrl.signal;
  await assert.rejects(receive(encode(offer,0),offer,cancelled,()=>ctrl.abort()),/Cancel/);
  const stat=t.mock.method(fs,'statfs',async()=>({bavail:0n,bsize:1n}));
  await assert.rejects(receive(encode(offer,0),offer,job()),/disk space/);
  stat.mock.restore();
  await assert.rejects(fs.stat(path.join(root,'final')),{code:'ENOENT'});
});
test('parallel transfers stay independent and mid-stream edits abort',async t=>{
  const root=await folder(t);
  const src=path.join(root,'source');
  await fs.writeFile(src,Buffer.alloc(900000,33));
  const offer=await snapshot(src);
  await Promise.all([0,1,2].map(async index=>{
    const job={temp:path.join(root,index+'.part'),dest:path.join(root,index+'.bin'),written:new Map(),offset:0};
    await receive(encode(offer,0),offer,job);
    assert.deepEqual(await fs.readFile(job.dest),await fs.readFile(src));
  }));
  await assert.rejects(async()=>{
    let first=true;
    for await(const b of encode(offer,0))if(b.length>100000&&first){
      first=false;await fs.appendFile(src,'changed');
    }
  },/changed/);
});
test('junctions are rejected both as a root and as a hidden parent',async t=>{
  const root=await folder(t);
  const target=path.join(root,'target');
  const linked=path.join(root,'junction');
  await fs.mkdir(target);
  await fs.writeFile(path.join(target,'private.txt'),'unshared');
  await fs.symlink(target,linked,process.platform==='win32'?'junction':'dir');
  await assert.rejects(snapshot(linked),/Links|Linked/);
  await assert.rejects(snapshot(path.join(linked,'private.txt')),/Linked/);
});
