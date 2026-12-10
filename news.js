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

  var box=document.getElementById('newsfeed');if(!box)return;
  var SEED=[{"date": "2026-12", "category": "Announcement", "title": "Welcome to the new GeoKloud website", "summary": "Our new website is live, with a globe of the 15 countries our learners come from, a page for every training track, weekly work from our mentees, and ways to partner with us or donate.", "link": "index.html", "image": ""}, {"date": "2026", "category": "Cohorts", "title": "Cohort 2 of our mentorship programme is underway", "summary": "29 mentees and 9 mentors are building GIS and remote sensing skills together, and sharing their work on LinkedIn every week.", "link": "blog-cohort-2.html", "image": ""}, {"date": "2026", "category": "Partners", "title": "TomTom and Esri support our cohorts", "summary": "TomTom partnered with both Cohort 1 and Cohort 2, and Esri joined Cohort 2. Thank you to the organisations helping our learners grow.", "link": "partner.html", "image": ""}, {"date": "2026-05-29", "category": "Training", "title": "SAE 2026 training: five days, five tracks", "summary": "Our Skill Acquisition Empowerment 2026 training ran from 25 to 29 May as live evening sessions on Zoom, across GIS, Web Development, AI Prompting & Video Automation, Video Editing and Cybersecurity.", "link": "academy.html", "image": ""}];
  function esc(s){return String(s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
  var MON=['January','February','March','April','May','June','July','August','September','October','November','December'];
  function key(d){var m;if(m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(d))return Date.UTC(+m[1],+m[2]-1,+m[3]);
    if(m=/^(\d{4})-(\d{2})$/.exec(d))return Date.UTC(+m[1],+m[2]-1,15);if(m=/^(\d{4})$/.exec(d))return Date.UTC(+m[1],5,30);
    var t=Date.parse(d);return isNaN(t)?null:t}
  function fmt(d){var m;if(m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(d))return +m[3]+' '+MON[+m[2]-1]+' '+m[1];
    if(m=/^(\d{4})-(\d{2})$/.exec(d))return MON[+m[2]-1]+' '+m[1];if(/^\d{4}$/.test(d))return d;
    var t=Date.parse(d);if(!isNaN(t)){var x=new Date(t);return x.getDate()+' '+MON[x.getMonth()]+' '+x.getFullYear()}return d}
  function okLink(u){return /^https?:\/\//i.test(u)||/^[\w\-.\/]+\.html(#[\w\-]*)?$/.test(u)}
  function card(it){
    function pic(u){u=(u||'').trim();if(!u)return '';
    if(/drive\.google\.com|drive\.usercontent\.google\.com|docs\.google\.com/i.test(u)){var m=/\/d\/([\w-]+)/.exec(u)||/[?&]id=([\w-]+)/.exec(u);if(m)return 'https://drive.google.com/thumbnail?id='+m[1]+'&sz=w1000'}
    if(/^https:\/\//i.test(u))return u;
    if(/^[\w\-.\/]+\.(jpe?g|png|webp|gif)$/i.test(u))return u;return ''}
    var ps=pic(it.image),img=ps?'<img src="'+esc(ps)+'" alt="" loading="lazy" referrerpolicy="no-referrer">':'';
    var ext=/^https?:/i.test(it.link),more=okLink(it.link)?'<a class="nmore" href="'+esc(it.link)+'"'+(ext?' target="_blank" rel="noopener noreferrer"':'')+'>Read more \u2192</a>':'';
    return '<article class="ncard" data-cat="'+esc(it.category)+'">'+img+'<div class="nbody"><div class="nmeta">'+(it.category?'<span class="ncat">'+esc(it.category)+'</span>':'')+(it.date?'<span>'+esc(fmt(it.date))+'</span>':'')+'</div><h3>'+esc(it.title)+'</h3><p>'+esc(it.summary).replace(/\n/g,'<br>')+'</p>'+more+'</article>'.replace('</article>','</div></article>')}
  function render(items){
    items=items.map(function(x,i){return {x:x,i:i,k:key(x.date)}}).sort(function(a,b){
      if(a.k===null&&b.k===null)return a.i-b.i;if(a.k===null)return 1;if(b.k===null)return -1;return b.k-a.k||a.i-b.i}).map(function(o){return o.x});
    var cats=[];items.forEach(function(x){if(x.category&&cats.indexOf(x.category)<0)cats.push(x.category)});
    var f=document.getElementById('nfilters');
    function show(c){box.innerHTML=items.filter(function(x){return !c||x.category===c}).map(card).join('');
      Array.prototype.forEach.call(f.children,function(b){b.classList.toggle('on',(b.dataset.c||'')===(c||''))})}
    f.innerHTML='';
    if(cats.length>1){['All'].concat(cats).forEach(function(c,i){var b=document.createElement('button');b.type='button';b.textContent=c;b.dataset.c=i?c:'';b.addEventListener('click',function(){show(i?c:'')});f.appendChild(b)})}
    show('');
  }
  function parse(t){var rows=[],row=[],f='',q=false,i=0,c;
    for(;i<t.length;i++){c=t[i];
      if(q){if(c==='"'){if(t[i+1]==='"'){f+='"';i++}else q=false}else f+=c}
      else if(c==='"')q=true;else if(c===','){row.push(f);f=''}
      else if(c==='\n'||c==='\r'){if(c==='\r'&&t[i+1]==='\n')i++;row.push(f);f='';rows.push(row);row=[]}else f+=c}
    if(f!==''||row.length){row.push(f);rows.push(row)}return rows}
  var url=(window.GK_SHEETS||{}).news;if(!url){render(SEED);return}
  function apply(t){
    var rows=parse(t).filter(function(r){return r.join('').trim()!==''});if(rows.length<2)return;
    var H=rows[0].map(function(h){return h.trim().toLowerCase()}),ix=function(n){return H.indexOf(n)};
    if(ix('title')<0)return;
    var items=rows.slice(1).map(function(r){var g=function(n){var i=ix(n);return i<0?'':(r[i]||'').trim()};
      return {date:g('date'),category:g('category'),title:g('title'),summary:g('summary'),link:g('link'),image:g('image')}}).filter(function(x){return x.title});
    if(items.length){render(items);return true}
  }
  gkLoad('news',url,apply,function(){render(SEED)},function(on){box.style.setProperty('--gkh','320px');box.classList.toggle('gk-wait',on)});
})();
