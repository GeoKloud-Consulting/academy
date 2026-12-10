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

  var box=document.getElementById('cards');if(!box)return;
  var n=box.dataset.cohort,cfg=window.GK_SHEETS||{},url=cfg['cohort'+n];if(!url)return;
  function esc(s){return String(s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
  function parse(t){
    var rows=[],row=[],f='',q=false,i=0,c;
    for(;i<t.length;i++){c=t[i];
      if(q){if(c==='"'){if(t[i+1]==='"'){f+='"';i++}else q=false}else f+=c}
      else if(c==='"')q=true;
      else if(c===','){row.push(f);f=''}
      else if(c==='\n'||c==='\r'){if(c==='\r'&&t[i+1]==='\n')i++;row.push(f);f='';rows.push(row);row=[]}
      else f+=c}
    if(f!==''||row.length){row.push(f);rows.push(row)}
    return rows;
  }
  function ini(nm){var w=nm.trim().split(/\s+/);return ((w[0]||'')[0]||'').toUpperCase()+((w[w.length-1]||'')[0]||'').toUpperCase()}
  function isUrl(v){return /^https?:\/\//i.test(v)}
  function apply(t){
    var rows=parse(t).filter(function(r){return r.join('').trim()!==''});if(rows.length<2)return;
    var H=rows[0].map(function(h){return h.trim()}),idx={};H.forEach(function(h,i){idx[h.toLowerCase()]=i});
    if(idx['name']===undefined||idx['mentor']===undefined)return;
    var postCols=H.map(function(h,i){return /^(week|sm|capstone)/i.test(h)?i:-1}).filter(function(i){return i>=0});
    var hasStatus=idx['status']!==undefined,people=[];
    rows.slice(1).forEach(function(r){
      var nm=(r[idx['name']]||'').trim();if(!nm)return;
      var posts=[];postCols.forEach(function(i){var v=(r[i]||'').trim();if(!v)return;
        if(isUrl(v))posts.push([H[i],v]);else if(/^sm/i.test(H[i]))posts.push([H[i],null])});
      var li=idx['linkedin']!==undefined?(r[idx['linkedin']]||''):(idx['mentee linkedin']!==undefined?(r[idx['mentee linkedin']]||''):'');
      people.push({li:li.trim(),name:nm,mentor:(r[idx['mentor']]||'').trim(),mc:(r[idx['mentor country']]||'').trim(),ml:(r[idx['mentor linkedin']]||'').trim(),
        country:(r[idx['country']]||'').trim(),st:hasStatus?(r[idx['status']]||'').trim():'',off:hasStatus&&/^(dis|withdr|remov)/i.test((r[idx['status']]||'').trim()),posts:posts});
    });
    if(!people.length)return;
    var order=[];people.forEach(function(p){if(order.indexOf(p.mentor)<0)order.push(p.mentor)});
    var html='',npost=0,off=0;
    order.forEach(function(m){
      var mem=people.filter(function(p){return p.mentor===m});
      if(hasStatus)mem.sort(function(a,b){return (a.off?1:0)-(b.off?1:0)});
      var mc=mem.reduce(function(a,p){return a||p.mc},'')||(window.GK_MENTOR_COUNTRIES||{})[m]||'',ml=mem.reduce(function(a,p){return a||p.ml},'')||(window.GK_MENTORS||{})[m]||'',mn=isUrl(ml)?'<a class="mli" href="'+esc(ml)+'" target="_blank" rel="noopener noreferrer" title="View '+esc(m)+' on LinkedIn">'+esc(m)+'</a>':esc(m);
      html+='<div class="mentor-h"><div><small>Mentor</small><h3>'+mn+'</h3></div>'+(mc?'<span>📍 '+esc(mc)+'</span>':'')+'</div><div class="mgrid">';
      mem.forEach(function(p){
        if(p.off)off++;
        var badge=(hasStatus&&p.st)?' <span class="badge '+(p.off?'b-off':'b-on')+'">'+esc(p.st)+'</span>':'';
        var w=p.posts.length?p.posts.map(function(x){npost+=x[1]?1:0;
          return x[1]?'<a class="wk" href="'+esc(x[1])+'" target="_blank" rel="noopener noreferrer" aria-label="'+esc(p.name)+' — '+esc(x[0])+' LinkedIn post">'+esc(x[0])+'</a>':'<span class="wk done">'+esc(x[0])+' ✓</span>'}).join(''):'<span class="none">No submissions recorded</span>';
        html+='<article class="mcard'+(p.off?' off':'')+'"><div class="mtop"><div class="av">'+esc(ini(p.name))+'</div><div><h4>'+(isUrl(p.li)?'<a class="mli" href="'+esc(p.li)+'" target="_blank" rel="noopener noreferrer" title="View '+esc(p.name)+' on LinkedIn">'+esc(p.name)+'</a>':esc(p.name))+badge+'</h4><small>'+(p.country?'📍 '+esc(p.country):'&nbsp;')+'</small></div></div><div class="wks">'+w+'</div></article>';
      });
      html+='</div>';
    });
    box.innerHTML=html;
    var sb=document.getElementById('statsbox');
    if(sb){var s=function(a,b){return '<div><b>'+a+'</b><span>'+b+'</span></div>'};
      var pl={};people.forEach(function(p){if(p.st&&!p.off)pl[p.st]=1});var pk=Object.keys(pl),posLabel=pk.length===1?pk[0]:(pk.length?'Active':'Engaged');
      sb.innerHTML=hasStatus?s(people.length,'Mentees')+s(people.length-off,posLabel)+(off?s(off,'Disengaged'):'')+s(order.length,'Mentors')+s(npost,'LinkedIn posts')
        :s(people.length,'Mentees featured')+s(order.length,'Mentors')+s(npost,'LinkedIn posts')}
  return true}
  gkLoad('cohort'+n,url,apply,null,function(on){[box,document.getElementById('statsbox')].forEach(function(e){if(!e)return;e.style.setProperty('--gkh',e.id==='statsbox'?'96px':'420px');e.classList.toggle('gk-wait',on)})});
})();
