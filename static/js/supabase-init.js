// Initialize Supabase client
const _supabase = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Sync Supabase session token to localStorage for API calls
_supabase.auth.onAuthStateChange((event, session) => {
  if (session?.access_token) {
    localStorage.setItem('token', session.access_token);
  } else {
    localStorage.removeItem('token');
  }
  // After OAuth redirect, re-check auth
  if (event === 'SIGNED_IN' && typeof checkAuth === 'function') {
    checkAuth();
  }
});

// Restore token from existing session on page load
_supabase.auth.getSession().then(({ data: { session } }) => {
  if (session?.access_token) {
    localStorage.setItem('token', session.access_token);
  }
});
