const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {connect}=require('../src/client');
const P=require('../src/protocol');
const {typography}=require('../src/ui/theme-safe');
test('unsafe names, unknown actions, forged metadata and style overlays are rejected',()=>{
  for(const name of ['..','../a','a\\b','con.txt','C:stream','a.','x\u202eexe','NUL','COM1'])assert.equal(P.safeName(name),false,name);
  assert(P.safeName('фото.jpg'));
  assert(!P.action({type:'state',muted:true,deafened:false,login:'other'}));
  assert(!P.event({type:'chat',channel:'general',message:{id:crypto.randomUUID(),name:'x',at:10,text:'',file:{}}}));
  assert.equal(typography('dialog{display:none}.msg{position:fixed;background:url(a);font-weight:bold}'),'#messages .msg{font-weight:bold}');
});
test('malformed server events close the connection without dispatch',async t=>{
  const server=http.createServer((req,res)=>res.end('data: {broken\n\n'));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const reason=await new Promise(resolve=>connect({ip:'127.0.0.1',port:server.address().port,name:'a',onClose:resolve,onEvent:assert.fail}));
  assert.match(reason,/Invalid event/);
});
