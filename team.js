(function(){
  var box=document.getElementById('team');if(!box)return;
  function esc(s){return String(s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
  function ini(n){var w=n.trim().split(/\s+/);return ((w[0]||'')[0]||'').toUpperCase()+((w[w.length-1]||'')[0]||'').toUpperCase()}
  function card(p){
    var nm=esc(p.name);if(/^https?:\/\//i.test(p.linkedin))nm='<a class="mli" href="'+esc(p.linkedin)+'" target="_blank" rel="noopener noreferrer" title="View '+esc(p.name)+' on LinkedIn">'+nm+'</a>';
    var av=/^https:\/\//i.test(p.photo)?'<img src="'+esc(p.photo)+'" alt="" loading="lazy">':esc(ini(p.name));
    return '<article class="tcardm"><div class="tav">'+av+'</div><div class="tinfo"><h3>'+nm+'</h3>'+(p.role?'<div class="trole">'+esc(p.role)+'</div>':'')+(p.country?'<span class="tpin">\ud83d\udccd '+esc(p.country)+'</span>':'')+(p.bio?'<p class="tbio">'+esc(p.bio).replace(/\n/g,'<br>')+'</p>':'')+'</div></article>'}
  function render(items){var order=[];items.forEach(function(p){if(order.indexOf(p.group)<0)order.push(p.group)});
    box.innerHTML=order.map(function(g){return (g?'<h2 class="tgroup">'+esc(g)+'</h2>':'')+'<div class="tgrid">'+items.filter(function(p){return p.group===g}).map(card).join('')+'</div>'}).join('')}
  function parse(t){var rows=[],row=[],f='',q=false,i=0,c;
    for(;i<t.length;i++){c=t[i];
      if(q){if(c==='"'){if(t[i+1]==='"'){f+='"';i++}else q=false}else f+=c}
      else if(c==='"')q=true;else if(c===','){row.push(f);f=''}
      else if(c==='\n'||c==='\r'){if(c==='\r'&&t[i+1]==='\n')i++;row.push(f);f='';rows.push(row);row=[]}else f+=c}
    if(f!==''||row.length){row.push(f);rows.push(row)}return rows}
  var url=(window.GK_SHEETS||{}).team;if(!url)return;
  fetch(url+(url.indexOf('?')>-1?'&':'?')+'t='+Date.now(),{cache:'no-store'}).then(function(r){if(!r.ok)throw 0;return r.text()}).then(function(t){
    var rows=parse(t).filter(function(r){return r.join('').trim()!==''});if(rows.length<2)return;
    var H=rows[0].map(function(h){return h.trim().toLowerCase()}),ix=function(n){return H.indexOf(n)};if(ix('name')<0)return;
    var items=rows.slice(1).map(function(r){var g=function(n){var i=ix(n);return i<0?'':(r[i]||'').trim()};
      return {group:g('group'),name:g('name'),role:g('role'),country:g('country'),bio:g('bio'),linkedin:g('linkedin'),photo:g('photo')}}).filter(function(x){return x.name});
    if(items.length)render(items);
  }).catch(function(){});
})();
