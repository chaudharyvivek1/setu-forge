(function(){
  var side=document.getElementById('side'),q=document.getElementById('q'),box=document.getElementById('results');
  var current=document.body.dataset.page;
  if(side&&current){var a=side.querySelector('a[data-slug="'+current+'"]');if(a){a.classList.add('on');a.scrollIntoView({block:'center'});}}
  var index=[],indexLoading=false,indexDone=false;
  function ensureIndex(){
    if(indexDone||indexLoading)return;
    indexLoading=true;
    fetch('site/search.json').then(function(r){return r.json();}).then(function(rows){index=rows;indexDone=true;indexLoading=false;if(q&&q.value.trim())q.dispatchEvent(new Event('input'));}).catch(function(){indexLoading=false;});
  }
  if(q)q.addEventListener('focus',ensureIndex);
  function esc(t){return String(t).replace(/[&<>]/g,function(c){return c==='&'?'&amp;':c==='<'?'&lt;':'&gt;';});}
  function render(v){
    if(!box)return;
    if(!v){box.hidden=true;box.innerHTML='';return;}
    var hits=[];
    for(var i=0;i<index.length&&hits.length<30;i++){
      var row=index[i];
      var hay=(row.t+' '+(row.d||'')).toLowerCase();
      if(hay.indexOf(v)>=0)hits.push(row);
    }
    if(hits.length===0){box.innerHTML='<p class="empty">No results for "'+esc(v)+'"</p>';}
    else{
      box.innerHTML=hits.map(function(r){
        var d=r.d||'',p=d.toLowerCase().indexOf(v);
        var ex=p>40?d.slice(p-40,p+120):d.slice(0,160);
        return '<a href="'+r.s+'.html" role="option"><b>'+esc(r.t)+'</b><span>'+esc(ex)+'</span></a>';
      }).join('');
    }
    box.hidden=false;
  }
  if(q&&side){
    q.addEventListener('input',function(){
      ensureIndex();
      var v=q.value.trim().toLowerCase();
      side.querySelectorAll('.group').forEach(function(g){
        var any=false;
        g.querySelectorAll('li').forEach(function(li){
          var slug=li.querySelector('a')?li.querySelector('a').dataset.slug:'';
          var text=li.textContent.toLowerCase();
          var hit=!v||text.indexOf(v)>=0;
          if(!hit){
            var row=index.find(function(x){return x.s===slug;});
            if(row&&row.d&&row.d.toLowerCase().indexOf(v)>=0)hit=true;
          }
          li.classList.toggle('hide',!hit); if(hit)any=true;
        });
        g.classList.toggle('hide',!any);
        g.querySelectorAll('details').forEach(function(d){ if(v) d.open=true; });
      });
      render(v);
    });
    document.addEventListener('keydown',function(e){
      if(e.key==='/'&&document.activeElement!==q){e.preventDefault();q.focus();}
      if(e.key==='Escape'){ if(document.activeElement===q){q.value='';q.dispatchEvent(new Event('input'));q.blur();} if(box)box.hidden=true; }
      if(box&&!box.hidden&&(e.key==='ArrowDown'||e.key==='ArrowUp')){
        var items=[].slice.call(box.querySelectorAll('a'));
        if(!items.length)return;
        e.preventDefault();
        var i=-1;items.forEach(function(x,ix){if(x.classList.contains('active'))i=ix;});
        i=e.key==='ArrowDown'?(i+1)%items.length:(i-1+items.length)%items.length;
        items.forEach(function(x){x.classList.remove('active');});
        items[i].classList.add('active');items[i].scrollIntoView({block:'nearest'});
      }
      if(e.key==='Enter'&&box&&!box.hidden){
        var act=box.querySelector('a.active')||box.querySelector('a');
        if(act){e.preventDefault();location.href=act.getAttribute('href');}
      }
    });
  }
  var menu=document.getElementById('menu');
  if(menu)menu.addEventListener('click',function(){
    var open=document.body.classList.toggle('menu-open');
    menu.setAttribute('aria-expanded',open?'true':'false');
  });
  var btn=document.getElementById('theme');
  if(btn)btn.addEventListener('click',function(){
    var next=document.documentElement.dataset.theme==='dark'?'light':'dark';
    document.documentElement.dataset.theme=next;
    try{localStorage.setItem('docs-theme',next);}catch(e){}
  });
  document.addEventListener('click',function(e){
    var b=e.target&&e.target.closest?e.target.closest('.code-copy'):null;
    if(!b)return;
    var block=b.closest('.codeblock'),pre=block?block.querySelector('pre'):null;
    if(!pre)return;
    var text=pre.innerText||pre.textContent||'';
    function done(){b.textContent='Copied';setTimeout(function(){b.textContent='Copy';},1500);}
    if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(done,function(){fallback(text);done();});}
    else{fallback(text);done();}
    function fallback(t){var ta=document.createElement('textarea');ta.value=t;ta.setAttribute('readonly','');ta.style.position='absolute';ta.style.left='-9999px';document.body.appendChild(ta);ta.select();try{document.execCommand('copy');}catch(err){}document.body.removeChild(ta);}
  });
})();