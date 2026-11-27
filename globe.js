(function(){
  var host=document.getElementById('globe');if(!host)return;
  var DATA=window.GK_COUNTRIES||{},names=Object.keys(DATA);
  var SHOW={"United States of America":"United States"};
  function label(n){return SHOW[n]||n}
  var chips=document.getElementById('gchips');
  function makeChips(onclick){
    if(!chips)return;chips.innerHTML='';
    names.forEach(function(n){var b=document.createElement('button');b.type='button';b.textContent=label(n);b.dataset.n=n;
      if(onclick)b.addEventListener('click',function(){onclick(n)});chips.appendChild(b)});
  }
  if(!window.d3||!window.topojson){makeChips();return}
  var W=400,tip=document.createElement('div');tip.className='g-tip';host.appendChild(tip);
  var svg=d3.select(host).append('svg').attr('viewBox','0 0 '+W+' '+W).attr('role','img')
    .attr('aria-label','Interactive globe highlighting the countries where GeoKloud has had participants');
  var proj=d3.geoOrthographic().scale(185).translate([W/2,W/2]).clipAngle(90).rotate([-8,-8]);
  var path=d3.geoPath(proj);
  svg.append('circle').attr('class','g-ocean').attr('cx',W/2).attr('cy',W/2).attr('r',185);
  var g=svg.append('g'),grat=g.append('path').datum(d3.geoGraticule10()).attr('fill','none').attr('stroke','rgba(255,255,255,.12)').attr('stroke-width',.5);
  var paths,auto=true,sel=null,dragging=false;
  var reduce=window.matchMedia&&matchMedia('(prefers-reduced-motion:reduce)').matches;
  function draw(){grat.attr('d',path);if(paths)paths.attr('d',path)}
  function showTip(ev,d){
    var n=d.properties.name,p=DATA[n];if(!p)return;
    var r=host.getBoundingClientRect(),x=(ev.clientX-r.left),y=(ev.clientY-r.top);
    tip.innerHTML=label(n)+'<small>'+p.join(' · ')+'</small>';
    tip.style.left=Math.min(Math.max(x-60,4),r.width-180)+'px';tip.style.top=Math.max(y-58,4)+'px';tip.style.opacity=1;
  }
  function rotateTo(n){
    var f=paths.data().filter(function(d){return d.properties.name===n})[0];if(!f)return;
    auto=false;sel=n;
    paths.classed('sel',function(d){return d.properties.name===n});
    chips&&Array.prototype.forEach.call(chips.children,function(c){c.classList.toggle('sel',c.dataset.n===n)});
    var c=d3.geoCentroid(f),r0=proj.rotate(),i=d3.interpolate(r0,[-c[0],-c[1]]);
    d3.transition().duration(900).tween('rotate',function(){return function(t){proj.rotate(i(t));draw()}});
  }
  fetch('vendor/countries-110m.json').then(function(r){return r.json()}).then(function(w){
    var feats=topojson.feature(w,w.objects.countries).features;
    paths=g.selectAll('path.c').data(feats).enter().append('path')
      .attr('class',function(d){return DATA[d.properties.name]?'c g-hit':'c g-land'})
      .on('mousemove',function(ev,d){showTip(ev,d)}).on('mouseleave',function(){tip.style.opacity=0})
      .on('click',function(ev,d){if(DATA[d.properties.name]){showTip(ev,d);rotateTo(d.properties.name)}});
    draw();makeChips(rotateTo);
    svg.call(d3.drag().on('start',function(){dragging=true;auto=false}).on('drag',function(ev){
      var r=proj.rotate(),k=.3;proj.rotate([r[0]+ev.dx*k,Math.max(-60,Math.min(60,r[1]-ev.dy*k))]);draw()}).on('end',function(){dragging=false}));
    if(!reduce)d3.timer(function(){if(auto&&!dragging){var r=proj.rotate();proj.rotate([r[0]+.18,r[1]]);draw()}});
    host.addEventListener('mouseleave',function(){tip.style.opacity=0});
  }).catch(function(){makeChips()});
})();
