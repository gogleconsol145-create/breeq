let currentUser = null;

// Supabase auth state listener
if (typeof _supabase !== 'undefined') {
  _supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
      checkAuth();
    } else if (event === 'SIGNED_OUT') {
      currentUser = null;
      updateUI();
    }
  });
}

(async function initAuth() {
  // Check for Supabase session from OAuth redirect
  if (typeof _supabase !== 'undefined') {
    const { data: { session } } = await _supabase.auth.getSession();
    if (session?.access_token) {
      localStorage.setItem('token', session.access_token);
    }
  }
  // Legacy: token from URL
  const params = new URLSearchParams(window.location.search);
  const token = params.get('token');
  if (token) {
    API.setToken(token);
    window.history.replaceState({}, document.title, window.location.pathname);
  }
})();

async function checkAuth() {
  try {
    const res = await API.auth.me();
    currentUser = res.user;
    updateUI();
    return currentUser;
  } catch {
    currentUser = null;
    updateUI();
    return null;
  }
}

function updateUI() {
  const sid = {
    avatar: document.getElementById('s-avatar'),
    name: document.getElementById('s-name'),
    role: document.getElementById('s-role'),
    login: document.getElementById('s-login'),
    logout: document.getElementById('s-logout'),
    userSec: document.getElementById('s-user'),
  };
  const tb = {
    avatar: document.getElementById('tbAvatar'),
    name: document.getElementById('tbName'),
    badge: document.getElementById('tbAdminBadge'),
  };
  if (!sid.name) return;
  if (currentUser) {
    const displayName = currentUser.display_name || currentUser.username;
    const initial = displayName[0].toUpperCase();
    sid.name.textContent = displayName;
    sid.role.textContent = currentUser.role === 'admin' ? 'مدير' : 'لاعب';
    if (sid.avatar) sid.avatar.textContent = initial;
    if (sid.login) sid.login.style.display = 'none';
    if (sid.logout) sid.logout.style.display = 'flex';
    if (sid.userSec) sid.userSec.style.display = 'flex';
    if (tb.avatar) tb.avatar.textContent = initial;
    if (tb.name) tb.name.textContent = currentUser.display_name || currentUser.username;
    if (tb.badge) tb.badge.style.display = currentUser.role === 'admin' ? 'inline-flex' : 'none';
    var db = document.getElementById('navDashboardBadge');
    if (db && currentUser.role === 'admin') db.style.display = 'flex';
  } else {
    if (sid.avatar) sid.avatar.textContent = '?';
    if (sid.name) sid.name.textContent = 'زائر';
    if (sid.role) sid.role.textContent = '';
    if (sid.login) sid.login.style.display = 'flex';
    if (sid.logout) sid.logout.style.display = 'none';
    if (sid.userSec) sid.userSec.style.display = 'flex';
    if (tb.avatar) tb.avatar.textContent = 'ز';
    if (tb.name) tb.name.textContent = 'زائر';
    if (tb.badge) tb.badge.style.display = 'none';
  }
}

function setActiveNav(id) {
  document.querySelectorAll('.sidebar-link').forEach(function(el){ el.classList.remove('active'); });
  var el = document.getElementById(id);
  if (el) el.classList.add('active');
}

function toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('open');
  document.getElementById('sidebar-overlay').classList.toggle('show');
}

function closeSidebar() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebar-overlay').classList.remove('show');
}

async function handleLogout() {
  try {
    if (typeof _supabase !== 'undefined') await _supabase.auth.signOut();
    localStorage.removeItem('token');
    currentUser = null; updateUI(); window.location.href = '/';
  } catch (e) { showError(e.message); }
}

function formatDate(d) {
  if (!d) return '—';
  try { return new Date(d).toLocaleDateString('ar-SA', { day: 'numeric', month: 'short' }); }
  catch { return '—'; }
}

function formatTime(d) {
  if (!d) return '';
  try { return new Date(d).toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' }); }
  catch { return ''; }
}

function formatPrize(s) {
  if (!s) return '0';
  var parts = s.split(' ');
  var num = parseFloat(parts[0]) || 0;
  var sym = parts.slice(1).join(' ') || '$';
  return num.toLocaleString('ar-SA') + ' ' + sym;
}
