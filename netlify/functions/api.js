const express = require('express');
const serverless = require('serverless-http');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');
const { OAuth2Client } = require('google-auth-library');
const crypto = require('crypto');

// ─── Config ──────────────────────────────────────────────────────────
const JWT_SECRET = process.env.JWT_SECRET;
const DATABASE_URL = process.env.DATABASE_URL;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const FRONTEND_URL = process.env.FRONTEND_URL;

// ─── Database ────────────────────────────────────────────────────────
const pool = new Pool({
  connectionString: DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

async function query(sql, params) {
  const client = await pool.connect();
  try {
    const res = await client.query(sql, params);
    return res;
  } finally {
    client.release();
  }
}

async function initDb() {
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT DEFAULT 'player',
      avatar TEXT,
      google_id TEXT,
      last_seen TIMESTAMPTZ,
      created TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS tournaments (
      id SERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      game TEXT NOT NULL,
      description TEXT DEFAULT '',
      format TEXT DEFAULT 'single',
      status TEXT DEFAULT 'open',
      team_size INTEGER DEFAULT 1,
      max_teams INTEGER DEFAULT 16,
      prize TEXT DEFAULT '0 $',
      start_date TEXT, start_time TEXT, end_date TEXT, end_time TEXT,
      register_before TEXT,
      owner_id INTEGER NOT NULL REFERENCES users(id),
      code TEXT UNIQUE,
      created TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS participants (
      id SERIAL PRIMARY KEY,
      tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      owner_id INTEGER,
      seed INTEGER DEFAULT 0,
      created TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS members (
      id SERIAL PRIMARY KEY,
      participant_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id)
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS matches (
      id SERIAL PRIMARY KEY,
      tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      round INTEGER NOT NULL,
      pos INTEGER DEFAULT 0,
      team1_id INTEGER, team2_id INTEGER,
      winner_id INTEGER, score1 INTEGER, score2 INTEGER,
      status TEXT DEFAULT 'waiting', scheduled TEXT, played TEXT
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY,
      tournament_id INTEGER, user_id INTEGER NOT NULL REFERENCES users(id),
      receiver_id INTEGER, content TEXT NOT NULL,
      type TEXT DEFAULT 'chat',
      created TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS activities (
      id SERIAL PRIMARY KEY,
      user_id INTEGER, action TEXT NOT NULL,
      target_type TEXT, target_id INTEGER, detail TEXT DEFAULT '',
      created TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      from_user_id INTEGER REFERENCES users(id),
      type TEXT NOT NULL DEFAULT 'dm', message TEXT NOT NULL,
      link TEXT DEFAULT '', is_read INTEGER DEFAULT 0,
      created TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS tournament_questions (
      id SERIAL PRIMARY KEY,
      tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      question TEXT NOT NULL,
      created TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS tournament_answers (
      id SERIAL PRIMARY KEY,
      tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      question_id INTEGER NOT NULL REFERENCES tournament_questions(id) ON DELETE CASCADE,
      answer TEXT NOT NULL,
      application_id INTEGER,
      created TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS tournament_bans (
      id SERIAL PRIMARY KEY,
      tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      banned_by INTEGER NOT NULL REFERENCES users(id),
      reason TEXT DEFAULT '',
      created TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS tournament_applications (
      id SERIAL PRIMARY KEY,
      tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      status TEXT DEFAULT 'pending',
      created TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS badges (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL, description TEXT DEFAULT '',
      icon TEXT DEFAULT 'trophy', game TEXT DEFAULT '',
      min_wins INTEGER DEFAULT 0,
      created TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS user_badges (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      badge_id INTEGER NOT NULL REFERENCES badges(id),
      earned TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Add columns that might be missing (for migrations)
  for (const [table, col, dtype] of [
    ['messages', 'receiver_id', 'INTEGER'],
    ['tournament_answers', 'application_id', 'INTEGER'],
    ['users', 'google_id', 'TEXT'],
    ['tournaments', 'code', 'TEXT'],
    ['users', 'last_seen', 'TIMESTAMPTZ'],
  ]) {
    try {
      await query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${dtype}`);
    } catch (e) { /* ignore if exists */ }
  }

  // Indexes
  const idxs = [
    'CREATE INDEX IF NOT EXISTS idx_tournaments_status ON tournaments(status)',
    'CREATE INDEX IF NOT EXISTS idx_tournaments_owner ON tournaments(owner_id)',
    'CREATE INDEX IF NOT EXISTS idx_tournaments_code ON tournaments(code)',
    'CREATE INDEX IF NOT EXISTS idx_participants_tournament ON participants(tournament_id)',
    'CREATE INDEX IF NOT EXISTS idx_participants_owner ON participants(owner_id)',
    'CREATE INDEX IF NOT EXISTS idx_matches_tournament ON matches(tournament_id)',
    'CREATE INDEX IF NOT EXISTS idx_matches_winner ON matches(winner_id)',
    'CREATE INDEX IF NOT EXISTS idx_messages_tournament ON messages(tournament_id)',
    'CREATE INDEX IF NOT EXISTS idx_messages_user ON messages(user_id)',
    'CREATE INDEX IF NOT EXISTS idx_activities_created ON activities(created)',
    'CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read)',
    'CREATE INDEX IF NOT EXISTS idx_tapp_tournament ON tournament_applications(tournament_id)',
    'CREATE INDEX IF NOT EXISTS idx_tq_tournament ON tournament_questions(tournament_id)',
    'CREATE INDEX IF NOT EXISTS idx_ta_user ON tournament_answers(tournament_id, user_id)',
    'CREATE INDEX IF NOT EXISTS idx_tb_tournament ON tournament_bans(tournament_id)',
  ];
  for (const sql of idxs) {
    try { await query(sql); } catch (e) { /* ignore */ }
  }
}

// ─── Utility Functions ───────────────────────────────────────────────
function fmtUser(u) {
  return { id: u.id, username: u.username, email: u.email, role: u.role, avatar: u.avatar, created: u.created };
}

function generateTournamentCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  // We'll check uniqueness in the calling code
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(chars.length)];
  }
  return code;
}

function parseTime(s) {
  if (!s) return null;
  const parts = s.split(':');
  if (parts.length >= 2) {
    const h = parseInt(parts[0]), m = parseInt(parts[1]);
    if (!isNaN(h) && !isNaN(m)) return [h, m];
  }
  return null;
}

function combineDt(dateStr, timeStr) {
  if (!dateStr) return null;
  const hm = parseTime(timeStr);
  const h = hm ? hm[0] : 0;
  const m = hm ? hm[1] : 0;
  try {
    const d = new Date(dateStr.substring(0, 10) + 'T' + String(h).padStart(2,'0') + ':' + String(m).padStart(2,'0') + ':00');
    return isNaN(d.getTime()) ? null : d;
  } catch { return null; }
}

function nextPow2(n) {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

function getPaginationArgs(req) {
  let page = parseInt(req.query.page) || 1;
  let perPage = parseInt(req.query.per_page) || 20;
  perPage = Math.min(100, Math.max(5, perPage));
  const offset = (page - 1) * perPage;
  return { page, perPage, offset };
}

function isOwnerOrAdmin(t, user) {
  return t && (t.owner_id === user.id || user.role === 'admin');
}

const BADGE_SEEDS = [
  { name: 'الفائز الأول', description: 'الفوز بأول بطولة', icon: 'trophy', game: '', min_wins: 1 },
  { name: 'نجم البطولة', description: 'الفوز بـ 5 بطولات', icon: 'star', game: '', min_wins: 5 },
  { name: 'أسطورة', description: 'الفوز بـ 20 بطولة', icon: 'crown', game: '', min_wins: 20 },
  { name: 'محارب Valorant', description: 'الفوز بـ 3 بطولات Valorant', icon: 'shield', game: 'Valorant', min_wins: 3 },
  { name: 'أسطورة PUBG', description: 'الفوز بـ 3 بطولات PUBG', icon: 'target', game: 'PUBG', min_wins: 3 },
  { name: 'سيد Fortnite', description: 'الفوز بـ 3 بطولات Fortnite', icon: 'lightning', game: 'Fortnite', min_wins: 3 },
  { name: 'متعدد المواهب', description: 'الفوز في 3 ألعاب مختلفة', icon: 'diamond', game: '', min_wins: 3 },
];

async function seedBadges() {
  const { rows } = await query('SELECT COUNT(*) as c FROM badges');
  if (parseInt(rows[0].c) > 0) return;
  for (const b of BADGE_SEEDS) {
    await query('INSERT INTO badges (name, description, icon, game, min_wins) VALUES ($1,$2,$3,$4,$5)',
      [b.name, b.description, b.icon, b.game, b.min_wins]);
  }
}

async function computeUserBadges(userId) {
  // Count wins per game and total
  const { rows } = await query(`SELECT t.game, COUNT(*) as w FROM matches m
    JOIN participants p ON p.id = m.winner_id
    JOIN members mb ON mb.participant_id = p.id
    JOIN tournaments t ON t.id = p.tournament_id
    WHERE mb.user_id=$1 GROUP BY t.game`, [userId]);
  const winsByGame = {};
  let totalWins = 0;
  for (const r of rows) {
    winsByGame[r.game] = parseInt(r.w);
    totalWins += parseInt(r.w);
  }
  const gamesPlayed = Object.keys(winsByGame).length;
  const badgeRows = await query('SELECT * FROM badges');
  const earned = [];
  for (const b of badgeRows.rows) {
    if (b.game) {
      if ((winsByGame[b.game] || 0) >= b.min_wins) earned.push(b);
    } else if (b.game === '' && b.min_wins === 3) {
      if (gamesPlayed >= b.min_wins) earned.push(b);
    } else {
      if (totalWins >= b.min_wins) earned.push(b);
    }
  }
  const existingRows = await query('SELECT badge_id FROM user_badges WHERE user_id=$1', [userId]);
  const existing = new Set(existingRows.rows.map(r => r.badge_id));
  for (const b of earned) {
    if (!existing.has(b.id)) {
      await query('INSERT INTO user_badges (user_id, badge_id) VALUES ($1,$2)', [userId, b.id]);
    }
  }
  return earned;
}

async function propagateWinner(tid, roundNum, pos, winnerId) {
  const nround = roundNum + 1;
  const npos = Math.floor(pos / 2);
  const slot = pos % 2;
  const { rows } = await query('SELECT * FROM matches WHERE tournament_id=$1 AND round=$2 AND pos=$3', [tid, nround, npos]);
  if (rows.length === 0) return;
  const nm = rows[0];
  if (slot === 0) {
    await query('UPDATE matches SET team1_id=$1 WHERE id=$2', [winnerId, nm.id]);
  } else {
    await query('UPDATE matches SET team2_id=$1 WHERE id=$2', [winnerId, nm.id]);
  }
  const { rows: nm2rows } = await query('SELECT * FROM matches WHERE id=$1', [nm.id]);
  if (nm2rows.length > 0) {
    const nm2 = nm2rows[0];
    if (nm2.team1_id && nm2.team2_id && nm2.status === 'waiting') {
      await query("UPDATE matches SET status='ready' WHERE id=$1", [nm2.id]);
    }
  }
}

async function generateRoundRobin(tid, parts, startDt, endDt) {
  const n = parts.length;
  let ids = parts.map(p => p.id);
  let totalMatches = n * (n - 1) / 2;
  let gap = 1800;
  if (endDt && endDt > startDt) {
    const span = (endDt.getTime() - startDt.getTime()) / 1000;
    gap = span / Math.max(totalMatches, 1);
  }
  if (n % 2 === 1) {
    ids.push(null); // bye
  }
  const n2 = ids.length;
  const rounds = n2 - 1;
  let matchNum = 0;
  for (let r = 0; r < rounds; r++) {
    let mp = 0;
    for (let i = 0; i < n2 / 2; i++) {
      const t1 = ids[i], t2 = ids[n2 - 1 - i];
      if (t1 && t2) {
        const sched = new Date(startDt.getTime() + matchNum * gap * 1000);
        await query(`INSERT INTO matches (tournament_id, round, pos, team1_id, team2_id, status, scheduled)
          VALUES ($1,$2,$3,$4,$5,'ready',$6)`, [tid, r + 1, mp, t1, t2, sched.toISOString()]);
        matchNum++;
        mp++;
      }
    }
    ids.splice(1, 0, ids.pop());
  }
}

// ─── Auth Middleware ──────────────────────────────────────────────────
async function getUser(req) {
  if (req.user) return req.user;
  const token = req.cookies && req.cookies.token;
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const { rows } = await query('SELECT * FROM users WHERE id=$1', [decoded.userId]);
    if (rows.length === 0) return null;
    req.user = rows[0];
    return rows[0];
  } catch {
    return null;
  }
}

async function loginRequired(req, res, next) {
  try {
    const user = await getUser(req);
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    next();
  } catch (e) {
    next(e);
  }
}

// ─── Express App ─────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use(cookieParser());

// CORS
app.use((req, res, next) => {
  const origin = req.headers.origin || '';
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.status(200).end();
  next();
});

// ─── AUTH ROUTES ─────────────────────────────────────────────────────

// POST /api/auth/register
app.post('/api/auth/register', async (req, res) => {
  try {
    const { username, email, password } = req.body || {};
    const user = (username || '').trim();
    const mail = (email || '').trim();
    const pw = password || '';
    if (!user || !mail || !pw) return res.status(400).json({ error: 'All fields required' });
    if (pw.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return res.status(400).json({ error: 'Invalid email format' });
    if (!/^[a-zA-Z0-9_]{3,30}$/.test(user)) return res.status(400).json({ error: 'Username must be 3-30 English characters, numbers, or underscore' });
    const { rows: existing } = await query('SELECT id FROM users WHERE username=$1 OR email=$2', [user, mail]);
    if (existing.length > 0) return res.status(400).json({ error: 'Username or email already exists' });
    const hash = await bcrypt.hash(pw, 10);
    const { rows: inserted } = await query('INSERT INTO users (username, email, password) VALUES ($1,$2,$3) RETURNING *', [user, mail, hash]);
    const u = inserted[0];
    const token = jwt.sign({ userId: u.id }, JWT_SECRET, { expiresIn: '30d' });
    res.cookie('token', token, { httpOnly: true, sameSite: 'lax', secure: true, maxAge: 30 * 24 * 60 * 60 * 1000, path: '/' });
    res.json({ user: fmtUser(u) });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/auth/login
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password, remember } = req.body || {};
    const mail = (email || '').trim();
    const pw = password || '';
    const { rows } = await query('SELECT * FROM users WHERE email=$1', [mail]);
    if (rows.length === 0) return res.status(401).json({ error: 'Invalid email or password' });
    const u = rows[0];
    let valid = false;
    try { valid = await bcrypt.compare(pw, u.password); } catch { valid = false; }
    if (!valid) return res.status(401).json({ error: 'Invalid email or password' });
    // Re-hash if legacy hash (non-bcrypt)
    if (!u.password.startsWith('$2b$') && !u.password.startsWith('$2a$') && !u.password.startsWith('$2y$')) {
      const hash = await bcrypt.hash(pw, 10);
      await query('UPDATE users SET password=$1 WHERE id=$2', [hash, u.id]);
    }
    const maxAge = remember ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    const token = jwt.sign({ userId: u.id }, JWT_SECRET, { expiresIn: remember ? '30d' : '1d' });
    res.cookie('token', token, { httpOnly: true, sameSite: 'lax', secure: true, maxAge, path: '/' });
    res.json({ user: fmtUser(u) });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/auth/logout
app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('token', { path: '/' });
  res.json({ ok: true });
});

// GET /api/auth/me
app.get('/api/auth/me', async (req, res) => {
  try {
    const user = await getUser(req);
    if (!user) return res.json({ user: null });
    res.json({ user: fmtUser(user) });
  } catch { res.json({ user: null }); }
});

// GET /api/auth/google/login
app.get('/api/auth/google/login', async (req, res) => {
  try {
    const redirectUri = `${req.protocol}://${req.get('host')}/api/auth/google/callback`;
    const oauth2Client = new OAuth2Client(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, redirectUri);
    const authUrl = oauth2Client.generateAuthUrl({
      access_type: 'offline',
      scope: ['openid', 'email', 'profile'],
    });
    res.redirect(authUrl);
  } catch (e) { res.status(500).json({ error: 'OAuth error' }); }
});

// GET /api/auth/google/callback
app.get('/api/auth/google/callback', async (req, res) => {
  try {
    const { code } = req.query;
    if (!code) return res.redirect(FRONTEND_URL + '/auth_error.html?error=No code');
    const redirectUri = `${req.protocol}://${req.get('host')}/api/auth/google/callback`;
    const oauth2Client = new OAuth2Client(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, redirectUri);
    const { tokens } = await oauth2Client.getToken(code);
    if (!tokens.id_token) return res.redirect(FRONTEND_URL + '/auth_error.html?error=No id token');
    const ticket = await oauth2Client.verifyIdToken({ idToken: tokens.id_token, audience: GOOGLE_CLIENT_ID });
    const userinfo = ticket.getPayload();
    if (!userinfo || !userinfo.sub) return res.redirect(FRONTEND_URL + '/auth_error.html?error=Invalid Google response');
    const googleId = userinfo.sub;
    const email = userinfo.email || '';
    const name = userinfo.name || googleId.substring(0, 10);
    const { rows: existing } = await query('SELECT * FROM users WHERE google_id=$1 OR email=$2', [googleId, email]);
    let u;
    if (existing.length > 0) {
      u = existing[0];
      if (!u.google_id) {
        await query('UPDATE users SET google_id=$1 WHERE id=$2', [googleId, u.id]);
      }
    } else {
      let uname = name.replace(/[^a-zA-Z0-9_]/g, '_').substring(0, 20);
      const base = uname;
      let i = 1;
      while (true) {
        const { rows: dup } = await query('SELECT 1 FROM users WHERE username=$1', [uname]);
        if (dup.length === 0) break;
        uname = base + i; i++;
      }
      const hash = await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 10);
      const { rows: inserted } = await query('INSERT INTO users (username, email, password, google_id) VALUES ($1,$2,$3,$4) RETURNING *', [uname, email, hash, googleId]);
      u = inserted[0];
    }
    const token = jwt.sign({ userId: u.id }, JWT_SECRET, { expiresIn: '30d' });
    res.cookie('token', token, { httpOnly: true, sameSite: 'lax', secure: true, maxAge: 30 * 24 * 60 * 60 * 1000, path: '/' });
    res.redirect(FRONTEND_URL + '/');
  } catch (e) { res.redirect(FRONTEND_URL + '/auth_error.html?error=' + encodeURIComponent(e.message)); }
});

// PUT /api/auth/password
app.put('/api/auth/password', loginRequired, async (req, res) => {
  try {
    const { old_password, new_password } = req.body || {};
    if (!old_password || !new_password) return res.status(400).json({ error: 'Old and new passwords required' });
    if (new_password.length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters' });
    const user = await getUser(req);
    const valid = await bcrypt.compare(old_password, user.password);
    if (!valid) return res.status(401).json({ error: 'Current password is incorrect' });
    const hash = await bcrypt.hash(new_password, 10);
    await query('UPDATE users SET password=$1 WHERE id=$2', [hash, user.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// ─── TOURNAMENT ROUTES ───────────────────────────────────────────────

// GET /api/tournaments
app.get('/api/tournaments', async (req, res) => {
  try {
    const { page, perPage, offset } = getPaginationArgs(req);
    const { rows: countRows } = await query('SELECT COUNT(*) as c FROM tournaments');
    const total = parseInt(countRows[0].c);
    const { rows } = await query('SELECT * FROM tournaments ORDER BY created DESC LIMIT $1 OFFSET $2', [perPage, offset]);
    res.json({ data: rows, total, page, per_page: perPage, pages: Math.max(1, Math.ceil(total / perPage)) });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/tournaments
app.post('/api/tournaments', loginRequired, async (req, res) => {
  try {
    const data = req.body || {};
    const title = (data.title || '').trim();
    const game = (data.game || '').trim();
    if (!title || !game) return res.status(400).json({ error: 'Title and game are required' });
    const user = await getUser(req);
    // Generate unique code
    let code;
    for (let attempt = 0; attempt < 100; attempt++) {
      code = generateTournamentCode();
      const { rows: dup } = await query('SELECT 1 FROM tournaments WHERE code=$1', [code]);
      if (dup.length === 0) break;
      code = null;
    }
    if (!code) return res.status(500).json({ error: 'Failed to generate unique code' });
    const { rows: inserted } = await query(`INSERT INTO tournaments
      (title, game, description, format, team_size, max_teams, prize,
       start_date, start_time, end_date, end_time, register_before, owner_id, code)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
      [title, game, data.description || '', data.format || 'single',
       parseInt(data.team_size) || 1, parseInt(data.max_teams) || 16,
       data.prize || '0 $', data.start_date || null, data.start_time || null,
       data.end_date || null, data.end_time || null, data.register_before || null,
       user.id, code]);
    await query('INSERT INTO activities (user_id, action, target_type, target_id, detail) VALUES ($1,$2,$3,$4,$5)',
      [user.id, 'created', 'tournament', inserted[0].id, title]);
    res.status(201).json({ id: inserted[0].id, code });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/tournaments/:id
app.get('/api/tournaments/:id', async (req, res) => {
  try {
    const { rows } = await query('SELECT * FROM tournaments WHERE id=$1', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
    res.json({ data: rows[0] });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/tournaments/by-code/:code
app.get('/api/tournaments/by-code/:code', async (req, res) => {
  try {
    const { rows } = await query('SELECT * FROM tournaments WHERE code=$1', [req.params.code.toUpperCase()]);
    if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
    res.json({ data: rows[0] });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// PUT /api/tournaments/:id
app.put('/api/tournaments/:id', loginRequired, async (req, res) => {
  try {
    const { rows: ts } = await query('SELECT * FROM tournaments WHERE id=$1', [req.params.id]);
    if (ts.length === 0) return res.status(404).json({ error: 'Not found' });
    const t = ts[0];
    const user = await getUser(req);
    if (t.owner_id !== user.id && user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
    const data = req.body || {};
    const fields = ['title', 'game', 'description', 'format', 'status', 'team_size', 'max_teams', 'prize', 'start_date', 'start_time', 'end_date', 'end_time', 'register_before'];
    const updates = {};
    for (const f of fields) {
      if (data[f] !== undefined) updates[f] = data[f];
    }
    const keys = Object.keys(updates);
    if (keys.length > 0) {
      const setClause = keys.map((k, i) => `${k}=$${i + 1}`).join(', ');
      const vals = keys.map(k => updates[k]);
      vals.push(req.params.id);
      await query(`UPDATE tournaments SET ${setClause} WHERE id=$${keys.length + 1}`, vals);
    }
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/games
app.get('/api/games', async (req, res) => {
  try {
    const { rows } = await query("SELECT DISTINCT game FROM tournaments WHERE game IS NOT NULL AND game != '' ORDER BY game");
    res.json({ data: rows.map(r => r.game) });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/tournaments/:tid/participants
app.get('/api/tournaments/:tid/participants', async (req, res) => {
  try {
    const { rows } = await query('SELECT * FROM participants WHERE tournament_id=$1 ORDER BY seed, created', [req.params.tid]);
    res.json({ data: rows });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/tournaments/:tid/join
app.post('/api/tournaments/:tid/join', loginRequired, async (req, res) => {
  try {
    const tid = req.params.tid;
    const data = req.body || {};
    const { rows: ts } = await query('SELECT * FROM tournaments WHERE id=$1', [tid]);
    if (ts.length === 0) return res.status(404).json({ error: 'Not found' });
    const t = ts[0];
    if (t.status !== 'open') return res.status(400).json({ error: 'Tournament is not open' });
    const user = await getUser(req);
    const { rows: banned } = await query('SELECT 1 FROM tournament_bans WHERE tournament_id=$1 AND user_id=$2', [tid, user.id]);
    if (banned.length > 0) return res.status(403).json({ error: 'You are banned from this tournament' });
    const { rows: hasQs } = await query('SELECT 1 FROM tournament_questions WHERE tournament_id=$1 LIMIT 1', [tid]);
    const answers = data.answers;
    if (hasQs.length > 0) {
      if (!answers) return res.status(400).json({ error: 'هذه البطولة تتطلب إجابة على الأسئلة أولاً', requires_questions: true });
      const { rows: existingApp } = await query("SELECT id FROM tournament_applications WHERE tournament_id=$1 AND user_id=$2 AND status='pending'", [tid, user.id]);
      if (existingApp.length > 0) return res.status(400).json({ error: 'لديك طلب انضمام قيد المراجعة بالفعل' });
      const { rows: appIns } = await query('INSERT INTO tournament_applications (tournament_id, user_id) VALUES ($1,$2) RETURNING id', [tid, user.id]);
      const appId = appIns[0].id;
      for (const ans of answers) {
        const qid = ans.question_id;
        const text = (ans.answer || '').trim();
        if (qid && text) {
          await query('INSERT INTO tournament_answers (tournament_id, user_id, question_id, answer, application_id) VALUES ($1,$2,$3,$4,$5)',
            [tid, user.id, qid, text, appId]);
        }
      }
      const { rows: owner } = await query('SELECT id FROM users WHERE id=$1', [t.owner_id]);
      if (owner.length > 0) {
        await query('INSERT INTO notifications (user_id, from_user_id, type, message, link) VALUES ($1,$2,$3,$4,$5)',
          [owner[0].id, user.id, 'application', `طلب انضمام جديد من ${user.username}`, `/tournaments/${tid}`]);
      }
      return res.status(201).json({ ok: true, applied: true, application_id: appId });
    }
    const { rows: countRows } = await query('SELECT COUNT(*) as c FROM participants WHERE tournament_id=$1', [tid]);
    if (parseInt(countRows[0].c) >= t.max_teams) return res.status(400).json({ error: 'Tournament is full' });
    const { rows: existing } = await query(`SELECT p.id FROM participants p
      JOIN members m ON m.participant_id = p.id
      WHERE p.tournament_id=$1 AND m.user_id=$2`, [tid, user.id]);
    if (existing.length > 0) return res.status(400).json({ error: 'Already joined' });
    // Save answers if provided without questions
    if (answers) {
      for (const ans of answers) {
        const qid = ans.question_id;
        const text = (ans.answer || '').trim();
        if (qid && text) {
          await query('INSERT INTO tournament_answers (tournament_id, user_id, question_id, answer) VALUES ($1,$2,$3,$4)',
            [tid, user.id, qid, text]);
        }
      }
    }
    const { rows: pIns } = await query('INSERT INTO participants (tournament_id, name, owner_id) VALUES ($1,$2,$3) RETURNING id',
      [tid, user.username, user.id]);
    const pid = pIns[0].id;
    await query('INSERT INTO members (participant_id, user_id) VALUES ($1,$2)', [pid, user.id]);
    await query('INSERT INTO activities (user_id, action, target_type, target_id, detail) VALUES ($1,$2,$3,$4,$5)',
      [user.id, 'joined', 'tournament', tid, t.title]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/tournaments/:tid/kick/:uid
app.post('/api/tournaments/:tid/kick/:uid', loginRequired, async (req, res) => {
  try {
    const { tid, uid } = req.params;
    const user = await getUser(req);
    const { rows: ts } = await query('SELECT * FROM tournaments WHERE id=$1', [tid]);
    if (ts.length === 0) return res.status(404).json({ error: 'Not found' });
    const t = ts[0];
    if (t.owner_id !== user.id && user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
    const { rows: ps } = await query(`SELECT p.id FROM participants p
      JOIN members m ON m.participant_id = p.id
      WHERE p.tournament_id=$1 AND m.user_id=$2`, [tid, uid]);
    if (ps.length === 0) return res.status(400).json({ error: 'Not in tournament' });
    const pid = ps[0].id;
    await query('DELETE FROM members WHERE participant_id=$1 AND user_id=$2', [pid, uid]);
    await query("DELETE FROM participants WHERE id=$1 AND (SELECT COUNT(*) FROM members WHERE participant_id=$1) = 0", [pid]);
    await query('INSERT INTO activities (user_id, action, target_type, target_id, detail) VALUES ($1,$2,$3,$4,$5)',
      [user.id, 'kicked', 'tournament', tid, `kicked user #${uid}`]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/tournaments/:tid/matches
app.get('/api/tournaments/:tid/matches', async (req, res) => {
  try {
    const { rows } = await query(`SELECT m.*, t1.name as team1_name, t2.name as team2_name, w.name as winner_name
      FROM matches m
      LEFT JOIN participants t1 ON t1.id = m.team1_id
      LEFT JOIN participants t2 ON t2.id = m.team2_id
      LEFT JOIN participants w ON w.id = m.winner_id
      WHERE m.tournament_id=$1 ORDER BY m.round, m.pos`, [req.params.tid]);
    res.json({ data: rows });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/tournaments/:tid/generate
app.post('/api/tournaments/:tid/generate', loginRequired, async (req, res) => {
  try {
    const tid = req.params.tid;
    const { rows: ts } = await query('SELECT * FROM tournaments WHERE id=$1', [tid]);
    if (ts.length === 0) return res.status(404).json({ error: 'Not found' });
    const t = ts[0];
    const user = await getUser(req);
    if (t.owner_id !== user.id && user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
    const { rows: existing } = await query('SELECT id FROM matches WHERE tournament_id=$1', [tid]);
    if (existing.length > 0) return res.status(400).json({ error: 'Bracket already generated' });
    const { rows: parts } = await query('SELECT * FROM participants WHERE tournament_id=$1 ORDER BY RANDOM()', [tid]);
    if (parts.length < 2) return res.status(400).json({ error: 'Need at least 2 participants' });
    const now = new Date();
    const startDt = combineDt(t.start_date, t.start_time) || now;
    const endDt = combineDt(t.end_date, t.end_time);
    if (t.format === 'round_robin') {
      await generateRoundRobin(tid, parts, startDt, endDt);
      await query("UPDATE tournaments SET status='running' WHERE id=$1", [tid]);
      return res.json({ ok: true, message: 'Round-robin generated' });
    }
    const total = nextPow2(parts.length);
    const seeded = new Array(total).fill(null);
    let idx = 0;
    for (const p of parts) {
      while (idx < total && seeded[idx] !== null) idx++;
      if (idx >= total) break;
      seeded[idx] = p.id;
      await query('UPDATE participants SET seed=$1 WHERE id=$2', [idx + 1, p.id]);
    }
    const rounds = Math.ceil(Math.log2(total));
    const totalMatches = total - 1;
    const gap = (endDt && endDt > startDt) ? ((endDt.getTime() - startDt.getTime()) / 1000 / Math.max(totalMatches, 1)) : 1800;
    let matchNum = 0;
    for (let r = 1; r <= rounds; r++) {
      for (let p = 0; p < total / Math.pow(2, r); p++) {
        const scheduled = new Date(startDt.getTime() + matchNum * gap * 1000);
        await query(`INSERT INTO matches (tournament_id, round, pos, team1_id, team2_id, status, scheduled)
          VALUES ($1,$2,$3,$4,$5,'waiting',$6)`, [tid, r, p, null, null, scheduled.toISOString()]);
        matchNum++;
      }
    }
    const { rows: firstRound } = await query('SELECT id, round, pos FROM matches WHERE tournament_id=$1 AND round=1 ORDER BY pos', [tid]);
    for (let i = 0; i < firstRound.length; i++) {
      const m = firstRound[i];
      const t1 = seeded[i * 2] || null;
      const t2 = seeded[i * 2 + 1] || null;
      if (t1 || t2) {
        let status = 'ready';
        let winner = null;
        if (t1 && !t2) { status = 'done'; winner = t1; }
        else if (t2 && !t1) { status = 'done'; winner = t2; }
        await query('UPDATE matches SET team1_id=$1, team2_id=$2, status=$3, winner_id=$4 WHERE id=$5', [t1, t2, status, winner, m.id]);
        if (winner) {
          await propagateWinner(tid, m.round, m.pos, winner);
        }
      }
    }
    await query("UPDATE tournaments SET status='running' WHERE id=$1", [tid]);
    await query('INSERT INTO activities (user_id, action, target_type, target_id, detail) VALUES ($1,$2,$3,$4,$5)',
      [user.id, 'started', 'tournament', tid, t.title]);
    res.json({ ok: true, message: 'Bracket generated' });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// PUT /api/tournaments/:tid/matches/:mid
app.put('/api/tournaments/:tid/matches/:mid', loginRequired, async (req, res) => {
  try {
    const { tid, mid } = req.params;
    const { rows: ms } = await query('SELECT * FROM matches WHERE id=$1 AND tournament_id=$2', [mid, tid]);
    if (ms.length === 0) return res.status(404).json({ error: 'Not found' });
    const m = ms[0];
    const { rows: ts } = await query('SELECT * FROM tournaments WHERE id=$1', [tid]);
    if (ts.length === 0) return res.status(404).json({ error: 'Not found' });
    const t = ts[0];
    const user = await getUser(req);
    if (t.owner_id !== user.id && user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
    const data = req.body || {};
    const score1 = data.score1 != null ? parseInt(data.score1) : null;
    const score2 = data.score2 != null ? parseInt(data.score2) : null;
    let status = data.status || m.status;
    let winner = null;
    if (score1 != null && score2 != null) {
      if (score1 === score2) return res.status(400).json({ error: 'Scores cannot be equal' });
      winner = score1 > score2 ? m.team1_id : m.team2_id;
      status = 'done';
    }
    if (status === 'bye' && m.team1_id && !m.team2_id) { winner = m.team1_id; status = 'done'; }
    else if (status === 'bye' && m.team2_id && !m.team1_id) { winner = m.team2_id; status = 'done'; }
    const played = status === 'done' ? new Date().toISOString() : null;
    await query('UPDATE matches SET score1=$1, score2=$2, winner_id=$3, status=$4, played=$5 WHERE id=$6',
      [score1, score2, winner, status, played, mid]);
    if (winner) {
      await propagateWinner(tid, m.round, m.pos, winner);
    }
    const userData = await getUser(req);
    await query('INSERT INTO activities (user_id, action, target_type, target_id, detail) VALUES ($1,$2,$3,$4,$5)',
      [userData.id, 'scored', 'match', mid, `Match #${mid} in tournament #${tid}`]);
    const { rows: allMatches } = await query('SELECT status FROM matches WHERE tournament_id=$1', [tid]);
    if (allMatches.every(r => r.status === 'done')) {
      await query("UPDATE tournaments SET status='finished' WHERE id=$1", [tid]);
      const { rows: tData } = await query('SELECT title FROM tournaments WHERE id=$1', [tid]);
      await query('INSERT INTO activities (user_id, action, target_type, target_id, detail) VALUES ($1,$2,$3,$4,$5)',
        [userData.id, 'finished', 'tournament', tid, tData.length > 0 ? tData[0].title : '']);
    }
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/tournaments/:tid/clear
app.post('/api/tournaments/:tid/clear', loginRequired, async (req, res) => {
  try {
    const tid = req.params.tid;
    const { rows: ts } = await query('SELECT * FROM tournaments WHERE id=$1', [tid]);
    if (ts.length === 0) return res.status(404).json({ error: 'Not found' });
    const t = ts[0];
    const user = await getUser(req);
    if (t.owner_id !== user.id && user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
    await query('DELETE FROM matches WHERE tournament_id=$1', [tid]);
    await query("UPDATE tournaments SET status='open' WHERE id=$1", [tid]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/tournaments/:tid/questions
app.get('/api/tournaments/:tid/questions', async (req, res) => {
  try {
    const { rows } = await query('SELECT * FROM tournament_questions WHERE tournament_id=$1 ORDER BY id', [req.params.tid]);
    res.json({ data: rows });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/tournaments/:tid/questions
app.post('/api/tournaments/:tid/questions', loginRequired, async (req, res) => {
  try {
    const tid = req.params.tid;
    const user = await getUser(req);
    const { rows: ts } = await query('SELECT * FROM tournaments WHERE id=$1', [tid]);
    if (ts.length === 0) return res.status(404).json({ error: 'Not found' });
    if (!isOwnerOrAdmin(ts[0], user)) return res.status(403).json({ error: 'Forbidden' });
    const question = ((req.body || {}).question || '').trim();
    if (!question) return res.status(400).json({ error: 'Question is required' });
    const { rows: ins } = await query('INSERT INTO tournament_questions (tournament_id, question) VALUES ($1,$2) RETURNING id', [tid, question]);
    await query('INSERT INTO activities (user_id, action, target_type, target_id, detail) VALUES ($1,$2,$3,$4,$5)',
      [user.id, 'added_question', 'tournament', tid, question]);
    res.status(201).json({ id: ins[0].id });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// DELETE /api/tournaments/:tid/questions/:qid
app.delete('/api/tournaments/:tid/questions/:qid', loginRequired, async (req, res) => {
  try {
    const { tid, qid } = req.params;
    const user = await getUser(req);
    const { rows: ts } = await query('SELECT * FROM tournaments WHERE id=$1', [tid]);
    if (ts.length === 0) return res.status(404).json({ error: 'Not found' });
    if (!isOwnerOrAdmin(ts[0], user)) return res.status(403).json({ error: 'Forbidden' });
    await query('DELETE FROM tournament_questions WHERE id=$1 AND tournament_id=$2', [qid, tid]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/tournaments/:tid/applications
app.get('/api/tournaments/:tid/applications', loginRequired, async (req, res) => {
  try {
    const tid = req.params.tid;
    const user = await getUser(req);
    const { rows: ts } = await query('SELECT * FROM tournaments WHERE id=$1', [tid]);
    if (ts.length === 0) return res.status(404).json({ error: 'Not found' });
    if (!isOwnerOrAdmin(ts[0], user)) return res.status(403).json({ error: 'Forbidden' });
    const { rows: apps } = await query(`SELECT ap.*, u.username FROM tournament_applications ap
      JOIN users u ON u.id = ap.user_id
      WHERE ap.tournament_id=$1 ORDER BY ap.created DESC`, [tid]);
    const result = [];
    for (const ap of apps) {
      const entry = { application_id: ap.id, user_id: ap.user_id, username: ap.username, status: ap.status, created: ap.created, answers: [] };
      const { rows: ans } = await query(`SELECT ta.*, tq.question FROM tournament_answers ta
        JOIN tournament_questions tq ON tq.id = ta.question_id
        WHERE ta.application_id=$1`, [ap.id]);
      for (const a of ans) entry.answers.push({ question: a.question, answer: a.answer });
      result.push(entry);
    }
    res.json({ data: result });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/tournaments/:tid/applications/:uid/accept
app.post('/api/tournaments/:tid/applications/:uid/accept', loginRequired, async (req, res) => {
  try {
    const { tid, uid } = req.params;
    const user = await getUser(req);
    const { rows: ts } = await query('SELECT * FROM tournaments WHERE id=$1', [tid]);
    if (ts.length === 0) return res.status(404).json({ error: 'Not found' });
    if (!isOwnerOrAdmin(ts[0], user)) return res.status(403).json({ error: 'Forbidden' });
    const { rows: apps } = await query("SELECT * FROM tournament_applications WHERE tournament_id=$1 AND user_id=$2 AND status='pending'", [tid, uid]);
    if (apps.length === 0) return res.status(404).json({ error: 'No pending application found' });
    const ap = apps[0];
    const t = ts[0];
    if (t.status !== 'open') return res.status(400).json({ error: 'Tournament is not open' });
    const { rows: countRows } = await query('SELECT COUNT(*) as c FROM participants WHERE tournament_id=$1', [tid]);
    if (parseInt(countRows[0].c) >= t.max_teams) return res.status(400).json({ error: 'Tournament is full' });
    const { rows: applicant } = await query('SELECT * FROM users WHERE id=$1', [uid]);
    if (applicant.length === 0) return res.status(404).json({ error: 'User not found' });
    const { rows: pIns } = await query('INSERT INTO participants (tournament_id, name, owner_id) VALUES ($1,$2,$3) RETURNING id', [tid, applicant[0].username, uid]);
    await query('INSERT INTO members (participant_id, user_id) VALUES ($1,$2)', [pIns[0].id, uid]);
    await query("UPDATE tournament_applications SET status='accepted' WHERE id=$1", [ap.id]);
    await query('INSERT INTO activities (user_id, action, target_type, target_id, detail) VALUES ($1,$2,$3,$4,$5)',
      [user.id, 'accepted', 'tournament', tid, `accepted user #${uid}`]);
    await query('INSERT INTO notifications (user_id, from_user_id, type, message, link) VALUES ($1,$2,$3,$4,$5)',
      [uid, user.id, 'application_accepted', `تم قبول طلب انضمامك إلى ${t.title}`, `/tournaments/${tid}`]);
    res.json({ ok: true, accepted: true });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/tournaments/:tid/applications/:uid/reject
app.post('/api/tournaments/:tid/applications/:uid/reject', loginRequired, async (req, res) => {
  try {
    const { tid, uid } = req.params;
    const user = await getUser(req);
    const { rows: ts } = await query('SELECT * FROM tournaments WHERE id=$1', [tid]);
    if (ts.length === 0) return res.status(404).json({ error: 'Not found' });
    if (!isOwnerOrAdmin(ts[0], user)) return res.status(403).json({ error: 'Forbidden' });
    const { rows: apps } = await query("SELECT * FROM tournament_applications WHERE tournament_id=$1 AND user_id=$2 AND status='pending'", [tid, uid]);
    if (apps.length === 0) return res.status(404).json({ error: 'No pending application found' });
    await query("UPDATE tournament_applications SET status='rejected' WHERE id=$1", [apps[0].id]);
    await query('INSERT INTO activities (user_id, action, target_type, target_id, detail) VALUES ($1,$2,$3,$4,$5)',
      [user.id, 'rejected', 'tournament', tid, `rejected user #${uid}`]);
    const { rows: tData } = await query('SELECT title FROM tournaments WHERE id=$1', [tid]);
    await query('INSERT INTO notifications (user_id, from_user_id, type, message, link) VALUES ($1,$2,$3,$4,$5)',
      [uid, user.id, 'application_rejected', `تم رفض طلب انضمامك إلى ${tData[0].title}`, `/tournaments/${tid}`]);
    res.json({ ok: true, rejected: true });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/tournaments/:tid/ban/:uid
app.post('/api/tournaments/:tid/ban/:uid', loginRequired, async (req, res) => {
  try {
    const { tid, uid } = req.params;
    const user = await getUser(req);
    const { rows: ts } = await query('SELECT * FROM tournaments WHERE id=$1', [tid]);
    if (ts.length === 0) return res.status(404).json({ error: 'Not found' });
    if (!isOwnerOrAdmin(ts[0], user)) return res.status(403).json({ error: 'Forbidden' });
    if (parseInt(uid) === user.id) return res.status(400).json({ error: 'Cannot ban yourself' });
    const { rows: existing } = await query('SELECT 1 FROM tournament_bans WHERE tournament_id=$1 AND user_id=$2', [tid, uid]);
    if (existing.length > 0) return res.status(400).json({ error: 'Already banned' });
    const reason = (req.body && req.body.reason) || '';
    await query('INSERT INTO tournament_bans (tournament_id, user_id, banned_by, reason) VALUES ($1,$2,$3,$4)', [tid, uid, user.id, reason]);
    await query('INSERT INTO activities (user_id, action, target_type, target_id, detail) VALUES ($1,$2,$3,$4,$5)',
      [user.id, 'banned', 'tournament', tid, `banned user #${uid}`]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/tournaments/:tid/unban/:uid
app.post('/api/tournaments/:tid/unban/:uid', loginRequired, async (req, res) => {
  try {
    const { tid, uid } = req.params;
    const user = await getUser(req);
    const { rows: ts } = await query('SELECT * FROM tournaments WHERE id=$1', [tid]);
    if (ts.length === 0) return res.status(404).json({ error: 'Not found' });
    if (!isOwnerOrAdmin(ts[0], user)) return res.status(403).json({ error: 'Forbidden' });
    await query('DELETE FROM tournament_bans WHERE tournament_id=$1 AND user_id=$2', [tid, uid]);
    await query('INSERT INTO activities (user_id, action, target_type, target_id, detail) VALUES ($1,$2,$3,$4,$5)',
      [user.id, 'unbanned', 'tournament', tid, `unbanned user #${uid}`]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/tournaments/:tid/bans
app.get('/api/tournaments/:tid/bans', loginRequired, async (req, res) => {
  try {
    const tid = req.params.tid;
    const user = await getUser(req);
    const { rows: ts } = await query('SELECT * FROM tournaments WHERE id=$1', [tid]);
    if (ts.length === 0) return res.status(404).json({ error: 'Not found' });
    if (!isOwnerOrAdmin(ts[0], user)) return res.status(403).json({ error: 'Forbidden' });
    const { rows } = await query(`SELECT b.*, u.username FROM tournament_bans b
      JOIN users u ON u.id = b.user_id
      WHERE b.tournament_id=$1 ORDER BY b.created DESC`, [tid]);
    res.json({ data: rows });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// ─── CHAT ROUTES ─────────────────────────────────────────────────────

// GET /api/messages
app.get('/api/messages', async (req, res) => {
  try {
    const { page, perPage, offset } = getPaginationArgs(req);
    const tid = req.query.tournament_id ? parseInt(req.query.tournament_id) : null;
    const receiver = req.query.receiver_id ? parseInt(req.query.receiver_id) : null;
    let total, rows;
    if (receiver) {
      const user = await getUser(req);
      if (!user) return res.status(401).json({ error: 'Unauthorized' });
      const { rows: c } = await query(`SELECT COUNT(*) as c FROM messages
        WHERE ((user_id=$1 AND receiver_id=$2) OR (user_id=$2 AND receiver_id=$1))
        AND tournament_id IS NULL`, [user.id, receiver]);
      total = parseInt(c[0].c);
      const r = await query(`SELECT m.*, u.username FROM messages m
        JOIN users u ON u.id = m.user_id
        WHERE ((m.user_id=$1 AND m.receiver_id=$2) OR (m.user_id=$2 AND m.receiver_id=$1))
        AND m.tournament_id IS NULL
        ORDER BY m.created DESC LIMIT $3 OFFSET $4`, [user.id, receiver, perPage, offset]);
      rows = r.rows;
    } else if (tid) {
      const { rows: c } = await query('SELECT COUNT(*) as c FROM messages WHERE tournament_id=$1 AND receiver_id IS NULL', [tid]);
      total = parseInt(c[0].c);
      const r = await query(`SELECT m.*, u.username FROM messages m
        JOIN users u ON u.id = m.user_id
        WHERE m.tournament_id=$1 AND m.receiver_id IS NULL ORDER BY m.created DESC LIMIT $2 OFFSET $3`, [tid, perPage, offset]);
      rows = r.rows;
    } else {
      const { rows: c } = await query('SELECT COUNT(*) as c FROM messages WHERE tournament_id IS NULL AND receiver_id IS NULL');
      total = parseInt(c[0].c);
      const r = await query(`SELECT m.*, u.username FROM messages m
        JOIN users u ON u.id = m.user_id
        WHERE m.tournament_id IS NULL AND m.receiver_id IS NULL ORDER BY m.created DESC LIMIT $1 OFFSET $2`, [perPage, offset]);
      rows = r.rows;
    }
    res.json({ data: rows.reverse(), total, page, per_page: perPage, pages: Math.max(1, Math.ceil(total / perPage)) });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/messages
app.post('/api/messages', loginRequired, async (req, res) => {
  try {
    const data = req.body || {};
    const content = (data.content || '').trim();
    if (!content) return res.status(400).json({ error: 'Empty message' });
    const user = await getUser(req);
    const receiverId = data.receiver_id || null;
    await query('INSERT INTO messages (tournament_id, user_id, receiver_id, content) VALUES ($1,$2,$3,$4)',
      [data.tournament_id || null, user.id, receiverId, content]);
    if (receiverId && !data.tournament_id) {
      await query('INSERT INTO notifications (user_id, from_user_id, type, message, link) VALUES ($1,$2,$3,$4,$5)',
        [receiverId, user.id, 'dm', `رسالة من ${user.username}`, `/chat/${receiverId}`]);
    }
    res.status(201).json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// DELETE /api/messages/:mid
app.delete('/api/messages/:mid', loginRequired, async (req, res) => {
  try {
    const user = await getUser(req);
    const { rows: ms } = await query('SELECT * FROM messages WHERE id=$1', [req.params.mid]);
    if (ms.length === 0) return res.status(404).json({ error: 'Not found' });
    const m = ms[0];
    if (user.id !== m.user_id && user.role !== 'admin') {
      if (m.tournament_id) {
        const { rows: tCheck } = await query('SELECT 1 FROM tournaments WHERE id=$1 AND owner_id=$2', [m.tournament_id, user.id]);
        if (tCheck.length === 0) return res.status(403).json({ error: 'Forbidden' });
      } else {
        return res.status(403).json({ error: 'Forbidden' });
      }
    }
    await query('DELETE FROM messages WHERE id=$1', [req.params.mid]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/chat/conversations
app.get('/api/chat/conversations', loginRequired, async (req, res) => {
  try {
    const user = await getUser(req);
    const { rows: tRows } = await query(`SELECT DISTINCT t.id, t.title, t.status,
      (SELECT MAX(created) FROM messages WHERE tournament_id=t.id AND receiver_id IS NULL) as last_msg
      FROM tournaments t
      JOIN participants p ON p.tournament_id = t.id
      JOIN members m ON m.participant_id = p.id
      WHERE m.user_id=$1
      ORDER BY last_msg DESC NULLS LAST`, [user.id]);
    const conversations = [];
    for (const t of tRows) {
      conversations.push({ type: 'tournament', id: t.id, title: t.title, status: t.status, last_msg: t.last_msg });
    }
    const { rows: dmRows } = await query(`SELECT DISTINCT
      CASE WHEN m.user_id=$1 THEN m.receiver_id ELSE m.user_id END as partner_id
      FROM messages m WHERE (m.user_id=$1 OR m.receiver_id=$1) AND m.receiver_id IS NOT NULL
      AND m.tournament_id IS NULL`, [user.id]);
    for (const r of dmRows) {
      if (!r.partner_id) continue;
      const { rows: partners } = await query('SELECT id, username FROM users WHERE id=$1', [r.partner_id]);
      if (partners.length > 0) {
        const partner = partners[0];
        const { rows: lastRows } = await query(`SELECT MAX(created) as last_msg FROM messages
          WHERE ((user_id=$1 AND receiver_id=$2) OR (user_id=$2 AND receiver_id=$1))
          AND tournament_id IS NULL`, [user.id, partner.id]);
        conversations.push({ type: 'dm', id: partner.id, title: partner.username, partner_id: partner.id, last_msg: lastRows[0].last_msg || null });
      }
    }
    conversations.sort((a, b) => {
      if (!a.last_msg && !b.last_msg) return 0;
      if (!a.last_msg) return 1;
      if (!b.last_msg) return -1;
      return a.last_msg < b.last_msg ? 1 : -1;
    });
    res.json({ data: conversations });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/chat/typing
app.post('/api/chat/typing', loginRequired, (req, res) => {
  // Typing indicators not stored across serverless invocations
  res.json({ ok: true });
});

// GET /api/chat/typing
app.get('/api/chat/typing', (req, res) => {
  res.json({ data: {} });
});

// POST /api/users/online
app.post('/api/users/online', loginRequired, async (req, res) => {
  try {
    const user = await getUser(req);
    await query('UPDATE users SET last_seen=CURRENT_TIMESTAMP WHERE id=$1', [user.id]);
    res.json({ ok: true });
  } catch (e) { res.json({ ok: true }); }
});

// GET /api/users/online
app.get('/api/users/online', async (req, res) => {
  try {
    const cutoff = new Date(Date.now() - 30000).toISOString();
    const { rows } = await query('SELECT id FROM users WHERE last_seen IS NOT NULL AND last_seen > $1', [cutoff]);
    res.json({ data: rows.map(r => r.id) });
  } catch (e) { res.json({ data: [] }); }
});

// ─── MISC ROUTES ─────────────────────────────────────────────────────

// GET /api/leaderboard
app.get('/api/leaderboard', async (req, res) => {
  try {
    const { page, perPage, offset } = getPaginationArgs(req);
    const { rows: countRows } = await query(`SELECT COUNT(*) as c FROM (SELECT p.id FROM participants p
      JOIN matches m ON m.winner_id = p.id GROUP BY p.id) sub`);
    const total = parseInt(countRows[0].c);
    const { rows } = await query(`SELECT p.id as pid, p.name, p.tournament_id, COUNT(m.id) as wins
      FROM participants p JOIN matches m ON m.winner_id = p.id
      GROUP BY p.id, p.name, p.tournament_id ORDER BY wins DESC LIMIT $1 OFFSET $2`, [perPage, offset]);
    const result = [];
    for (const r of rows) {
      const { rows: tRows } = await query('SELECT title FROM tournaments WHERE id=$1', [r.tournament_id]);
      result.push({ rank: offset + result.length + 1, name: r.name, wins: parseInt(r.wins), tournament: tRows.length > 0 ? tRows[0].title : '' });
    }
    res.json({ data: result, total, page, per_page: perPage, pages: Math.max(1, Math.ceil(total / perPage)) });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/search
app.get('/api/search', async (req, res) => {
  try {
    const { page, perPage, offset } = getPaginationArgs(req);
    const q = (req.query.q || '').trim();
    const status = (req.query.status || '').trim();
    const game = (req.query.game || '').trim();
    let sql = 'SELECT * FROM tournaments WHERE 1=1';
    let countSql = 'SELECT COUNT(*) as c FROM tournaments WHERE 1=1';
    const params = [];
    const countParams = [];
    let idx = 1;
    if (q) {
      sql += ` AND (title ILIKE $${idx} OR game ILIKE $${idx} OR code ILIKE $${idx})`;
      countSql += ` AND (title ILIKE $${idx} OR game ILIKE $${idx} OR code ILIKE $${idx})`;
      params.push(`%${q}%`);
      countParams.push(`%${q}%`);
      idx++;
    }
    if (status && ['open', 'running', 'finished'].includes(status)) {
      sql += ` AND status=$${idx}`;
      countSql += ` AND status=$${idx}`;
      params.push(status);
      countParams.push(status);
      idx++;
    }
    if (game) {
      sql += ` AND game ILIKE $${idx}`;
      countSql += ` AND game ILIKE $${idx}`;
      params.push(`%${game}%`);
      countParams.push(`%${game}%`);
      idx++;
    }
    const { rows: cRows } = await query(countSql, countParams);
    const total = parseInt(cRows[0].c);
    sql += ` ORDER BY created DESC LIMIT $${idx} OFFSET $${idx + 1}`;
    params.push(perPage, offset);
    const { rows } = await query(sql, params);
    res.json({ data: rows, total, page, per_page: perPage, pages: Math.max(1, Math.ceil(total / perPage)) });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/dashboard
app.get('/api/dashboard', loginRequired, async (req, res) => {
  try {
    const user = await getUser(req);
    if (user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
    const [
      { rows: totalR }, { rows: runningR }, { rows: openR },
      { rows: usersR }, { rows: partsR }, { rows: finishedR }
    ] = await Promise.all([
      query('SELECT COUNT(*) as c FROM tournaments'),
      query("SELECT COUNT(*) as c FROM tournaments WHERE status='running'"),
      query("SELECT COUNT(*) as c FROM tournaments WHERE status='open'"),
      query('SELECT COUNT(*) as c FROM users'),
      query('SELECT COUNT(*) as c FROM participants'),
      query("SELECT COUNT(*) as c FROM tournaments WHERE status='finished'"),
    ]);
    const { rows: games } = await query('SELECT game, COUNT(*) as c FROM tournaments GROUP BY game ORDER BY c DESC LIMIT 5');
    const daysData = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000);
      const day = d.toISOString().split('T')[0];
      const { rows } = await query('SELECT COUNT(*) as c FROM tournaments WHERE DATE(created)=$1', [day]);
      daysData.push({ date: day, count: parseInt(rows[0].c) });
    }
    res.json({
      total: parseInt(totalR[0].c), running: parseInt(runningR[0].c),
      open: parseInt(openR[0].c), finished: parseInt(finishedR[0].c),
      users: parseInt(usersR[0].c), participants: parseInt(partsR[0].c),
      games: games.map(r => ({ game: r.game || 'غير محدد', count: parseInt(r.c) })),
      days: daysData,
    });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/dashboard/tournaments
app.get('/api/dashboard/tournaments', loginRequired, async (req, res) => {
  try {
    const user = await getUser(req);
    if (user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
    const { page, perPage, offset } = getPaginationArgs(req);
    const { rows: cRows } = await query('SELECT COUNT(*) as c FROM tournaments');
    const total = parseInt(cRows[0].c);
    const { rows } = await query('SELECT * FROM tournaments ORDER BY created DESC LIMIT $1 OFFSET $2', [perPage, offset]);
    res.json({ data: rows, total, page, per_page: perPage, pages: Math.max(1, Math.ceil(total / perPage)) });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/activities
app.get('/api/activities', async (req, res) => {
  try {
    const { page, perPage, offset } = getPaginationArgs(req);
    const { rows: cRows } = await query('SELECT COUNT(*) as c FROM activities');
    const total = parseInt(cRows[0].c);
    const { rows } = await query(`SELECT a.*, u.username FROM activities a
      LEFT JOIN users u ON u.id = a.user_id
      ORDER BY a.created DESC LIMIT $1 OFFSET $2`, [perPage, offset]);
    res.json({ data: rows, total, page, per_page: perPage, pages: Math.max(1, Math.ceil(total / perPage)) });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/notifications
app.get('/api/notifications', loginRequired, async (req, res) => {
  try {
    const user = await getUser(req);
    const { page, perPage, offset } = getPaginationArgs(req);
    const { rows: cRows } = await query('SELECT COUNT(*) as c FROM notifications WHERE user_id=$1', [user.id]);
    const total = parseInt(cRows[0].c);
    const { rows: uRows } = await query('SELECT COUNT(*) as c FROM notifications WHERE user_id=$1 AND is_read=0', [user.id]);
    const unread = parseInt(uRows[0].c);
    const { rows } = await query(`SELECT n.*, u.username as from_username FROM notifications n
      LEFT JOIN users u ON u.id = n.from_user_id
      WHERE n.user_id=$1 ORDER BY n.created DESC LIMIT $2 OFFSET $3`, [user.id, perPage, offset]);
    res.json({ data: rows, unread, total, page, per_page: perPage, pages: Math.max(1, Math.ceil(total / perPage)) });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// POST /api/notifications/read
app.post('/api/notifications/read', loginRequired, async (req, res) => {
  try {
    const user = await getUser(req);
    await query('UPDATE notifications SET is_read=1 WHERE user_id=$1', [user.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/badges
app.get('/api/badges', async (req, res) => {
  try {
    await seedBadges();
    const { rows } = await query('SELECT * FROM badges ORDER BY min_wins');
    res.json({ data: rows });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/user/badges
app.get('/api/user/badges', loginRequired, async (req, res) => {
  try {
    const user = await getUser(req);
    await computeUserBadges(user.id);
    const { rows } = await query(`SELECT b.*, ub.earned FROM user_badges ub
      JOIN badges b ON b.id = ub.badge_id
      WHERE ub.user_id=$1 ORDER BY ub.earned DESC`, [user.id]);
    res.json({ data: rows });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/badges/progress
app.get('/api/badges/progress', loginRequired, async (req, res) => {
  try {
    const user = await getUser(req);
    const { rows: winRows } = await query(`SELECT t.game, COUNT(*) as w FROM matches m
      JOIN participants p ON p.id = m.winner_id
      JOIN members mb ON mb.participant_id = p.id
      JOIN tournaments t ON t.id = p.tournament_id
      WHERE mb.user_id=$1 GROUP BY t.game`, [user.id]);
    const winsByGame = {};
    let totalWins = 0;
    for (const r of winRows) {
      winsByGame[r.game] = parseInt(r.w);
      totalWins += parseInt(r.w);
    }
    const gamesPlayed = Object.keys(winsByGame).length;
    const { rows: earnedRows } = await query('SELECT badge_id FROM user_badges WHERE user_id=$1', [user.id]);
    const earnedSet = new Set(earnedRows.map(r => r.badge_id));
    await seedBadges();
    const { rows: badgeRows } = await query('SELECT * FROM badges ORDER BY min_wins');
    const result = [];
    for (const b of badgeRows) {
      let current;
      if (b.game) {
        current = winsByGame[b.game] || 0;
      } else if (b.game === '' && b.min_wins === 3 && b.name === 'متعدد المواهب') {
        current = gamesPlayed;
      } else {
        current = totalWins;
      }
      const progress = b.min_wins > 0 ? Math.min(100, Math.floor((current / b.min_wins) * 100)) : 100;
      result.push({
        id: b.id, name: b.name, description: b.description,
        icon: b.icon, game: b.game, min_wins: b.min_wins,
        current, progress,
        earned: earnedSet.has(b.id),
        remaining: Math.max(0, b.min_wins - current),
      });
    }
    result.sort((a, b) => {
      if (a.earned !== b.earned) return a.earned ? 1 : -1;
      if (!a.earned) return b.progress - a.progress;
      return b.min_wins - a.min_wins;
    });
    res.json({ data: result, total_wins: totalWins, games_played: gamesPlayed });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/user/ranking
app.get('/api/user/ranking', loginRequired, async (req, res) => {
  try {
    const user = await getUser(req);
    const { rows: wRows } = await query(`SELECT COUNT(*) as c FROM matches m
      JOIN participants p ON p.id = m.winner_id
      JOIN members mb ON mb.participant_id = p.id
      WHERE mb.user_id=$1`, [user.id]);
    const wins = parseInt(wRows[0].c);
    const { rows: rankRows } = await query(`SELECT COUNT(*) + 1 as rank FROM (
      SELECT mb.user_id, COUNT(m.id) as wins FROM matches m
      JOIN participants p ON p.id = m.winner_id
      JOIN members mb ON mb.participant_id = p.id
      GROUP BY mb.user_id HAVING COUNT(m.id) > $1
    ) sub`, [wins]);
    const rank = rankRows.length > 0 ? parseInt(rankRows[0].rank) : 1;
    const badges = await computeUserBadges(user.id);
    res.json({ wins, rank, badge_count: badges.length });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/ranking
app.get('/api/ranking', async (req, res) => {
  try {
    const { page, perPage, offset } = getPaginationArgs(req);
    const { rows: cRows } = await query(`SELECT COUNT(*) as c FROM (
      SELECT mb.user_id FROM matches m
      JOIN participants p ON p.id = m.winner_id
      JOIN members mb ON mb.participant_id = p.id
      GROUP BY mb.user_id) sub`);
    const total = parseInt(cRows[0].c);
    const { rows } = await query(`SELECT mb.user_id, u.username, COUNT(m.id) as wins
      FROM matches m
      JOIN participants p ON p.id = m.winner_id
      JOIN members mb ON mb.participant_id = p.id
      JOIN users u ON u.id = mb.user_id
      GROUP BY mb.user_id, u.username ORDER BY wins DESC LIMIT $1 OFFSET $2`, [perPage, offset]);
    const result = [];
    for (const r of rows) {
      const { rows: bRows } = await query('SELECT COUNT(*) as c FROM user_badges WHERE user_id=$1', [r.user_id]);
      result.push({ rank: offset + result.length + 1, user_id: r.user_id, username: r.username, wins: parseInt(r.wins), badges: parseInt(bRows[0].c) });
    }
    res.json({ data: result, total, page, per_page: perPage, pages: Math.max(1, Math.ceil(total / perPage)) });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// GET /api/profile
app.get('/api/profile', loginRequired, async (req, res) => {
  try {
    const user = await getUser(req);
    const { rows: tRows } = await query('SELECT COUNT(*) as c FROM tournaments WHERE owner_id=$1', [user.id]);
    const tournaments = parseInt(tRows[0].c);
    const { rows: wRows } = await query(`SELECT COUNT(*) as c FROM matches m
      JOIN participants p ON p.id = m.winner_id
      JOIN members mb ON mb.participant_id = p.id
      WHERE mb.user_id=$1`, [user.id]);
    const wins = parseInt(wRows[0].c);
    await computeUserBadges(user.id);
    const { rows: badges } = await query(`SELECT b.*, ub.earned FROM user_badges ub
      JOIN badges b ON b.id = ub.badge_id
      WHERE ub.user_id=$1 ORDER BY ub.earned DESC`, [user.id]);
    res.json({ user: fmtUser(user), stats: { tournaments, wins }, badges });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

// ─── Error handling ──────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

// ─── Serverless handler ──────────────────────────────────────────────
const handler = serverless(app);
module.exports.handler = handler;

// ─── Initialize DB on cold start ─────────────────────────────────────
initDb().catch(err => console.error('DB init error:', err));
