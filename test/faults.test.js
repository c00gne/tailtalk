const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const {startServer}=require('../src/server');
const {connect}=require('../src/client');
const {remembered}=require('../src/remember');
const address='127.0.0.1';
const headers={'x-tailtalk-client':'1','x-tailtalk-version':'2'};
async function fixture(t){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'tt-history-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:3}));
  return root;
}
test('session replay after close, oversized bodies and malformed requests',async t=>{
  const host=await startServer({host:address,port:0});
  t.after(()=>host.close());
  const socket=http.get({host:address,port:host.port,headers,path:'/events?name=example',agent:false});
  const welcome=await new Promise((resolve,reject)=>{
    socket.on('error',reject);
    socket.on('response',res=>res.once('data',chunk=>resolve(JSON.parse(chunk.toString().split('\n\n')[0].slice(6)))));
  });
  const post=body=>new Promise((resolve,reject)=>{
    const req=http.request({host:address,port:host.port,path:'/send',method:'POST',agent:false,
      headers:{...headers,'x-token':welcome.token,'content-length':Buffer.byteLength(body)}},res=>{res.resume();resolve(res.statusCode)});
    req.on('error',reject);req.end(body);
  });
  assert.equal(await post('{'),400);
  assert.equal(await post('x'.repeat(65537)),413);
  assert.equal(await post(JSON.stringify({type:'offer',ip:'127.0.0.1'})),400);
  socket.destroy();
  await new Promise(resolve=>setTimeout(resolve,80));
  assert.equal(await post('{}'),401);
});
test('encrypted history, reconnect ownership, duplicate sends and paging',async t=>{
  const root=await fixture(t);
  const historyFile=path.join(root,'history.json');
  const codec={enabled:true,encrypt:s=>Buffer.from(s).reverse(),decrypt:b=>Buffer.from(b).reverse().toString()};
  await fs.writeFile(historyFile,JSON.stringify({general:Array.from({length:80},(_,i)=>({text:'legacy '+i,name:'Alex',at:i}))}));
  const start=()=>startServer({host:address,port:0,historyFile,codec,identify:async()=> 'alex@test'});
  let server=await start();
  t.after(()=>server?.close());
  const login=()=>new Promise(resolve=>{
    const c=connect({ip:address,port:server.port,name:'A',onClose:()=>{},onEvent:e=>{
      if(e.type==='welcome')resolve({c,e});
    }});
  });
  const a=await login();
  assert.equal(a.e.history.general.length,50);
  assert(!('token' in a.e));
  const msg={type:'chat',channel:'general',nonce:crypto.randomUUID(),text:'unique secret'};
  await a.c.send(msg);await a.c.send(msg);
  a.c.close();await server.close();
  assert.equal((await fs.readFile(historyFile)).includes('unique secret'),false);
  server=await start();
  const b=await login();
  const sent=b.e.history.general.filter(row=>row.text===msg.text);
  assert.equal(sent.length,1);
  await b.c.send({type:'delete',channel:'general',id:sent[0].id});
  b.c.close();
  const c=await login();
  assert(!c.e.history.general.some(m=>m.text===msg.text));
  c.c.close();
  await server.close();server=null;
});
test('remembered offers stay scoped to the chosen host and can be forgotten',async t=>{
  const root=await fixture(t);
  const store=remembered(path.join(root,'s'),{encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()});
  await store.add({id:'one',host:'a'});
  assert.equal((await store.load('b')).length,0);
  assert.equal((await store.load('a')).length,1);
  await store.remove('one');
  assert.equal((await store.load('a')).length,0);
});
