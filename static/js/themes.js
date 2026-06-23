var BariqThemes = [
  { id:'dark',      name:'داكن',       icon:'🌙', bg:'#070b15', desc:'الوضع الافتراضي الأنيق' },
  { id:'light',     name:'نهاري',      icon:'☀️', bg:'#f0f2f5', desc:'ساطع ونظيف' },
  { id:'midnight',  name:'منتصف الليل',icon:'🌜', bg:'#0a0e1a', desc:'أزرق غامق مع لمسات ني온' },
  { id:'neon',      name:'نيون',       icon:'⚡', bg:'#000000', desc:'نيون نقي على أسود' },
  { id:'royal',     name:'ملكي',       icon:'👑', bg:'#0d0a1a', desc:'ذهبي مع أرجواني فاخر' },
  { id:'emerald',   name:'زمرد',       icon:'🍀', bg:'#08140c', desc:'أخضر غامق طبيعي' },
  { id:'ocean',     name:'محیت',       icon:'🌊', bg:'#030d1a', desc:'أزرق عميق مع فيروزي' },
  { id:'sunset',    name:'غروب',       icon:'🌅', bg:'#120a08', desc:'برتقالي دافئ مع وردي' },
  { id:'cyber',     name:'سايبر',      icon:'🎮', bg:'#050510', desc:'كهربائي مستقبلي' },
  { id:'retro',     name:'ريترو',      icon:'🎯', bg:'#1a1410', desc:'بني دافئ حنيني' },
  { id:'amethyst',  name:'جمشت',       icon:'💎', bg:'#0e0818', desc:'بنفسجي أنيق' },
  { id:'ruby',      name:'یاقوت',      icon:'🔴', bg:'#0a0406', desc:'أحمر قاني جريء' },
];

var currentTheme = 'dark';

function applyTheme(id) {
  var t = BariqThemes.find(function(x){ return x.id === id; }) || BariqThemes[0];
  currentTheme = t.id;
  document.documentElement.setAttribute('data-theme', t.id);
  localStorage.setItem('bariq-theme', t.id);
  var btn = document.getElementById('themeBtn');
  if (btn) btn.innerHTML = t.icon;
}

function loadSavedTheme() {
  var saved = localStorage.getItem('bariq-theme');
  if (!saved) {
    if (localStorage.getItem('bariq-light') === '1') { saved = 'light'; localStorage.removeItem('bariq-light'); }
    else { saved = 'dark'; }
  }
  applyTheme(saved);
}

function buildThemeMenu() {
  var menu = document.createElement('div');
  menu.id = 'themeMenu';
  menu.className = 'theme-menu';
  menu.innerHTML = BariqThemes.map(function(t){
    var active = t.id === currentTheme ? ' theme-menu-item-active' : '';
    return '<div class="theme-menu-item' + active + '" data-theme-id="' + t.id + '"><span class="theme-menu-icon">' + t.icon + '</span><span class="theme-menu-name">' + t.name + '</span><span class="theme-menu-desc">' + t.desc + '</span></div>';
  }).join('');
  menu.addEventListener('click', function(ev) {
    var item = ev.target.closest('.theme-menu-item');
    if (item) {
      applyTheme(item.getAttribute('data-theme-id'));
      closeThemeMenu();
    }
  });
  document.body.appendChild(menu);
  return menu;
}

function showThemeMenu(btn) {
  var menu = document.getElementById('themeMenu') || buildThemeMenu();
  var rect = btn.getBoundingClientRect();
  var menuW = 220;
  var left = Math.max(8, rect.left + rect.width - menuW);
  menu.style.left = left + 'px';
  menu.style.top = (rect.bottom + 6) + 'px';
  menu.style.display = 'block';
  menu.style.transform = 'scale(0.92) translateY(-6px)';
  menu.style.opacity = '0';
  setTimeout(function() {
    menu.style.transform = 'scale(1) translateY(0)';
    menu.style.opacity = '1';
  }, 10);
}

function toggleThemeDropdown(e) {
  var menu = document.getElementById('themeMenu');
  if (menu && menu.style.display === 'block') { closeThemeMenu(); return; }
  var btn = e.currentTarget || document.getElementById('themeBtn');
  showThemeMenu(btn);
}

function closeThemeMenu() {
  var menu = document.getElementById('themeMenu');
  if (menu) {
    menu.style.transform = 'scale(0.92) translateY(-6px)';
    menu.style.opacity = '0';
    setTimeout(function() { menu.style.display = 'none'; }, 150);
  }
}

document.addEventListener('DOMContentLoaded', function(){
  loadSavedTheme();
});

document.addEventListener('click', function(e) {
  var menu = document.getElementById('themeMenu');
  var btn = document.getElementById('themeBtn');
  if (menu && menu.style.display === 'block' && !menu.contains(e.target) && !btn.contains(e.target)) {
    closeThemeMenu();
  }
});
