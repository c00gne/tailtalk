const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const html=fs.readFileSync('src/ui/index.html','utf8');
const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
assert.equal(ids.length,new Set(ids).size,'Duplicate element ID');
for(const folder of ['src','test']){
  for(const name of fs.readdirSync(folder,{recursive:true}).filter(s=>/\.c?js$/.test(s))){
    const file=folder+'/'+name;
    execFileSync(process.execPath,['--check',file]);
    if(folder==='src'){
      const source=fs.readFileSync(file,'utf8');
      assert(!/\.innerHTML\s*=|\beval\(|\balert\(/.test(source),file);
      for(const match of source.matchAll(/(?:\$|byId)\('([\w-]+)'\)/g))assert(ids.includes(match[1]),file+' missing '+match[1]);
    }
  }
}
for(const [,file] of html.matchAll(/<script src="([^"]+)"/g))assert(fs.existsSync('src/ui/'+file));
console.log('Syntax, markup and renderer checks passed');
