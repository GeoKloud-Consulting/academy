(function(){
  /* ---- fast loading: show the last saved sheet instantly, refresh quietly; shimmer instead of stale content ---- */
  (function(){if(document.getElementById('gk-wait-css'))return;var s=document.createElement('style');s.id='gk-wait-css';
    s.textContent='.gk-wait{position:relative;min-height:var(--gkh,240px)}.gk-wait>*{visibility:hidden}.gk-wait::before{content:"";position:absolute;inset:0;border-radius:14px;background:linear-gradient(90deg,#eaf0fb 25%,#f6f9ff 40%,#eaf0fb 60%);background-size:300% 100%;animation:gkshim 1.3s ease-in-out infinite}@keyframes gkshim{0%{background-position:100% 0}100%{background-position:0 0}}@media (prefers-reduced-motion:reduce){.gk-wait::before{animation:none}}';
    document.head.appendChild(s)})();
  function gkHash(s){var x=0;for(var i=0;i<s.length;i++)x=(x*31+s.charCodeAt(i))|0;return x}
  function gkLoad(key,url,apply,onFail,skel){
    var ck='gk:'+key+':'+gkHash(url),cached=null,shown=false,finished=false;
    try{cached=localStorage.getItem(ck)}catch(e){}
    if(cached){try{shown=!!apply(cached)}catch(e){}}
    if(!shown&&skel)skel(true);
    var timer=setTimeout(function(){if(finished)return;finished=true;if(skel)skel(false);if(!shown&&onFail)onFail()},8000);
    fetch(url+(url.indexOf('?')>-1?'&':'?')+'t='+Date.now(),{cache:'no-store'}).then(function(r){if(!r.ok)throw 0;return r.text()}).then(function(t){
      clearTimeout(timer);finished=true;var ok=shown;
      if(t!==cached){ok=false;try{ok=!!apply(t)}catch(e){}if(ok){shown=true;try{localStorage.setItem(ck,t)}catch(e){}}}
      if(skel)skel(false);if(!ok&&onFail)onFail();
    }).catch(function(){clearTimeout(timer);if(!finished){finished=true;if(skel)skel(false);if(!shown&&onFail)onFail()}});
  }

  var sec=document.getElementById('videos');if(!sec)return;
  var grid=document.getElementById('vgrid'),filt=document.getElementById('vfilters'),empty=document.getElementById('vempty');
  function esc(s){return String(s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
  function vid(u){u=(u||'').trim();var m=/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/))([\w-]{11})(?![\w-])/.exec(u);return m?m[1]:''}
  function thumbFix(img,id){img.onerror=function(){img.onerror=function(){img.style.display='none'};img.src='https://i.ytimg.com/vi/'+id+'/hqdefault.jpg'};
    img.onload=function(){if(img.naturalWidth&&img.naturalWidth<200&&img.src.indexOf('maxres')>-1){img.onload=null;img.src='https://i.ytimg.com/vi/'+id+'/hqdefault.jpg'}}}
  function card(v){return '<a class="vcard" href="https://www.youtube.com/watch?v='+v.id+'" data-id="'+v.id+'" data-title="'+esc(v.title)+'" target="_blank" rel="noopener noreferrer">'
    +'<div class="vthumb"><img data-id="'+v.id+'" src="https://i.ytimg.com/vi/'+v.id+'/maxresdefault.jpg" alt="" loading="lazy"><span class="vplay" aria-hidden="true"></span></div>'
    +'<div class="vbody">'+(v.category?'<span class="vcat">'+esc(v.category)+'</span>':'')+'<h3>'+esc(v.title)+'</h3>'+(v.description?'<p>'+esc(v.description)+'</p>':'')+'</div></a>'}
  function render(items){
    var cats=[];items.forEach(function(v){if(v.category&&cats.indexOf(v.category)<0)cats.push(v.category)});
    function show(c){grid.innerHTML=items.filter(function(v){return !c||v.category===c}).map(card).join('');
      Array.prototype.forEach.call(grid.querySelectorAll('img[data-id]'),function(i){thumbFix(i,i.dataset.id)});
      Array.prototype.forEach.call(filt.children,function(b){b.classList.toggle('on',(b.dataset.c||'')===(c||''))})}
    filt.innerHTML='';
    if(cats.length>1){['All'].concat(cats).forEach(function(c,i){var b=document.createElement('button');b.type='button';b.textContent=c;b.dataset.c=i?c:'';b.addEventListener('click',function(){show(i?c:'')});filt.appendChild(b)})}
    empty.hidden=true;grid.hidden=false;show('')}
  // ---- player window ----
  var modal=document.createElement('div');modal.className='vmodal';modal.hidden=true;
  modal.innerHTML='<div class="vdialog" role="dialog" aria-modal="true" aria-label="Video player"><button type="button" class="vclose" aria-label="Close video">&times;</button><div class="vframe"></div><div class="vcap"></div></div>';
  document.body.appendChild(modal);
  var frame=modal.querySelector('.vframe'),cap=modal.querySelector('.vcap'),closeBtn=modal.querySelector('.vclose'),opener=null;
  function open(id,title,from){opener=from;cap.innerHTML='<strong>'+esc(title)+'</strong> <a href="https://www.youtube.com/watch?v='+id+'" target="_blank" rel="noopener noreferrer">Watch on YouTube</a>';
    frame.innerHTML='<iframe src="https://www.youtube-nocookie.com/embed/'+id+'?autoplay=1&rel=0" title="'+esc(title)+'" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>';
    modal.hidden=false;document.body.style.overflow='hidden';closeBtn.focus()}
  function close(){modal.hidden=true;frame.innerHTML='';document.body.style.overflow='';if(opener&&opener.focus)opener.focus()}
  closeBtn.addEventListener('click',close);modal.addEventListener('click',function(e){if(e.target===modal)close()});
  document.addEventListener('keydown',function(e){if(e.key==='Escape'&&!modal.hidden)close()});
  grid.addEventListener('click',function(e){var a=e.target.closest('.vcard');if(!a||e.metaKey||e.ctrlKey||e.shiftKey||e.button===1)return;e.preventDefault();open(a.dataset.id,a.dataset.title,a)});
  // ---- data from the sheet ----
  function parse(t){var rows=[],row=[],f='',q=false,i=0,c;
    for(;i<t.length;i++){c=t[i];
      if(q){if(c==='"'){if(t[i+1]==='"'){f+='"';i++}else q=false}else f+=c}
      else if(c==='"')q=true;else if(c===','){row.push(f);f=''}
      else if(c==='\n'||c==='\r'){if(c==='\r'&&t[i+1]==='\n')i++;row.push(f);f='';rows.push(row);row=[]}else f+=c}
    if(f!==''||row.length){row.push(f);rows.push(row)}return rows}
  var url=(window.GK_SHEETS||{}).videos;if(!url)return;
  function apply(t){
    var rows=parse(t).filter(function(r){return r.join('').trim()!==''});if(rows.length<2)return;
    var H=rows[0].map(function(h){return h.trim().toLowerCase()});
    function col(){for(var a=0;a<arguments.length;a++){var i=H.indexOf(arguments[a]);if(i>-1)return i}return -1}
    var iT=col('title','video title'),iL=col('link','video link','url','video url'),iC=col('category','course','topic'),iD=col('description','summary');
    if(iL<0)return;
    var items=rows.slice(1).map(function(r){var g=function(i){return i<0?'':(r[i]||'').trim()},id=vid(g(iL));
      return id?{id:id,title:g(iT)||'Video lesson',category:g(iC),description:g(iD)}:null}).filter(Boolean);
    if(items.length){render(items);return true}
  }
  gkLoad('videos',url,apply,null,function(on){if(on){empty.hidden=true;grid.hidden=false;grid.style.setProperty('--gkh','260px');grid.innerHTML='<div></div>';grid.classList.add('gk-wait')}else{grid.classList.remove('gk-wait');if(!grid.querySelector('.vcard')){grid.hidden=true;grid.innerHTML='';empty.hidden=false}}});
})();
