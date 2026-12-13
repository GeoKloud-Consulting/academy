(function () {
  'use strict';
  var burger = document.querySelector('.burger');
  var menu = document.querySelector('.menu');
  if (!menu) return;

  if (burger) {
    burger.addEventListener('click', function () {
      var isOpen = menu.classList.toggle('show');
      burger.setAttribute('aria-expanded', String(isOpen));
      burger.setAttribute('aria-label', isOpen ? 'Close navigation menu' : 'Open navigation menu');
    });
  }

  function closeSubmenus(except) {
    menu.querySelectorAll('li.has-sub.open').forEach(function (item) {
      if (item !== except) {
        item.classList.remove('open');
        var trigger = item.querySelector('button.dd');
        if (trigger) trigger.setAttribute('aria-expanded', 'false');
      }
    });
  }

  menu.querySelectorAll('button.dd').forEach(function (button) {
    button.addEventListener('click', function () {
      var item = button.parentElement;
      var open = !item.classList.contains('open');
      closeSubmenus(item);
      item.classList.toggle('open', open);
      button.setAttribute('aria-expanded', String(open));
    });
  });

  document.addEventListener('click', function (event) {
    if (!event.target.closest('.site-nav')) closeSubmenus();
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      closeSubmenus();
      if (menu.classList.contains('show')) {
        menu.classList.remove('show');
        if (burger) {
          burger.setAttribute('aria-expanded', 'false');
          burger.setAttribute('aria-label', 'Open navigation menu');
          burger.focus();
        }
      }
    }
  });

  menu.querySelectorAll('a').forEach(function (link) {
    link.addEventListener('click', function () {
      if (menu.classList.contains('show')) {
        menu.classList.remove('show');
        if (burger) {
          burger.setAttribute('aria-expanded', 'false');
          burger.setAttribute('aria-label', 'Open navigation menu');
        }
      }
    });
  });

  window.addEventListener('resize', function () {
    if (window.innerWidth > 900) {
      menu.classList.remove('show');
      if (burger) {
        burger.setAttribute('aria-expanded', 'false');
        burger.setAttribute('aria-label', 'Open navigation menu');
      }
    }
  });
})();
