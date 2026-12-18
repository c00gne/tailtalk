(function(){
  // Parse a tiny positive grammar. Never attach a supplied stylesheet directly.
  function typography(input){
    if(typeof input!=='string'||input.length>20000)return '';
    const rules=[];
    for(const [,sel,body] of input.matchAll(/(\.msg(?: [bpa])?)\s*\{([^{}]{1,512})\}/g)){
      const declarations=body.split(';').map(d=>d.trim()).filter(d=>
        /^(?:font-weight\s*:\s*(?:normal|bold|[4-8]00)|font-style\s*:\s*(?:normal|italic)|text-decoration\s*:\s*underline|color\s*:\s*(?:#[a-f\d]{6}|hotpink|coral|skyblue))$/i.test(d));
      if(declarations.length)rules.push('#messages '+sel+'{'+declarations.join(';')+'}');
    }
    return rules.join('\n');
  }
  if(typeof module!=='undefined')module.exports={typography};
  else window.typography=typography;
})();
