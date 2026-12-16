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

  var box=document.getElementById('team');if(!box)return;
  function esc(s){return String(s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function pic(u){
  u=(u||'').trim();
  if(!u)return '';

  if(/drive\.google\.com|drive\.usercontent\.google\.com|docs\.google\.com/i.test(u)){
    var m=/\/d\/([\w-]+)/.exec(u)||/[?&]id=([\w-]+)/.exec(u);
    if(m)return 'https://drive.google.com/thumbnail?id='+m[1]+'&sz=w1000';
  }

  if(/^https:\/\//i.test(u))return u;

  if(/^[\w\-.\/]+\.(jpe?g|png|webp|gif)$/i.test(u)){
    return '/' + u.replace(/^\/+/, '');
  }

  return '';
}
 var uid=0;

function ini(s){
  return String(s||'').trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0,2)
    .map(function(w){return w.charAt(0)})
    .join('')
    .toUpperCase();
}
  function card(p){
    var id='bio'+(++uid),nm=esc(p.name);
    if(/^https?:\/\//i.test(p.linkedin))nm='<a class="mli" href="'+esc(p.linkedin)+'" target="_blank" rel="noopener noreferrer" title="View '+esc(p.name)+' on LinkedIn">'+nm+'</a>';
    var src=pic(p.photo),inner=src?'<img src="'+esc(src)+'" alt="'+esc(p.name)+'" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.textContent=this.alt.split(\' \').filter(Boolean).map(function(w,i,a){return (i==0||i==a.length-1)?w[0]:\'\'}).join(\'\').toUpperCase()">':esc(ini(p.name));
    var has=!!p.bio,
      av=has?'<button type="button" class="tav has" aria-expanded="false" aria-controls="'+id+'" title="Tap to read the bio">'+inner+'</button>':'<div class="tav">'+inner+'</div>';
    return '<article class="tcardm">'+av+'<h3>'+nm+'</h3>'+(p.role?'<div class="trole">'+esc(p.role)+'</div>':'')+(p.country?'<span class="tpin">\ud83d\udccd '+esc(p.country)+'</span>':'')
      +(has?'<span class="thint">Tap the photo to read the bio</span><div class="tbiowrap" id="'+id+'"><div class="tbio"><p>'+esc(p.bio).replace(/\n+/g,'</p><p>')+'</p></div></div>':'')+'</article>'}
  function render(items){var order=[];items.forEach(function(p){if(order.indexOf(p.group)<0)order.push(p.group)});
    box.innerHTML=order.map(function(g){return (g?'<h2 class="tgroup">'+esc(g)+'</h2>':'')+'<div class="tgrid">'+items.filter(function(p){return p.group===g}).map(card).join('')+'</div>'}).join('')}
  box.addEventListener('click',function(e){var b=e.target.closest('.tav.has');if(!b||!box.contains(b))return;
    var c=b.closest('.tcardm'),o=c.classList.toggle('open');b.setAttribute('aria-expanded',o);
    var h=c.querySelector('.thint');if(h)h.textContent=o?'Tap the photo again to close':'Tap the photo to read the bio'});
  function parse(t){var rows=[],row=[],f='',q=false,i=0,c;
    for(;i<t.length;i++){c=t[i];
      if(q){if(c==='"'){if(t[i+1]==='"'){f+='"';i++}else q=false}else f+=c}
      else if(c==='"')q=true;else if(c===','){row.push(f);f=''}
      else if(c==='\n'||c==='\r'){if(c==='\r'&&t[i+1]==='\n')i++;row.push(f);f='';rows.push(row);row=[]}else f+=c}
    if(f!==''||row.length){row.push(f);rows.push(row)}return rows}
  var url=(window.GK_SHEETS||{}).team;if(!url)return;
  function apply(t){
    var rows=parse(t).filter(function(r){return r.join('').trim()!==''});if(rows.length<2)return;
    var H=rows[0].map(function(h){return h.trim().toLowerCase()}),ix=function(n){return H.indexOf(n)};if(ix('name')<0)return;
    var items=rows.slice(1).map(function(r){var g=function(n){var i=ix(n);return i<0?'':(r[i]||'').trim()};
      return {group:g('group'),name:g('name'),role:g('role'),country:g('country'),bio:g('bio'),linkedin:g('linkedin'),photo:g('photo')}}).filter(function(x){return x.name});
    if(items.length){render(items);return true}
  }
  gkLoad('team',url,apply,null,function(on){box.style.setProperty('--gkh','420px');box.classList.toggle('gk-wait',on)});
})();
