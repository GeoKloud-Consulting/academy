(function(){
  var b=document.querySelector('.burger'),m=document.querySelector('.menu');
  if(b&&m){b.addEventListener('click',function(){var o=m.classList.toggle('show');b.setAttribute('aria-expanded',o)})}
  document.querySelectorAll('.menu button.dd').forEach(function(btn){
    btn.addEventListener('click',function(){var li=btn.parentElement,o=li.classList.toggle('open');btn.setAttribute('aria-expanded',o)})
  });
  document.addEventListener('click',function(e){if(!e.target.closest('.menu li.has-sub'))document.querySelectorAll('.menu li.open').forEach(function(l){l.classList.remove('open')})});
})();
