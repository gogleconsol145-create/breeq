(function(){
  var tourActive = false;
  var tourSteps = [];
  var curStep = 0;

  var template = [
    '#tourOverlay{position:fixed;inset:0;z-index:9998;background:rgba(0,0,0,0.55);transition:opacity 0.3s;opacity:0;pointer-events:none}',
    '#tourOverlay.show{opacity:1;pointer-events:auto}',
    '#tourSpot{position:fixed;z-index:9999;border-radius:10px;box-shadow:0 0 0 9999px rgba(0,0,0,0.6),0 0 0 2px rgba(255,255,255,0.08);transition:all 0.45s cubic-bezier(0.22,1,0.36,1);pointer-events:none}',
    '#tourCard{position:fixed;z-index:10000;background:#111827;border:1px solid rgba(255,255,255,0.06);border-radius:14px;padding:20px 22px;max-width:360px;width:90vw;box-shadow:0 20px 60px rgba(0,0,0,0.5);transition:all 0.45s cubic-bezier(0.22,1,0.36,1);opacity:0;transform:translateY(10px);pointer-events:none}',
    '#tourCard.show{opacity:1;transform:translateY(0);pointer-events:auto}',
    '#tourCard h3{margin:0 0 6px;font-size:16px;font-weight:900;color:#f1f5f9}',
    '#tourCard p{margin:0;font-size:13px;color:#94a3b8;line-height:1.7}',
    '#tourCard .tour-progress{font-size:11px;color:#64748b;margin-top:14px}',
    '#tourCard .tour-nav{display:flex;gap:8px;margin-top:12px}',
    '#tourCard .tour-nav button{flex:1;padding:9px 0;border-radius:10px;font-size:12px;font-weight:700;cursor:pointer;border:none;transition:all 0.2s}',
    '#tourCard .tour-skip{background:rgba(255,255,255,0.04);color:#64748b}',
    '#tourCard .tour-skip:hover{background:rgba(255,255,255,0.08);color:#94a3b8}',
    '#tourCard .tour-prev{background:rgba(255,255,255,0.04);color:#94a3b8}',
    '#tourCard .tour-prev:hover{background:rgba(255,255,255,0.08);color:#f1f5f9}',
    '#tourCard .tour-next{background:linear-gradient(135deg,#ff6600,#dc2626);color:#fff}',
    '#tourCard .tour-next:hover{transform:translateY(-1px);box-shadow:0 0 20px rgba(239,68,68,0.3)}',
    '#tourCard .tour-next:disabled{opacity:0.4;cursor:not-allowed;transform:none!important;box-shadow:none!important}',
    '#tourCard .tour-prev:disabled{opacity:0.3;cursor:not-allowed}',
    '#tourCard .tour-end{background:linear-gradient(135deg,#22c55e,#16a34a);color:#fff}',
    '#tourCard .tour-end:hover{transform:translateY(-1px);box-shadow:0 0 20px rgba(34,197,94,0.3)}',
    '@media(max-width:600px){#tourCard{max-width:88vw;padding:16px 18px}#tourCard h3{font-size:14px}#tourCard p{font-size:12px}}'
  ];

  function injectCSS() {
    var id = 'tour-style';
    if (document.getElementById(id)) return;
    var s = document.createElement('style');
    s.id = id;
    s.textContent = template.join('');
    document.head.appendChild(s);
  }

  function createElements() {
    if (document.getElementById('tourOverlay')) return;
    var ov = document.createElement('div');
    ov.id = 'tourOverlay';
    document.body.appendChild(ov);

    var sp = document.createElement('div');
    sp.id = 'tourSpot';
    document.body.appendChild(sp);

    var card = document.createElement('div');
    card.id = 'tourCard';
    card.innerHTML =
      '<h3 id="tourTitle"></h3>' +
      '<p id="tourDesc"></p>' +
      '<div class="tour-progress" id="tourProgress"></div>' +
      '<div class="tour-nav">' +
        '<button class="tour-skip" id="tourSkip">تخطي</button>' +
        '<button class="tour-prev" id="tourPrev">السابق</button>' +
        '<button class="tour-next" id="tourNext">التالي</button>' +
      '</div>';
    document.body.appendChild(card);
  }

  function getElement(sel) {
    if (typeof sel === 'string') return document.querySelector(sel);
    return sel;
  }

  function showTooltip(targetEl, step) {
    var card = document.getElementById('tourCard');
    document.getElementById('tourTitle').textContent = step.title || '';
    document.getElementById('tourDesc').textContent = step.text || '';
    document.getElementById('tourProgress').textContent = (curStep + 1) + ' / ' + tourSteps.length;

    var nextBtn = document.getElementById('tourNext');
    var prevBtn = document.getElementById('tourPrev');
    var skipBtn = document.getElementById('tourSkip');

    var isLast = curStep === tourSteps.length - 1;
    var isFirst = curStep === 0;

    nextBtn.textContent = isLast ? 'تم ✓' : 'التالي';
    nextBtn.className = isLast ? 'tour-end' : 'tour-next';
    nextBtn.disabled = false;
    prevBtn.textContent = 'السابق';
    prevBtn.style.display = isFirst ? 'none' : '';
    prevBtn.disabled = false;

    skipBtn.onclick = skipTour;
    prevBtn.onclick = function(){ goStep(curStep - 1); };
    nextBtn.onclick = function(){ if (isLast) finishTour(); else goStep(curStep + 1); };

    var tr = targetEl.getBoundingClientRect();
    var inView = (
      tr.top >= 0 && tr.left >= 0 &&
      tr.bottom <= (window.innerHeight || document.documentElement.clientHeight) &&
      tr.right <= (window.innerWidth || document.documentElement.clientWidth)
    );

    if (!inView) {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
      setTimeout(function(){ positionSpotlight(targetEl); }, 400);
    } else {
      positionSpotlight(targetEl);
    }

    card.classList.remove('show');
    setTimeout(function(){ card.classList.add('show'); }, 50);
  }

  function positionSpotlight(el) {
    var r = el.getBoundingClientRect();
    var spot = document.getElementById('tourSpot');
    var pad = 6;
    spot.style.left = (r.left - pad) + 'px';
    spot.style.top = (r.top - pad) + 'px';
    spot.style.width = (r.width + pad * 2) + 'px';
    spot.style.height = (r.height + pad * 2) + 'px';

    var card = document.getElementById('tourCard');
    var gap = 14;
    var preferBelow = window.innerHeight - r.bottom > 240;
    var preferAbove = r.top > 240;

    // Try to position tooltip near the element
    var cx = r.left + r.width / 2;
    var cardW = Math.min(360, window.innerWidth * 0.9);
    var cardLeft = Math.max(12, Math.min(window.innerWidth - cardW - 12, cx - cardW / 2));

    if (preferBelow || (!preferAbove && window.innerHeight - r.bottom > 120)) {
      card.style.top = (r.bottom + gap) + 'px';
      card.style.bottom = 'auto';
    } else {
      card.style.top = 'auto';
      card.style.bottom = (window.innerHeight - r.top + gap) + 'px';
    }
    card.style.left = cardLeft + 'px';
    card.style.right = 'auto';
  }

  function goStep(i, depth) {
    depth = depth || 0;
    if (depth > tourSteps.length) { skipTour(); return; }
    if (i < 0 || i >= tourSteps.length) return;
    var dir = i > curStep ? 1 : -1;
    curStep = i;
    var step = tourSteps[curStep];
    var el = getElement(step.sel);
    if (!el) {
      goStep(i + dir, depth + 1);
      return;
    }
    showTooltip(el, step);
  }

  function skipTour() {
    tourActive = false;
    var ov = document.getElementById('tourOverlay');
    var card = document.getElementById('tourCard');
    if (ov) { ov.classList.remove('show'); setTimeout(function(){ ov.style.display = 'none'; }, 300); }
    if (card) { card.classList.remove('show'); }
    try { localStorage.setItem('bariq-tour-done', '1'); } catch(e) {}
    // cleanup overlay later
  }

  function finishTour() {
    try { localStorage.setItem('bariq-tour-done', '1'); } catch(e) {}
    skipTour();
    showToast('🎉 تمت الجولة التعريفية! يمكنك إعادة تشغيلها من قائمة الملف الشخصي.', 'success');
  }

  function startTour(steps) {
    if (tourActive) return;
    tourSteps = steps || [];
    if (!tourSteps.length) return;
    tourActive = true;
    curStep = 0;

    injectCSS();
    createElements();

    var ov = document.getElementById('tourOverlay');
    ov.style.display = '';
    setTimeout(function(){ ov.classList.add('show'); }, 10);

    goStep(0);
  }

  window.startTour = startTour;

  var defaultSteps = [
    {
      sel: '#tbSearchInput',
      title: '🔍 البحث',
      text: 'ابحث عن البطولات بالاسم أو الكود السريع. اكتب كلمة مفتاحية أو كود البطولة المكون من 6 أحرف.'
    },
    {
      sel: '.filter-bar',
      title: '🎯 التصفية',
      text: 'فلترة البطولات حسب الحالة: المفتوحة (يمكنك الانضمام)، الجارية (بدأت بالفعل)، أو المنتهية.'
    },
    {
      sel: '#grid .tcard:first-child, .tournament-grid .tcard:first-child',
      title: '🏆 بطولة',
      text: 'اضغط على أي بطولة لعرض التفاصيل الكاملة: شجرة المباريات، المشاركين، الدردشة، والإحصائيات.'
    },
    {
      sel: 'a[href="/leaderboard"], a[href="/leaderboard.html"]',
      title: '👑 المتصدرون',
      text: 'تصفح قائمة أفضل اللاعبين بناءً على النقاط والإنجازات. هل ستكون في القمة؟'
    },
    {
      sel: 'a[href="/rankings"], a[href="/rankings.html"]',
      title: '💎 التصنيفات',
      text: 'استعرض نظام التصنيف والشارات. كل فوز يقرّبك من الشارة التالية!'
    },
    {
      sel: '#nav-create',
      title: '➕ إنشاء بطولة',
      text: 'أنشئ بطولتك الخاصة: اختر اللعبة، عدد الفرق، نظام المباريات، والجائزة. شارك الكود السريع مع اللاعبين.'
    }
  ];

  window.startAppTour = function(steps) {
    startTour(steps || defaultSteps);
  };
})();
