const API = {
  getToken() { return localStorage.getItem('token'); },
  setToken(t) { if (t) localStorage.setItem('token', t); else localStorage.removeItem('token'); },

  // ── Helpers ────────────────────────────────────────────────────────────

  _uid() { return _supabase.auth.getSession().then(r => r.data.session?.user?.id || null).catch(() => null); },
  _profile(uid) { return _supabase.from('users').select('*').eq('id', uid||'null').maybeSingle().then(r=>r.data||null); },
  _fetch(table, opts={}) {
    let q = _supabase.from(table).select(opts.select||'*');
    if (opts.eq) for (const k in opts.eq) q = q.eq(k, opts.eq[k]);
    if (opts.order) q = q.order(opts.order.by||'id', { ascending: opts.order.asc!==false });
    if (opts.range) q = q.range(opts.range[0], opts.range[1]);
    if (opts.single) return q.maybeSingle();
    return q;
  },
  _fmtUser(u) {
    if (!u) return null;
    const username = u.username || u.user_metadata?.username || (u.email ? u.email.split('@')[0] : null) || '?';
    return { id:u.id, username, display_name:u.display_name||username, email:u.email, role:u.role||'player',     avatar:u.avatar_url||u.avatar||'', points:u.points||0, wins:u.wins||0, losses:u.losses||0, created:u.created_at||u.created };
  },

  // ── Auth ────────────────────────────────────────────────────────────────

  async me() {
    const { data:{session} } = await _supabase.auth.getSession();
    if (!session) return { user: null };
    const { data:{user} } = await _supabase.auth.getUser();
    if (!user) return { user: null };
    let profile = await this._profile(user.id);
    if (!profile) {
      // Try to create profile row on-the-fly (for users who signed up before trigger was added)
      const username = user.user_metadata?.username || user.email?.split('@')[0] || 'player';
      const { error:insErr } = await _supabase.from('users').insert({ id:user.id, username, email:user.email, role:'player' });
      if (!insErr) profile = await this._profile(user.id);
    }
    return { user: this._fmtUser(profile || user) };
  },

  auth: {
    me() { return API.me(); },
    async password(d) {
      const { error } = await _supabase.auth.updateUser({ password: d.new_password });
      if (error) throw error;
      return { ok: true };
    },
    async sendCode(email) {
      const code = String(Math.floor(100000 + Math.random() * 900000));
      return { code };
    },
    async createSession(email, action, username, password) {
      const { data, error } = await _supabase.functions.invoke('verify-otp', {
        body: { email, action, username, password },
      });
      if (error) throw new Error(error.message || 'فشل إنشاء الجلسة');
      if (data?.token) {
        localStorage.setItem('token', data.token);
        if (typeof _supabase !== 'undefined') {
          try { await _supabase.auth.setSession({ access_token: data.token, refresh_token: data.refresh_token || '' }); } catch(e) {}
        }
      }
      return data;
    },
    updateProfile(data) {
      return API._uid().then(uid=>{
        if (!uid) throw new Error('يجب تسجيل الدخول أولاً');
        return _supabase.from('users').update(data).eq('id', uid).then(r=>{
          if (r.error) throw r.error;
          return { ok: true };
        });
      });
    },
  },

  // ── Tournaments ──────────────────────────────────────────────────────────

  tournaments: {
    async list(filters) {
      let q = _supabase.from('tournaments').select('*').order('created', { ascending: false });
      if (filters?.status) q = q.eq('status', filters.status);
      if (filters?.game) q = q.eq('game', filters.game);
      const { data, error } = await q;
      if (error) throw error;
      return { data: data||[] };
    },
    async get(id) {
      const { data, error } = await _supabase.from('tournaments').select('*').eq('id', id).maybeSingle();
      if (error) throw error;
      return { data };
    },
    async create(d) {
      const uid = await API._uid();
      if (!uid) throw new Error('يجب تسجيل الدخول أولاً');
      const { data, error } = await _supabase.from('tournaments').insert({ ...d, owner_id: uid }).select().maybeSingle();
      if (error) throw error;
      return data;
    },
    async update(id, d) {
      const { data, error } = await _supabase.from('tournaments').update(d).eq('id', id).select().maybeSingle();
      if (error) throw error;
      return data;
    },
    async participants(id) {
      const { data, error } = await _supabase.from('participants').select('*').eq('tournament_id', id).order('seed');
      if (error) throw error;
      return { data: data||[] };
    },
    async join(id, d) {
      const uid = await API._uid();
      if (!uid) throw new Error('يجب تسجيل الدخول أولاً');
      const p = { tournament_id: id, owner_id: uid, name: d?.team_name||'Team' };
      const { data:pro } = await _supabase.from('users').select('username').eq('id', uid).maybeSingle();
      if (pro) p.name = pro.username;
      const { data, error } = await _supabase.from('participants').insert(p).select().maybeSingle();
      if (error) throw error;
      // Add member
      await _supabase.from('members').insert({ participant_id: data.id, user_id: uid });
      // Log activity
      await _supabase.from('activities').insert({ user_id: uid, action: 'joined', target_type: 'tournament', target_id: id, detail: 'انضم إلى البطولة' });
      return data;
    },
    async matches(id) {
      const { data, error } = await _supabase.from('matches').select('*').eq('tournament_id', id).order('round').order('pos');
      if (error) throw error;
      return { data: data||[] };
    },
    async generate(id) {
      const uid = await API._uid();
      if (!uid) throw new Error('يجب تسجيل الدخول أولاً');
      const { data: t, error:te } = await _supabase.from('tournaments').select('*').eq('id', id).maybeSingle();
      if (te||!t) throw new Error('البطولة غير موجودة');
      const { data: parts } = await _supabase.from('participants').select('*').eq('tournament_id', id);
      if (!parts||parts.length<2) throw new Error('يجب وجود 2 مشاركين على الأقل');
      if (t.format==='rr') {
        let r=1;
        for (let i=0;i<parts.length;i++) for (let j=i+1;j<parts.length;j++) {
          await _supabase.from('matches').insert({ tournament_id:id, round:r++, pos:0, team1_id:parts[i].id, team2_id:parts[j].id });
        }
      } else {
        const shuffled=[...parts].sort(()=>Math.random()-0.5);
        let round=1, current=shuffled;
        while (current.length>=2) {
          const next=[];
          for (let i=0;i<current.length;i+=2) {
            if (i+1<current.length) {
              await _supabase.from('matches').insert({ tournament_id:id, round, pos:i/2, team1_id:current[i].id, team2_id:current[i+1].id });
              next.push(null);
            } else { next.push(current[i]); }
          }
          current=next; round++;
        }
        if (current.length===1) {
          await _supabase.from('matches').insert({ tournament_id:id, round, pos:0, team1_id:current[0].id, team2_id:null });
        }
      }
      if (t.status==='open') await _supabase.from('tournaments').update({ status:'running' }).eq('id', id);
      return { ok: true };
    },
    async updateMatch(tid, mid, d) {
      const uid = await API._uid();
      if (!uid) throw new Error('يجب تسجيل الدخول أولاً');
      const updates = {};
      ['team1_id','team2_id','score1','score2','winner_id','status','scheduled','played'].forEach(f=>{
        if (d[f]!==undefined) updates[f]=d[f];
      });
      const { error } = await _supabase.from('matches').update(updates).eq('id', mid);
      if (error) throw error;
      if (d.finish) {
        const { data:rem } = await _supabase.from('matches').select('id').eq('tournament_id',tid).eq('status','waiting');
        if (!rem||rem.length===0) await _supabase.from('tournaments').update({ status:'finished' }).eq('id', tid);
      }
      // Recalculate points
      if (d.winner_id) {
        const { data:p } = await _supabase.from('participants').select('owner_id').eq('id',d.winner_id).maybeSingle();
        if (p?.owner_id) API._recalcPoints(p.owner_id);
      }
      return { ok:true };
    },
    async clear(id) {
      const { error } = await _supabase.from('matches').delete().eq('tournament_id', id);
      if (error) throw error;
      await _supabase.from('tournaments').update({ status:'open' }).eq('id',id);
      return { ok:true };
    },
    async questions(id) {
      const { data, error } = await _supabase.from('tournament_questions').select('*').eq('tournament_id',id).order('created');
      if (error) throw error;
      return { data:data||[] };
    },
    async addQuestion(id, q) {
      const { data, error } = await _supabase.from('tournament_questions').insert({ tournament_id:id, question:q.question||q }).select().maybeSingle();
      if (error) throw error;
      return data;
    },
    async deleteQuestion(tid, qid) {
      const { error } = await _supabase.from('tournament_questions').delete().eq('id',qid);
      if (error) throw error;
      return { ok:true };
    },
    async applications(id) {
      const { data, error } = await _supabase.from('tournament_applications').select('*').eq('tournament_id',id);
      if (error) throw error;
      return { data:data||[] };
    },
    async acceptApplication(tid, uid) {
      await _supabase.from('tournament_applications').update({ status:'accepted' }).eq('tournament_id',tid).eq('user_id',uid);
      const { data:p } = await _supabase.from('users').select('username').eq('id',uid).maybeSingle();
      await _supabase.from('participants').insert({ tournament_id:tid, owner_id:uid, name:p?.username||'Player' });
      await _supabase.from('notifications').insert({ user_id:uid, type:'dm', message:'تم قبول طلب انضمامك', link:'/tournament.html?id='+tid });
      return { ok:true };
    },
    async rejectApplication(tid, uid) {
      await _supabase.from('tournament_applications').update({ status:'rejected' }).eq('tournament_id',tid).eq('user_id',uid);
      await _supabase.from('notifications').insert({ user_id:uid, type:'dm', message:'تم رفض طلب انضمامك', link:'/tournament.html?id='+tid });
      return { ok:true };
    },
    async bans(id) {
      const { data, error } = await _supabase.from('tournament_bans').select('*').eq('tournament_id',id);
      if (error) throw error;
      return { data:data||[] };
    },
    async ban(tid, uid, reason) {
      const admin = await API._uid();
      await _supabase.from('tournament_bans').insert({ tournament_id:tid, user_id:uid, banned_by:admin, reason:reason||'' });
      // Remove participant if exists
      await _supabase.from('participants').delete().eq('tournament_id',tid).eq('owner_id',uid);
      return { ok:true };
    },
    async unban(tid, uid) {
      await _supabase.from('tournament_bans').delete().eq('tournament_id',tid).eq('user_id',uid);
      return { ok:true };
    },
  },

  // ── Messages / Chat ──────────────────────────────────────────────────────

  messages: {
    async list(tid, receiverId) {
      let q = _supabase.from('messages').select('*').order('created', { ascending: true });
      if (tid) q = q.eq('tournament_id', tid);
      if (receiverId) {
        const uid = await API._uid();
        q = q.or(`and(user_id.eq.${uid},receiver_id.eq.${receiverId}),and(user_id.eq.${receiverId},receiver_id.eq.${uid})`);
      }
      const { data, error } = await q;
      if (error) throw error;
      return { data: data||[] };
    },
    async send(d) {
      const uid = await API._uid();
      if (!uid) throw new Error('يجب تسجيل الدخول أولاً');
      const { data, error } = await _supabase.from('messages').insert({
        tournament_id: d.tournament_id||null, user_id: uid,
        receiver_id: d.receiver_id||null, content: d.content,
        type: d.type||'chat',
      }).select().maybeSingle();
      if (error) throw error;
      return data;
    },
    async delete(id) {
      const { error } = await _supabase.from('messages').delete().eq('id',id);
      if (error) throw error;
      return { ok:true };
    },
  },

  chat: {
    async conversations() {
      const uid = await API._uid();
      if (!uid) return { data: [] };
      // Tournament conversations
      const { data:parts } = await _supabase.from('members').select('participant_id').eq('user_id',uid);
      const pids = (parts||[]).map(p=>p.participant_id);
      let conv = [];
      if (pids.length) {
        const { data:tourns } = await _supabase.from('participants').select('tournament_id').in('id',pids);
        const tids = [...new Set((tourns||[]).map(t=>t.tournament_id))];
        if (tids.length) {
          const { data:ts } = await _supabase.from('tournaments').select('id,title,status').in('id',tids).order('created',{ascending:false});
          for (const t of (ts||[])) {
            const { data:last } = await _supabase.from('messages').select('created').eq('tournament_id',t.id).is('receiver_id',null).order('created',{ascending:false}).limit(1);
            conv.push({ type:'tournament', id:t.id, title:t.title, status:t.status, partner_id:null, last_msg:last?.[0]?.created||null });
          }
        }
      }
      // DM conversations
      const { data:dms } = await _supabase.from('messages').select('user_id,receiver_id,created')
        .or(`user_id.eq.${uid},receiver_id.eq.${uid}`)
        .is('tournament_id',null).not('receiver_id','is',null)
        .order('created',{ascending:false});
      const seen = new Set();
      for (const m of (dms||[])) {
        const pid = m.user_id===uid ? m.receiver_id : m.user_id;
        if (!pid||seen.has(pid)) continue;
        seen.add(pid);
        const { data:pro } = await _supabase.from('users').select('username,role,avatar_url').eq('id',pid).maybeSingle();
        conv.push({ type:'dm', id:pid, title:pro?.username||'?', partner_id:pid, status:null, last_msg:m.created||null });
      }
      conv.sort((a,b)=>(a.last_msg||'')<(b.last_msg||'')?1:-1);
      return { data: conv };
    },
    typing(d) { /* Realtime handles typing indicators via channel presence */ return Promise.resolve({ok:true}); },
    getTyping(convKey) { return Promise.resolve({typing:false}); },
  },

  // ── Users ────────────────────────────────────────────────────────────────

  users: {
    async updateUsername(newName) {
      if (!newName || newName.length < 2) throw new Error('اسم المستخدم قصير جداً');
      if (!/^[a-z][a-z0-9_]*$/.test(newName)) throw new Error('فقط أحرف إنجليزية صغيرة وأرقام و _');
      if (newName.length < 3) throw new Error('اسم المستخدم يجب أن يكون 3 أحرف على الأقل');
      const { data, error } = await _supabase.functions.invoke('verify-otp', {
        body: { action: 'update-username', newUsername: newName },
      });
      if (error) throw new Error(error.message || 'فشل تحديث اسم المستخدم');
      if (data?.error) throw new Error(data.error);
      return { ok: true };
    },
    async updateDisplayName(name) {
      if (!name || !name.trim()) throw new Error('الاسم فارغ');
      const uid = await API._uid();
      if (!uid) throw new Error('يجب تسجيل الدخول أولاً');
      const { error } = await _supabase.from('users').update({ display_name: name.trim() }).eq('id', uid);
      if (error) throw error;
      return { ok: true };
    },
    async ping() {
      const uid = await API._uid();
      if (uid) await _supabase.from('users').update({ last_seen: new Date().toISOString() }).eq('id',uid);
      return { ok:true };
    },
    async online() {
      const { data } = await _supabase.from('users').select('id,last_seen');
      const now = Date.now();
      const onlineIds = (data||[]).filter(u=>u.last_seen&&(now-new Date(u.last_seen).getTime())<60000).map(u=>u.id);
      return { online: onlineIds };
    },
  },

  // ── Misc ──────────────────────────────────────────────────────────────────

  kick(tid, uid) { return this.tournaments.ban(tid, uid, 'Kicked'); },
  _recalcPoints(uid) {
    if (!uid) return;
    // Points recalc happens server-side via DB trigger in Supabase
  },

  leaderboard: {
    async list(page, perPage) {
      page = page||1; perPage = perPage||20;
      const from = (page-1)*perPage; const to = from+perPage-1;
      const { data, error, count } = await _supabase.from('users').select('id,username,points,wins', { count:'exact' })
        .order('points', { ascending: false }).range(from, to);
      if (error) return { data:[], page, pages:1, total:0 };
      const totalPages = Math.ceil((count||0)/perPage);
      return {
        data: (data||[]).map((u,i)=>({ rank:from+i+1, user_id:u.id, name:u.username, points:u.points||0, wins:u.wins||0 })),
        page, pages: Math.max(1,totalPages), total: count||0,
      };
    },
  },

  dashboard: {
    async stats() {
      const [total, running, openC, finished, usersC, partsC, games, daysData] = await Promise.all([
        _supabase.from('tournaments').select('id', { count:'exact',head:true }),
        _supabase.from('tournaments').select('id', { count:'exact',head:true }).eq('status','running'),
        _supabase.from('tournaments').select('id', { count:'exact',head:true }).eq('status','open'),
        _supabase.from('tournaments').select('id', { count:'exact',head:true }).eq('status','finished'),
        _supabase.from('users').select('id', { count:'exact',head:true }),
        _supabase.from('participants').select('id', { count:'exact',head:true }),
        _supabase.from('tournaments').select('game'),
        Promise.all([...Array(7).keys()].map(i=>{
          const d = new Date(Date.now()-i*86400000); const day = d.toISOString().split('T')[0];
          return _supabase.from('tournaments').select('id',{count:'exact',head:true}).gte('created',day+'T00:00:00').lte('created',day+'T23:59:59').then(r=>({date:day,count:r.count||0}));
        })),
      ]);
      const gameCounts = {};
      for (const r of (games.data||[])) { const g=r.game||'غير محدد'; gameCounts[g]=(gameCounts[g]||0)+1; }
      const gamesArr = Object.entries(gameCounts).map(([game,count])=>({game,count})).sort((a,b)=>b.count-a.count).slice(0,5);
      return { total:total.count||0, running:running.count||0, open:openC.count||0, finished:finished.count||0, users:usersC.count||0, participants:partsC.count||0, games:gamesArr, days:daysData.reverse() };
    },
    async tournaments() {
      const uid = await API._uid();
      const { data } = await _supabase.from('tournaments').select('*').eq('owner_id',uid||'null').order('created',{ascending:false});
      return { data:data||[] };
    },
  },

  activities: {
    async list() {
      const { data, error } = await _supabase.from('activities').select('*')
        .order('created',{ascending:false}).range(0,49);
      if (error) return { data:[] };
      return { data:data||[] };
    },
  },

  notifications: {
    async list() {
      const uid = await API._uid();
      if (!uid) return { data:[], unread:0 };
      const { data, error } = await _supabase.from('notifications').select('*')
        .eq('user_id',uid).order('created',{ascending:false}).range(0,49);
      if (error) return { data:[], unread:0 };
      return { data:data||[], unread:(data||[]).filter(n=>n.is_read===0).length };
    },
    async read() {
      const uid = await API._uid();
      if (uid) await _supabase.from('notifications').update({ is_read:1 }).eq('user_id',uid).eq('is_read',0);
      return { ok:true };
    },
  },

  profile: {
    async get() {
      const uid = await API._uid();
      if (!uid) return { user: null, stats: {}, badges: [] };
      const p = await API._profile(uid);
      const { count: tCount } = await _supabase.from('participants').select('id', { count:'exact',head:true }).eq('owner_id',uid);
      const { data: badgeRows } = await _supabase.from('user_badges').select('*,badges(*)').eq('user_id',uid);
      return {
        user: API._fmtUser(p),
        stats: { tournaments: tCount||0, wins: p?.wins||0, losses: p?.losses||0, points: p?.points||0 },
        badges: (badgeRows||[]).map(b=>({ id:b.badge_id, name:b.badges?.name||'', icon:b.badges?.icon||'trophy', description:b.badges?.description||'', earned:b.earned })),
      };
    },
  },

  // ── Badges ──────────────────────────────────────────────────────────────

  badges: {
    async list() {
      const { data, error } = await _supabase.from('badges').select('*').order('min_wins');
      if (error) return { data: [] };
      return { data: data||[] };
    },
    async progress() {
      const uid = await API._uid();
      if (!uid) return { data: [], total_wins: 0, games_played: 0 };
      const p = await API._profile(uid);
      const total_wins = p?.wins||0;
      const { data: parts } = await _supabase.from('participants').select('tournament_id, tournament:tournaments(game)').eq('owner_id', uid);
      const gamesSet = new Set((parts||[]).map(r=>r.tournament?.game).filter(Boolean));
      const games_played = gamesSet.size;
      const { data: badgesAll, error: be } = await _supabase.from('badges').select('*').order('min_wins');
      if (be) return { data: [], total_wins, games_played };
      const { data: earnedRows } = await _supabase.from('user_badges').select('badge_id').eq('user_id', uid);
      const earnedSet = new Set((earnedRows||[]).map(r=>r.badge_id));
      const data = (badgesAll||[]).map(b => {
        const earned = earnedSet.has(b.id);
        let current = 0, progress = 0, remaining = b.min_wins;
        if (b.icon === 'diamond') {
          current = games_played;
          progress = b.min_wins > 0 ? Math.min(100, Math.round(games_played/b.min_wins*100)) : 0;
          remaining = Math.max(0, b.min_wins - games_played);
        } else {
          current = total_wins;
          progress = b.min_wins > 0 ? Math.min(100, Math.round(total_wins/b.min_wins*100)) : 0;
          remaining = Math.max(0, b.min_wins - total_wins);
        }
        return { ...b, current, progress: earned ? 100 : progress, earned, remaining: earned ? 0 : remaining };
      });
      return { data, total_wins, games_played };
    },
  },

  async search(q, opts) {
    if (!q||q.length<2) return { data:[] };
    let query = _supabase.from('tournaments').select('*')
      .or(`title.ilike.%${q}%,code.ilike.%${q}%,game.ilike.%${q}%`)
      .order('created',{ascending:false}).range(0,49);
    if (opts?.status) query = query.eq('status',opts.status);
    if (opts?.game) query = query.eq('game',opts.game);
    const { data, error } = await query;
    if (error) return { data:[] };
    return { data:data||[] };
  },

  async games() {
    const { data, error } = await _supabase.from('tournaments').select('game');
    if (error) return { data: [] };
    const games = [...new Set((data||[]).map(t=>t.game).filter(Boolean))];
    return { data: games };
  },
};
