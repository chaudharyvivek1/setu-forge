(function(){
  var side=document.getElementById('side'),q=document.getElementById('q');
  var current=document.body.dataset.page;
  if(side&&current){var a=side.querySelector('a[data-slug="'+current+'"]');if(a){a.classList.add('on');a.scrollIntoView({block:'center'});}}
  if(q&&side){
    var index=null;
    fetch('site/search.json').then(function(r){return r.json();}).then(function(rows){index=rows;}).catch(function(){});
    q.addEventListener('input',function(){
      var v=q.value.trim().toLowerCase();
      side.querySelectorAll('.group').forEach(function(g){
        var any=false;
        g.querySelectorAll('li').forEach(function(li){
          var slug=li.querySelector('a')?li.querySelector('a').dataset.slug:'';
          var text=li.textContent.toLowerCase();
          var hit=!v||text.indexOf(v)>=0;
          if(!hit&&index){
            var row=index.find(function(x){return x.s===slug;});
            if(row&&row.d&&row.d.toLowerCase().indexOf(v)>=0)hit=true;
          }
          li.classList.toggle('hide',!hit); if(hit)any=true;
        });
        g.classList.toggle('hide',!any);
      });
    });
    document.addEventListener('keydown',function(e){
      if(e.key==='/'&&document.activeElement!==q){e.preventDefault();q.focus();}
      if(e.key==='Escape'&&document.activeElement===q){q.value='';q.dispatchEvent(new Event('input'));q.blur();}
    });
  }
  var btn=document.getElementById('theme');
  if(btn)btn.addEventListener('click',function(){
    var next=document.documentElement.dataset.theme==='dark'?'light':'dark';
    document.documentElement.dataset.theme=next;
    try{localStorage.setItem('docs-theme',next);}catch(e){}
  });
})();