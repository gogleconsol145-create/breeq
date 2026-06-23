document.addEventListener('DOMContentLoaded', () => {
  initNav();
  initRipple();
  initReveal();
  initToasts();
});

function initNav() {
  document.querySelectorAll('.sidebar-link').forEach(link => {
    link.addEventListener('click', e => {
      const href = link.getAttribute('href');
      if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;
      if (e.metaKey || e.ctrlKey) return;
      if (window.innerWidth <= 768) closeSidebar();
    });
  });
  window.addEventListener('pageshow', () => {
    document.body.style.opacity = '1';
  });
}

function initRipple() {
  document.addEventListener('click', e => {
    const btn = e.target.closest('.btn');
    if (!btn) return;
    const ripple = document.createElement('span');
    ripple.className = 'ripple';
    const rect = btn.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    ripple.style.width = ripple.style.height = size + 'px';
    ripple.style.left = (e.clientX - rect.left - size / 2) + 'px';
    ripple.style.top = (e.clientY - rect.top - size / 2) + 'px';
    btn.appendChild(ripple);
    setTimeout(() => ripple.remove(), 500);
  });
}

function initReveal() {
  const obs = new IntersectionObserver(entries => {
    entries.forEach((entry, i) => {
      if (entry.isIntersecting) {
        setTimeout(() => {
          entry.target.style.opacity = '1';
          entry.target.style.transform = 'translateY(0)';
        }, i * 50);
        obs.unobserve(entry.target);
      }
    });
  }, { threshold: 0.05, rootMargin: '0px 0px -20px 0px' });
  document.querySelectorAll('.card, .tcard, .bnode, .stat-card, .lb-row').forEach(el => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(10px)';
    el.style.transition = 'opacity 0.4s ease, transform 0.4s ease';
    obs.observe(el);
  });
}

function reinitReveal() {
  setTimeout(() => initReveal(), 50);
}

function showModal(html) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = '<div class="modal page-enter">' + html + '</div>';
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
  document.body.appendChild(overlay);
  return overlay.querySelector('.modal');
}

/* ─── Confirmation Modal ────────────────────────────────────────────────── */
function confirmModal(msg) {
  return new Promise(function(resolve) {
    var m = showModal(`
      <p style="font-size:14px;color:var(--text2);margin-bottom:20px;line-height:1.7;">${msg}</p>
      <div style="display:flex;gap:8px;">
        <button class="btn btn-red btn-full" id="cfm-yes"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" width="14" height="14"><polyline points="20 6 9 17 4 12"/></svg> نعم</button>
        <button class="btn btn-ghost btn-full" id="cfm-no">إلغاء</button>
      </div>
    `);
    document.getElementById('cfm-yes').onclick = function() { closeModal(); resolve(true); };
    document.getElementById('cfm-no').onclick = function() { closeModal(); resolve(false); };
  });
}

/* ─── Confetti ──────────────────────────────────────────────────────────── */
function showConfetti() {
  var colors = ['#ef4444','#3b82f6','#22c55e','#f59e0b','#a855f7','#ec4899'];
  for (var i = 0; i < 80; i++) {
    var el = document.createElement('div');
    el.style.cssText = 'position:fixed;width:8px;height:8px;z-index:9999;pointer-events:none;border-radius:2px;top:-10px;left:' + (Math.random() * 100) + 'vw;background:' + colors[Math.floor(Math.random() * colors.length)] + ';animation:confettiFall ' + (1.5 + Math.random() * 2) + 's linear forwards;animation-delay:' + (Math.random() * 0.5) + 's;opacity:0.9;';
    document.body.appendChild(el);
    setTimeout(function(){ el.remove(); }, 4000);
  }
}

function closeModal() {
  document.querySelectorAll('.modal-overlay').forEach(el => el.remove());
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeModal();
});

/* ─── Toast Notification System ──────────────────────────────────────────── */
function initToasts() {
  if (!document.querySelector('.toast-container')) {
    var c = document.createElement('div');
    c.className = 'toast-container';
    c.id = 'toastContainer';
    document.body.appendChild(c);
  }
}
function showToast(msg, type) {
  type = type || 'info';
  var c = document.getElementById('toastContainer');
  if (!c) { initToasts(); c = document.getElementById('toastContainer'); }
  var t = document.createElement('div');
  t.className = 'toast toast-' + type;
  t.textContent = msg;
  c.appendChild(t);
  setTimeout(function(){ if(t.parentNode) t.remove(); }, 4000);
}
function showError(msg) { showToast(msg, 'error'); }
function showSuccess(msg) { showToast(msg, 'success'); }
function showInfo(msg) { showToast(msg, 'info'); }
function showWarning(msg) { showToast(msg, 'warning'); }

/* ─── Search History ──────────────────────────────────────────────────────── */
function saveSearch(q) {
  if (!q || q.length < 2) return;
  var h = JSON.parse(localStorage.getItem('bariq-searches') || '[]');
  h = h.filter(function(s){ return s !== q; });
  h.unshift(q);
  if (h.length > 10) h = h.slice(0, 10);
  localStorage.setItem('bariq-searches', JSON.stringify(h));
}
function getSearchHistory() {
  return JSON.parse(localStorage.getItem('bariq-searches') || '[]');
}
function showSearchSuggestions(input) {
  var existing = document.getElementById('searchSuggest');
  if (existing) existing.remove();
  var q = input.value.trim();
  var h = getSearchHistory().filter(function(s){ return s !== q; });
  if (!q && h.length === 0) return;
  var div = document.createElement('div');
  div.id = 'searchSuggest';
  div.style.cssText = 'position:absolute;top:100%;left:0;right:0;background:var(--glass-strong);backdrop-filter:blur(16px);border:1px solid var(--glass-border);border-radius:var(--radius-sm);z-index:50;margin-top:4px;overflow:hidden;box-shadow:var(--shadow-lg);';
  var items = q ? [] : h;
  if (q) {
    div.innerHTML = '<div style="padding:8px 12px;font-size:11px;color:var(--text4);font-weight:700;">اضغط Enter للبحث</div>';
  }
  if (h.length > 0) {
    div.innerHTML += '<div style="padding:6px 12px;font-size:10px;color:var(--text4);">آخر عمليات البحث</div>';
    h.slice(0, 5).forEach(function(s){
      div.innerHTML += '<div style="padding:6px 12px;font-size:12px;cursor:pointer;display:flex;align-items:center;gap:8px;" onclick="document.getElementById(\'tbSearchInput\').value=\''+s.replace(/'/g,"\\'")+'\';document.getElementById(\'tbSearchInput\').dispatchEvent(new Event(\'input\'));this.parentElement.remove();"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12" style="opacity:0.3;"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.34-4.34"/></svg>'+s+'</div>';
    });
  }
  input.parentNode.style.position = 'relative';
  input.parentNode.appendChild(div);
}
document.addEventListener('click', function(e){
  if (!e.target.closest('#tbSearch')) {
    var el = document.getElementById('searchSuggest');
    if (el) el.remove();
  }
});

/* ─── Skeleton Loader ────────────────────────────────────────────────────── */
function showSkeleton(container, count) {
  count = count || 3;
  var html = '';
  for (var i = 0; i < count; i++) {
    html += '<div class="skel skel-card" style="animation-delay:' + (i * 0.1) + 's"></div>';
  }
  container.innerHTML = html;
}
