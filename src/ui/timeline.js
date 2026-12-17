function timeline(root,makeRow,older){
  const heights=new Map(), rendered=new Map();
  const top=document.createElement('div'),bottom=document.createElement('div');
  const empty=document.createElement('p');
  empty.className='empty dim';
  empty.textContent='No messages yet. Start the conversation.';
  root.style.overflowAnchor='none';
  root.replaceChildren(top,bottom);
  let rows=[],offsets=[],frame,stick=true,first=0;
  function locate(y){
    let lo=0,hi=rows.length;
    while(lo<hi){
      const mid=(lo+hi)>>1;
      if(offsets[mid+1]<=y)lo=mid+1;else hi=mid;
    }
    return lo;
  }
  function reflow(){
    offsets=[0];
    for(const row of rows)offsets.push(offsets.at(-1)+(heights.get(row.id)||68));
  }
  function draw(){
    const y=stick?offsets.at(-1)-root.clientHeight:root.scrollTop;
    first=Math.max(0,locate(y)-10);
    const end=Math.min(rows.length,locate(y+root.clientHeight)+12);
    const visible=new Set(rows.slice(first,end).map(row=>row.id));
    for(const [id,node] of rendered)if(!visible.has(id)){
      resize.unobserve(node);node.remove();rendered.delete(id);
    }
    top.style.height=offsets[first]+'px';
    bottom.style.height=(offsets.at(-1)-offsets[end])+'px';
    let prev=top;
    for(let i=first;i<end;i++){
      const row=rows[i];
      let node=rendered.get(row.id);
      if(!node){
        node=makeRow(row);node.dataset.id=row.id;
        rendered.set(row.id,node);resize.observe(node);
      }
      if(prev.nextSibling!==node)prev.after(node);
      prev=node;
    }
    if(!rows.length)top.after(empty);else empty.remove();
    if(stick)root.scrollTop=root.scrollHeight;
  }
  function schedule(){
    if(!frame)frame=requestAnimationFrame(()=>{frame=null;draw()});
  }
  const resize=new ResizeObserver(entries=>{
    let changed=false;
    const anchor=locate(root.scrollTop),old=offsets[anchor];
    for(const {target,borderBoxSize} of entries){
      const h=borderBoxSize[0].blockSize;
      if(h&&heights.get(target.dataset.id)!==h){heights.set(target.dataset.id,h);changed=true}
    }
    if(changed){
      reflow();draw();
      if(!stick)root.scrollTop+=offsets[anchor]-old;
    }
  });
  new ResizeObserver(schedule).observe(root);
  root.onscroll=()=>{
    stick=root.scrollHeight-root.clientHeight-root.scrollTop<30;
    if(root.scrollTop<80&&rows.length)older(rows[0].id);
    schedule();
  };
  return (list,reset=false)=>{
    const anchor=locate(root.scrollTop),id=rows[anchor]?.id;
    const delta=root.scrollTop-(offsets[anchor]||0);
    if(reset){
      stick=true;
      for(const node of rendered.values()){resize.unobserve(node);node.remove()}
      rendered.clear();heights.clear();
    }
    rows=list.slice();
    if(heights.size>12000)heights.clear();
    reflow();
    if(!stick&&id){
      const index=rows.findIndex(r=>r.id===id);
      if(index>=0){
        bottom.style.height=offsets.at(-1)+'px';
        root.scrollTop=offsets[index]+delta;
      }
    }
    draw();
  };
}
