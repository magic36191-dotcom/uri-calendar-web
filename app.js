(() => {
  // ================= 기본 설정 =================
  const KINDS = [
    { key: 'us',   name: '우리', color: '#8FB8E8' },
    { key: 'kid1', name: '첫째', color: '#F6B48F' },
    { key: 'kid2', name: '둘째', color: '#8FD3C3' },
  ];
  const OWNERS = ['엄마', '아빠', '같이'];
  const SCOPES = 'https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events';
  const API = 'https://www.googleapis.com/calendar/v3';
  const HOLIDAY_CAL = 'ko.south_korea#holiday@group.v.calendar.google.com';
  const OWNER_RE = /\[\s*담당\s*:\s*(엄마|아빠|같이)\s*\]/;
  const ANNIV_RE = /\[\s*기념일\s+(\d{4}-\d{2}-\d{2})\s*\]/g;
  const LUNAR_RE = /\[\s*기념일\s+음력[^\]]*\]/g;
  const THEMES = {
    peach: { name: '복숭아', accent: '#F4A9B7', deep: '#B84A63', soft: '#F6E3E3' },
    mint: { name: '민트', accent: '#A8DCCB', deep: '#2F7A66', soft: '#E0F2EC' },
    sky: { name: '하늘', accent: '#A9CBEA', deep: '#2F6A9E', soft: '#E0EDF8' },
    lavender: { name: '라벤더', accent: '#CDBDEB', deep: '#6A4FA3', soft: '#ECE5F7' },
    lemon: { name: '레몬', accent: '#F5DE92', deep: '#8A6A10', soft: '#FBF2D3' },
  };
  const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Seoul';
  const DOW = ['일', '월', '화', '수', '목', '금', '토'];

  const app = document.getElementById('app');
  const sheetRoot = document.getElementById('sheet-root');
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} },
  };
  const settings = {
    get eveTime() { return store.get('eveTime') || '21:00'; },
    get eveOn() { return store.get('eveOn') !== '0'; },
    get beforeOn() { return store.get('beforeOn') !== '0'; },
    get theme() { return THEMES[store.get('theme')] ? store.get('theme') : 'peach'; },
    get mode() { return store.get('mode') || 'auto'; },
    get fs() { return store.get('fs') || '1'; },
    get me() { return store.get('me') || ''; },
  };
  const FONTS = [['0.92', '작게'], ['1', '보통'], ['1.12', '크게'], ['1.25', '아주 크게']];
  function applyFont() { document.body.style.zoom = settings.fs === '1' ? '' : settings.fs; }
  applyFont();
  function hexRgba(h, a) { const n = parseInt(h.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }
  function applyTheme() {
    const t = THEMES[settings.theme], r = document.documentElement;
    const dark = settings.mode === 'dark' || (settings.mode === 'auto' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    r.dataset.theme = dark ? 'dark' : 'light';
    r.style.setProperty('--accent', t.accent);
    r.style.setProperty('--accent-deep', dark ? t.accent : t.deep);
    r.style.setProperty('--soft', dark ? hexRgba(t.accent, .22) : t.soft);
    const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = dark ? '#1F1B19' : '#FBF6EE';
  }
  applyTheme();
  if (window.matchMedia) { try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme); } catch {} }
  function tpls() { try { return JSON.parse(store.get('tpls') || '[]'); } catch { return []; } }
  function setTpls(a) { store.set('tpls', JSON.stringify(a)); }
  function hiddenSet() { try { return new Set(JSON.parse(store.get('hidden') || '[]')); } catch { return new Set(); } }

  const state = {
    token: null, tokenExp: 0, tokenClient: null,
    tab: 'home', shop: null, owner: store.get('ownerF') || '', hidden: hiddenSet(), anniv: [], lastYear: { key: '', items: [] },
    view: store.get('view') || 'week',
    anchor: new Date(), selDay: startOfDay(new Date()),
    calendars: [], events: [], holidays: new Map(),
    loading: false, error: null, loadedAt: 0,
  };

  // ================= 날짜 도우미 =================
  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function mondayOf(d) { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
  function sundayOf(d) { const x = startOfDay(d); x.setDate(x.getDate() - x.getDay()); return x; }
  function sameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
  function ymd(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  function hm(d) { return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
  function fromYmd(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
  function timeLabel(d) { const h = d.getHours(), m = d.getMinutes(); return `${h < 12 ? '오전' : '오후'} ${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}`; }
  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function plainText(html) { const div = document.createElement('div'); div.innerHTML = String(html || '').replace(/<br\s*\/?>/gi, '\n'); return div.textContent || ''; }

  function dayDiff(a, b) { return Math.round((startOfDay(b) - startOfDay(a)) / 86400000); }
  // 일정의 마지막 날 (종일 일정의 끝은 '다음 날 0시'로 저장돼 있어서 하루 뺀다)
  function lastDay(ev) {
    const s = startOfDay(ev.start);
    let e = startOfDay(ev.end);
    if (+ev.end > +ev.start && +ev.end === +e) e = addDays(e, -1);
    return e < s ? s : e;
  }
  function spanDays(ev) { return dayDiff(ev.start, lastDay(ev)) + 1; }
  function md(d) { return `${d.getMonth() + 1}/${d.getDate()}(${DOW[d.getDay()]})`; }
  function whenLabel(ev, day) {
    const n = spanDays(ev);
    if (n === 1) return ev.allDay ? '하루 종일' : timeLabel(ev.start);
    const k = day ? dayDiff(ev.start, day) + 1 : 0;
    const tail = ` · ${n}일간${k ? ` (${k}일째)` : ''}`;
    if (ev.allDay) return `${md(ev.start)} – ${md(lastDay(ev))}${tail}`;
    return `${md(ev.start)} ${timeLabel(ev.start)} – ${md(ev.end)} ${timeLabel(ev.end)}${tail}`;
  }

  function viewRange() {
    if (state.tab === 'home') { const t = startOfDay(new Date()); return [t, addDays(t, 7)]; }
    const a = state.anchor;
    if (state.view === 'week') { const s = mondayOf(a); return [s, addDays(s, 7)]; }
    if (state.view === 'month') { const s = sundayOf(new Date(a.getFullYear(), a.getMonth(), 1)); return [s, addDays(s, 42)]; }
    return [new Date(a.getFullYear(), 0, 1), new Date(a.getFullYear() + 1, 0, 1)];
  }

  let toastTimer;
  function toast(msg, act) {
    const t = document.getElementById('toast');
    if (act) {
      t.textContent = msg + ' ';
      const b = document.createElement('button'); b.type = 'button'; b.textContent = act.label;
      b.style.cssText = 'background:none;border:0;color:#FFD9A8;font:inherit;font-weight:700;padding:4px 6px;cursor:pointer';
      b.onclick = () => { t.classList.remove('show'); t.style.pointerEvents = ''; act.fn(); };
      t.appendChild(b); t.style.pointerEvents = 'auto';
    } else { t.textContent = msg; t.style.pointerEvents = ''; }
    t.classList.add('show'); clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.classList.remove('show'); t.style.pointerEvents = ''; }, act ? 8000 : 2400);
  }
  const ICON = {
    left: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
    right: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
    refresh: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
    gear: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    search: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
    mic: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
    plus: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    home: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11l8-7 8 7v9H4z"/></svg>',
    cal: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>',
    cart: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 6h15l-2 9H8zM5 6L4 3H2M9 20h.01M17 20h.01"/></svg>',
    more: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 12h.01M12 12h.01M18 12h.01"/></svg>',
    star: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z"/></svg>',
    pencil: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16z"/></svg>',
    check: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>',
  };

  // ================= 구글 로그인 =================
  function initAuth() {
    if (!window.google?.accounts?.oauth2) { setTimeout(initAuth, 200); return; }
    state.tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: window.CONFIG.clientId,
      scope: SCOPES,
      callback: onToken,
      error_callback: (e) => {
        if (e?.type !== 'popup_closed') console.warn(e);
        const wasSilent = state.silentBusy; state.silentBusy = false;
        if (wasSilent && state.token && Date.now() < state.tokenExp) return; // 아직 쓸 수 있는 토큰이 있으면 화면 그대로
        renderLogin();
      },
    });
    const saved = Number(store.get('tokenExp') || 0);
    if (store.get('token') && saved > Date.now()) onToken({ access_token: store.get('token'), expires_at: saved });
    else if (store.get('signedIn')) {
      // 지난번에 로그인한 적이 있으면 먼저 조용히 다시 연결해 본다 (안 되면 버튼 화면)
      renderMessage('다시 연결하는 중…', '잠시만 기다려 주세요');
      silentToken();
      setTimeout(() => { if (!state.token) renderLogin(); }, 6000);
    } else renderLogin();
  }
  // 사용자가 누르지 않아도 구글 로그인을 조용히 갱신해 본다. 브라우저가 막으면 조용히 실패하고, 만료됐을 때만 버튼 화면이 나온다.
  function silentToken() {
    if (!state.tokenClient || state.silentBusy || !store.get('signedIn')) return;
    state.silentBusy = true;
    try { state.tokenClient.requestAccessToken({ prompt: 'none', login_hint: store.get('email') || undefined }); } catch { state.silentBusy = false; }
    setTimeout(() => { state.silentBusy = false; }, 10000);
  }
  function requestToken() {
    state.tokenClient.requestAccessToken({ prompt: store.get('signedIn') ? '' : 'consent', login_hint: store.get('email') || undefined });
  }
  async function onToken(resp) {
    state.silentBusy = false;
    if (resp.error) { if (!(state.token && Date.now() < state.tokenExp)) renderLogin(); return; }
    const had = state.calendars && state.calendars.length;
    state.token = resp.access_token;
    state.tokenExp = resp.expires_at || Date.now() + (Number(resp.expires_in || 3600) - 60) * 1000;
    store.set('signedIn', '1'); store.set('token', state.token); store.set('tokenExp', String(state.tokenExp));
    if (had) { if (!sheetRoot.innerHTML) await loadRange(); else render(); return; } // 이미 열려 있던 화면은 그대로 두고 토큰만 교체
    try { await loadCalendars(); } catch (e) { if (e.message !== 'reauth') renderMessage('캘린더를 불러오지 못했어요', e.message); return; }
    await loadAnniv().catch(() => {});
    await loadRange();
  }
  function expire() { state.token = null; store.del('token'); store.del('tokenExp'); closeSheet(); renderLogin(); }
  async function api(path, { params, method = 'GET', body } = {}) {
    if (!state.token || Date.now() > state.tokenExp) { silentToken(); expire(); throw new Error('reauth'); }
    const url = new URL(API + path);
    Object.entries(params || {}).forEach(([k, v]) => url.searchParams.set(k, v));
    const r = await fetch(url, {
      method,
      headers: { Authorization: 'Bearer ' + state.token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 401) { expire(); throw new Error('reauth'); }
    if (!r.ok) {
      let msg = ''; try { msg = (await r.json()).error?.message || ''; } catch {}
      if (r.status === 403 && /insufficient authentication scopes/i.test(msg)) { store.del('signedIn'); expire(); toast('구글 권한이 부족해요. 로그인 창에서 모든 항목을 체크해 주세요'); throw new Error('reauth'); }
      throw new Error(`구글 캘린더 오류 (${r.status}) ${msg}`.trim());
    }
    return r.status === 204 ? null : r.json();
  }

  // ================= 데이터 =================
  async function loadCalendars() {
    const res = await api('/users/me/calendarList', { params: { maxResults: 250 } });
    const items = res.items || [];
    const primary = items.find(c => c.primary);
    if (primary) store.set('email', primary.id);
    state.calendars = KINDS.map(k => {
      const c = items.find(c => (c.summaryOverride || c.summary || '').trim() === k.name);
      return c ? { ...k, id: c.id, label: c.summaryOverride || c.summary } : null;
    }).filter(Boolean);
    const hol = items.find(c => /holiday/.test(c.id) && /south_korea/.test(c.id));
    state.holidayCal = hol ? hol.id : HOLIDAY_CAL;
  }
  async function listAll(calId, from, to) {
    let pageToken, out = [];
    do {
      const params = { timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: 2500 };
      if (pageToken) params.pageToken = pageToken;
      const r = await api(`/calendars/${encodeURIComponent(calId)}/events`, { params });
      out = out.concat(r.items || []);
      pageToken = r.nextPageToken;
    } while (pageToken);
    return out;
  }
  let loadSeq = 0;
  async function loadRange() {
    const seq = ++loadSeq;
    searchCache = null;
    state.loading = true; state.error = null; render();
    try {
      const [from, to] = viewRange();
      const lists = await Promise.all(state.calendars.map(cal =>
        listAll(cal.id, from, to).then(items => items.filter(e => e.status !== 'cancelled').map(e => toEvent(e, cal)))
      ));
      const hol = await listAll(state.holidayCal, from, to).catch(() => []);
      if (seq !== loadSeq) return;
      state.holidays = new Map(hol.filter(e => e.start?.date).map(e => [e.start.date, e.summary]));
      state.events = lists.flat().sort((a, b) => (b.allDay - a.allDay) || (a.start - b.start));
      state.loadedAt = Date.now();
    } catch (e) {
      if (e.message !== 'reauth') state.error = e.message || String(e);
    }
    if (seq !== loadSeq) return;
    state.loading = false; render();
    if (state.tab === 'home') loadLastYear();
  }
  function parseChk(v) {
    if (!v) return null;
    try { const o = JSON.parse(v); if (Array.isArray(o.i) && o.i.length) return { i: o.i.map(String), d: Array.isArray(o.d) ? o.d.map(String) : [] }; } catch {}
    return null;
  }
  function parseAck(v) { try { const o = JSON.parse(v); if (o && o.by) return { by: String(o.by), at: +o.at || 0 }; } catch {} return null; }
  // 일정 하나의 공유 속성(준비물·확인)을 바꿀 때는 전체 맵을 보낸다 (null = 지우기)
  function sharedPatch(ev, changes) { return Object.assign({}, (ev && ev.shared) || {}, changes); }
  function applyShared(ev, map) {
    const m = {}; Object.keys(map).forEach(k => { if (map[k] != null) m[k] = map[k]; });
    ev.shared = m; ev.chk = parseChk(m.chk); ev.ack = parseAck(m.ack);
  }
  function evToBody(ev) {
    const b = { summary: ev.title, location: ev.location || '', description: [ev.owner ? `[담당: ${ev.owner}]` : '', ev.memo].filter(Boolean).join('\n') };
    if (ev.allDay) { b.start = { date: ymd(ev.start) }; b.end = { date: ymd(ev.end) }; }
    else { b.start = { dateTime: ev.start.toISOString() }; b.end = { dateTime: ev.end.toISOString() }; }
    if (Object.keys(ev.shared || {}).length) b.extendedProperties = { shared: ev.shared };
    return b;
  }
  function toEvent(e, cal) {
    const allDay = !!e.start?.date;
    const start = allDay ? fromYmd(e.start.date) : new Date(e.start.dateTime);
    const end = allDay ? fromYmd(e.end.date) : new Date(e.end?.dateTime || e.start.dateTime);
    const desc = plainText(e.description);
    const m = desc.match(OWNER_RE);
    return {
      id: e.id, title: e.summary || '(제목 없음)', start, end, allDay, cal,
      owner: m ? m[1] : null, memo: desc.replace(OWNER_RE, '').replace(ANNIV_RE, '').replace(LUNAR_RE, '').trim(),
      shared: Object.assign({}, (e.extendedProperties && e.extendedProperties.shared) || {}),
      chk: parseChk(e.extendedProperties && e.extendedProperties.shared && e.extendedProperties.shared.chk),
      ack: parseAck(e.extendedProperties && e.extendedProperties.shared && e.extendedProperties.shared.ack),
      location: e.location || '', recurring: !!e.recurringEventId,
    };
  }
  const ownerOk = (e) => !state.owner || e.owner === state.owner || (state.owner !== '같이' && e.owner === '같이');
  function visibleEvents() { return state.events.filter(e => !state.hidden.has(e.cal.key) && ownerOk(e)); }
  function eventsOn(day, all) {
    const s = startOfDay(day), e = addDays(s, 1);
    return (all ? state.events : visibleEvents()).filter(ev => ev.start < e && (ev.end > s || (+ev.end === +ev.start && sameDay(ev.start, s))));
  }

  // ================= 화면 =================
  function renderMessage(title, body) { app.innerHTML = `<div class="center"><h1>${esc(title)}</h1><p>${esc(body)}</p></div>`; }
  function renderLogin() {
    const again = !!store.get('signedIn');
    app.innerHTML = `<div class="center">
      <img src="icon-192.png" width="72" height="72" alt="" style="border-radius:18px">
      <h1>우리집 캘린더</h1>
      <p>${again ? '구글 보안 때문에 한동안 쓰지 않으면 다시 연결이 필요해요.<br>' : ''}구글 계정으로 로그인하면 공유 캘린더<br>'우리 · 첫째 · 둘째' 일정을 보여드려요.${again ? '' : '<br><small>구글 권한 창에서 모든 항목을 체크해 주세요.</small>'}</p>
      <button class="primary" id="login" style="margin-top:12px">${again ? '다시 연결' : '구글로 로그인'}</button>
    </div>`;
    document.getElementById('login').onclick = requestToken;
  }

  function headerTitle() {
    const a = state.anchor, now = new Date();
    if (state.view === 'week') {
      const s = mondayOf(a), e = addDays(s, 6);
      const thisWeek = sameDay(s, mondayOf(now));
      return { range: `${s.getMonth() + 1}/${s.getDate()} – ${e.getMonth() + 1}/${e.getDate()}`, title: thisWeek ? '이번 주' : `${s.getMonth() + 1}월 ${Math.ceil((s.getDate() + new Date(s.getFullYear(), s.getMonth(), 1).getDay()) / 7)}째 주`, isNow: thisWeek };
    }
    if (state.view === 'month') return { range: `${a.getFullYear()}년`, title: `${a.getMonth() + 1}월`, isNow: a.getFullYear() === now.getFullYear() && a.getMonth() === now.getMonth() };
    return { range: '연간 보기', title: `${a.getFullYear()}년`, isNow: a.getFullYear() === now.getFullYear() };
  }

  const FAMILY_SVG = `<svg class="family" viewBox="0 0 360 220" role="img" aria-label="엄마, 아빠, 첫째, 둘째가 나란히 서 있는 우리 가족 캐릭터">
      <ellipse cx="112" cy="208" rx="40" ry="6" fill="#8A6A4A" opacity=".14"/><ellipse cx="202" cy="209" rx="44" ry="6" fill="#8A6A4A" opacity=".14"/><ellipse cx="268" cy="207" rx="26" ry="5" fill="#8A6A4A" opacity=".14"/><ellipse cx="318" cy="206" rx="22" ry="5" fill="#8A6A4A" opacity=".14"/>
      <ellipse cx="98" cy="205" rx="9" ry="5" fill="#EFA9B4"/><ellipse cx="126" cy="205" rx="9" ry="5" fill="#EFA9B4"/>
      <ellipse cx="74" cy="166" rx="9" ry="13" fill="#F6C1C8" transform="rotate(20 74 166)"/><ellipse cx="112" cy="152" rx="40" ry="52" fill="#F6C1C8"/><ellipse cx="151" cy="170" rx="8" ry="11" fill="#F6C1C8"/>
      <path d="M112 101l-14-9v18zM112 101l14-9v18z" fill="#E8869A"/><circle cx="112" cy="101" r="4.5" fill="#D9687F"/>
      <circle cx="100" cy="142" r="3.4" fill="#4A3F3A"/><circle cx="124" cy="142" r="3.4" fill="#4A3F3A"/><ellipse cx="91" cy="154" rx="6" ry="4" fill="#F29AA8" opacity=".55"/><ellipse cx="133" cy="154" rx="6" ry="4" fill="#F29AA8" opacity=".55"/><path d="M105 154q7 7 14 0" stroke="#4A3F3A" stroke-width="2.4" fill="none" stroke-linecap="round"/>
      <ellipse cx="186" cy="206" rx="10" ry="5" fill="#9FC1E0"/><ellipse cx="218" cy="206" rx="10" ry="5" fill="#9FC1E0"/><ellipse cx="202" cy="148" rx="44" ry="56" fill="#B9D5EE"/><ellipse cx="246" cy="164" rx="8" ry="12" fill="#B9D5EE" transform="rotate(-15 246 164)"/>
      <path d="M196 94q6-14 10-2q4-10 10 2" stroke="#7DA3CB" stroke-width="3" fill="none" stroke-linecap="round"/>
      <circle cx="188" cy="138" r="8" stroke="#6C8FB5" stroke-width="2.2" fill="none"/><circle cx="216" cy="138" r="8" stroke="#6C8FB5" stroke-width="2.2" fill="none"/><path d="M196 138h12" stroke="#6C8FB5" stroke-width="2.2"/>
      <circle cx="188" cy="138" r="3" fill="#4A3F3A"/><circle cx="216" cy="138" r="3" fill="#4A3F3A"/><ellipse cx="177" cy="153" rx="6" ry="4" fill="#F29AA8" opacity=".5"/><ellipse cx="227" cy="153" rx="6" ry="4" fill="#F29AA8" opacity=".5"/><path d="M195 154q7 7 14 0" stroke="#4A3F3A" stroke-width="2.4" fill="none" stroke-linecap="round"/>
      <ellipse cx="268" cy="172" rx="26" ry="32" fill="#F9D0AC"/><path d="M268 141v-9" stroke="#7FBF8E" stroke-width="3" stroke-linecap="round"/><ellipse cx="261" cy="130" rx="7" ry="4" fill="#9AD0A5" transform="rotate(-25 261 130)"/><ellipse cx="275" cy="130" rx="7" ry="4" fill="#9AD0A5" transform="rotate(25 275 130)"/>
      <circle cx="260" cy="168" r="2.8" fill="#4A3F3A"/><circle cx="276" cy="168" r="2.8" fill="#4A3F3A"/><ellipse cx="253" cy="178" rx="5" ry="3.4" fill="#F29AA8" opacity=".55"/><ellipse cx="283" cy="178" rx="5" ry="3.4" fill="#F29AA8" opacity=".55"/><path d="M263 178q5 5 10 0" stroke="#4A3F3A" stroke-width="2.2" fill="none" stroke-linecap="round"/>
      <ellipse cx="318" cy="177" rx="22" ry="27" fill="#BDE5D6"/><path d="M318 139l2.2 4.8 5.2.6-3.9 3.5 1.1 5.1-4.6-2.6-4.6 2.6 1.1-5.1-3.9-3.5 5.2-.6z" fill="#F6D56F"/>
      <circle cx="311" cy="174" r="2.6" fill="#4A3F3A"/><circle cx="325" cy="174" r="2.6" fill="#4A3F3A"/><ellipse cx="305" cy="183" rx="4.5" ry="3" fill="#F29AA8" opacity=".55"/><ellipse cx="331" cy="183" rx="4.5" ry="3" fill="#F29AA8" opacity=".55"/><path d="M314 184q4 4 8 0" stroke="#4A3F3A" stroke-width="2.2" fill="none" stroke-linecap="round"/>
    </svg>`;
  const HANG_SVG = '<svg class="hang" width="48" height="52" viewBox="0 0 48 52" aria-hidden="true"><path d="M24 0v22" stroke="#B9A58C" stroke-width="2"/><ellipse cx="24" cy="30" rx="12" ry="8" fill="#E6C9A8"/><path d="M14 34c-6 4-8 12-6 16M24 36c0 6 0 10 2 14M34 34c6 4 8 12 6 16" stroke="#8CC59B" stroke-width="3.5" fill="none" stroke-linecap="round"/></svg>';
  const POT_SVG = '<svg class="pot" width="40" height="32" viewBox="0 0 40 32" aria-hidden="true"><path d="M8 14h24l-3 16H11z" fill="#E7B7A0"/><path d="M20 14c-6-2-9-8-8-13 6 1 9 6 8 13zM20 14c6-2 9-8 8-13-6 1-9 6-8 13z" fill="#9AD0A5"/></svg>';

  const LUN = new Intl.DateTimeFormat('en-u-ca-dangi', { month: 'numeric', day: 'numeric' });
  function lunarParts(d) {
    const p = LUN.formatToParts(d), mo = p.find(x => x.type === 'month').value;
    return { m: parseInt(mo, 10), d: +p.find(x => x.type === 'day').value, leap: !/^\d+$/.test(mo) };
  }
  // 그 해(양력)에 음력 lm월 ld일이 되는 날 (30일이 없는 달은 29일)
  function lunarToSolar(year, lm, ld, leap) {
    for (const dd of ld === 30 ? [30, 29] : [ld]) {
      for (let t = new Date(year, 0, 1); t.getFullYear() === year; t = addDays(t, 1)) {
        const p = lunarParts(new Date(year, t.getMonth(), t.getDate(), 12));
        if (p.leap === !!leap && p.m === lm && p.d === dd) return new Date(t);
      }
    }
    return null;
  }
  function lunarDate(g, y) { return lunarToSolar(y, g.lm, g.ld, g.lp) || (g.lp && g.fb ? lunarToSolar(y, g.lm, g.ld, false) : null); }
  function lunarShared(g, date, home) {
    return { kind: 'anniv', lunar: '1', lm: String(g.lm), ld: String(g.ld), grp: g.grp, origin: ymd(date), home: home ? '1' : '0', lp: g.lp ? '1' : '0', fb: g.fb ? '1' : '0', by: g.by ? String(g.by) : '', kid: g.kid || '' };
  }
  function lunarAge(a) { const n = annivNext(a); return a.by && n ? n.getFullYear() - a.by : null; }
  function annivNext(a) {
    const today = startOfDay(new Date());
    if (a.lunar) return a.evs.map(x => x.date).sort((x, y) => x - y).find(d => d >= today) || null;
    let n = new Date(today.getFullYear(), a.origin.getMonth(), a.origin.getDate());
    if (n < today) n = new Date(today.getFullYear() + 1, a.origin.getMonth(), a.origin.getDate());
    return n;
  }
  function annivUntil(a) { const n = annivNext(a); return n ? dayDiff(startOfDay(new Date()), n) : 9999; }
  function nextAnniv() {
    let best = null;
    state.anniv.forEach(a => { const d = annivUntil(a); if (d <= 120 && (!best || d < best.d)) best = { title: a.title, d }; });
    return best;
  }
  function homeScreen() {
    const now = new Date(), today = startOfDay(now), tomorrow = addDays(today, 1);
    const todays = eventsOn(today, true), tms = eventsOn(tomorrow, true);
    const stars = state.anniv.filter(a => a.home).slice(0, 3), home = stars.find(a => !a.lunar), rest = stars.filter(a => a !== home), nx = stars.length === 1 ? nextAnniv() : null;
    const o = home && home.origin;
    const ly = state.lastYear.items;
    let h = `<header>
      <div class="t"><h1 class="brand">우리집 캘린더</h1></div>
      <button class="icon-btn" id="search" aria-label="일정 검색">${ICON.search}</button>
      <button class="icon-btn" id="reload" aria-label="새로고침">${ICON.refresh}</button>
    </header>`;
    h += bannerHtml();
    h += `<section class="dday" aria-label="함께한 날">
      ${home ? `<span class="sub">우리가 함께한 지</span><span class="big">${(dayDiff(o, today) + 1).toLocaleString('ko-KR')}일째</span>
      <button class="chip-btn" id="anniv">${esc(home.title)} · ${o.getFullYear()}.${o.getMonth() + 1}.${o.getDate()} ${ICON.pencil}</button>`
      : (rest.length ? `<span class="sub">다가오는 기념일</span>` : `<span class="sub">함께한 날을 세어 볼까요?</span><button class="chip-btn" id="anniv">+ 기념일 추가</button>`)}
      ${rest.length ? `<div class="tiles">${rest.map(a => { const d = annivUntil(a); return `<button class="tile" data-open-anniv><span class="tt">${esc(a.title)}</span><span class="td">${d === 0 ? 'D-Day' : 'D-' + d}</span><span class="ts">${a.lunar ? (a.by ? `만 ${lunarAge(a)}세 생일` : `음력 ${a.lp ? '윤' : ''}${a.lm}.${a.ld}`) : (dayDiff(a.origin, today) + 1).toLocaleString('ko-KR') + '일째'}</span></button>`; }).join('')}</div>` : ''}
      ${nx ? `<span class="sub" style="font-size:13px">다가오는 기념일 · ${esc(nx.title)} ${nx.d === 0 ? 'D-Day' : 'D-' + nx.d}</span>` : ''}
    </section>`;
    h += `<section class="scene" aria-label="우리 가족 방">
      <div class="win"><b></b><i></i></div>${HANG_SVG}
      <button class="micpill" id="mic">${ICON.mic}말로 등록</button>
      <div class="bubble" role="status">${todays.length ? `오늘 일정 ${todays.length}개!` : '오늘은 일정이 없어요'}</div>
      <div class="shelf"></div>${POT_SVG}<div class="floor"></div><div class="rug"></div>${FAMILY_SVG}
    </section>`;
    h += `<section class="hsec ${state.loading ? 'loading' : ''}"><h2><span>${dayLabel(today)}</span><button id="go-cal">전체 보기</button></h2>
      ${todays.length ? todays.map(e => card(e, today)).join('') : '<div class="empty">오늘 일정이 없어요</div>'}</section>`;
    if (tms.length) h += `<section class="hsec"><h2><span>내일 · ${tomorrow.getMonth() + 1}월 ${tomorrow.getDate()}일 (${DOW[tomorrow.getDay()]})</span></h2>${tms.map(e => card(e, tomorrow)).join('')}</section>`;
    if (ly.length) h += `<section class="hsec"><h2><span>작년 오늘</span><span style="font-size:12px;color:var(--muted)">누르면 복사할 수 있어요</span></h2>${ly.map(e => card(e)).join('')}</section>`;
    return h;
  }
  function bannerHtml() {
    const missing = KINDS.filter(k => !state.calendars.some(c => c.key === k.key));
    let h = '';
    if (missing.length) h += `<div class="banner warn">구글 캘린더에서 ${missing.map(k => `'${k.name}'`).join(', ')} 캘린더를 찾지 못했어요. 공유 초대를 수락했는지 확인해 주세요.</div>`;
    if (state.error) h += `<div class="banner err">${esc(state.error)}</div>`;
    if (state.owner || state.hidden.size) h += `<div class="banner">일부 일정만 보는 중이에요${state.owner ? ` · ${state.owner} 담당` : ''} <button class="text-btn" data-clearf type="button">모두 보기</button></div>`;
    return h;
  }
  function calScreen() {
    const h = headerTitle();
    let html = `<header>
      <div class="t"><div class="range">${esc(h.range)}</div><h1>${esc(h.title)}</h1></div>
      <button class="icon-btn" id="search" aria-label="일정 검색">${ICON.search}</button>
      <button class="icon-btn" id="mic" aria-label="말로 일정 등록">${ICON.mic}</button>
      <button class="icon-btn" id="reload" aria-label="새로고침">${ICON.refresh}</button>
      <button class="icon-btn" id="prev" aria-label="이전">${ICON.left}</button>
      <button class="icon-btn" id="next" aria-label="다음">${ICON.right}</button>
    </header>
    <div class="toolbar">
      <div class="seg" role="group" aria-label="보기">
        ${[['week', '주'], ['month', '월'], ['year', '년']].map(([v, l]) => `<button data-view="${v}" aria-pressed="${state.view === v}">${l}</button>`).join('')}
      </div>
      ${h.isNow ? '' : '<button class="text-btn" id="today">오늘</button>'}
      <div class="legend" role="group" aria-label="보고 싶은 캘린더 고르기">${state.calendars.map(c => `<button class="lg" data-hide="${c.key}" aria-pressed="${!state.hidden.has(c.key)}"><i class="dot" style="background:${c.color}"></i>${esc(c.label)}</button>`).join('')}</div>
    </div>`;
    const kids = state.calendars.filter(c => c.key !== 'us'), none = state.hidden.size === 0;
    const only = (k) => state.hidden.size === kids.length - 1 && kids.length > 1 && !state.hidden.has(k) && !state.hidden.has('us');
    html += `<div class="filters" role="group" aria-label="모아보기">
      <button class="pill" data-kidonly="" aria-pressed="${none}">전체</button>
      ${kids.length > 1 ? kids.map(c => `<button class="pill" data-kidonly="${c.key}" aria-pressed="${only(c.key)}">${esc(c.label)}만</button>`).join('') : ''}
      <span class="sep" aria-hidden="true"></span>
      ${['엄마', '아빠', '같이'].map(o => `<button class="pill" data-owner="${o}" aria-pressed="${state.owner === o}">${o} 담당</button>`).join('')}
    </div>`;
    html += bannerHtml();
    const sw = state.swipe; state.swipe = '';
    html += `<div class="${state.loading ? 'loading' : ''} ${sw ? 'slide-' + sw : ''}">` +
      (state.view === 'week' ? renderWeek() : state.view === 'month' ? renderMonth() : renderYear()) + '</div>';
    return html;
  }
  function tabbarHtml() {
    const t = (id, label, icon) => `<button class="tab" id="tab-${id}" aria-current="${state.tab === id}">${icon}<span>${label}</span></button>`;
    return `<nav class="tabbar" aria-label="메뉴">${t('home', '홈', ICON.home)}${t('cal', '달력', ICON.cal)}<button class="plus" id="add" aria-label="일정 등록">${ICON.plus}</button>${t('shop', '장보기', ICON.cart)}${t('more', '더보기', ICON.more)}</nav>`;
  }
  function render() {
    if (!state.token) return;
    app.innerHTML = (state.tab === 'home' ? homeScreen() : state.tab === 'shop' ? shopScreen() : calScreen()) + tabbarHtml();
    bindMain();
  }
  function setTab(t, fromPop) {
    state.tab = t;
    if (t !== 'home' && !tabPushed) { history.pushState({ tab: 1 }, ''); tabPushed = true; }
    else if (t === 'home' && tabPushed && !fromPop) { tabPushed = false; histBack(); }
    if (t === 'shop') { render(); loadShop().then(render).catch(e => { if (e.message !== 'reauth') toast(e.message); }); return; }
    if (t === 'home') state.anchor = new Date();
    loadRange();
  }

  function dayLabel(d) {
    const now = new Date();
    return `${sameDay(d, now) ? '오늘 · ' : ''}${d.getMonth() + 1}월 ${d.getDate()}일 (${DOW[d.getDay()]})`;
  }
  function dayBlock(d) {
    const now = new Date(), hol = state.holidays.get(ymd(d));
    const cls = sameDay(d, now) ? 'today' : (hol ? 'holiday' : d.getDay() === 0 ? 'sun' : '');
    const evs = eventsOn(d);
    return `<section class="day ${cls}"><h2>${dayLabel(d)}${hol ? `<span class="hol">${esc(hol)}</span>` : ''}</h2>
      ${evs.length ? evs.map(e => card(e, d)).join('') : '<div class="empty">일정 없음</div>'}</section>`;
  }
  function card(ev, day) {
    const time = whenLabel(ev, day);
    return `<button class="card" data-ev="${esc(ev.cal.key)}|${esc(ev.id)}">
      <span class="bar" style="background:${ev.cal.color}"></span>
      <span class="body"><span class="main">
        <span class="title" style="display:block">${esc(ev.title)}</span>
        <span class="meta" style="display:block">${time} · ${esc(ev.cal.label)}${ev.location ? ' · ' + esc(ev.location) : ''}${ev.chk ? ` · 준비물 ${ev.chk.d.filter(t => ev.chk.i.includes(t)).length}/${ev.chk.i.length}` : ''}${ev.ack ? ` · ✓${esc(ev.ack.by)} 확인` : ''}</span>
      </span>${ev.owner ? `<span class="chip">담당 ${esc(ev.owner)}</span>` : ''}</span>
    </button>`;
  }
  function renderWeek() {
    const s = mondayOf(state.anchor);
    return `<div class="days">${Array.from({ length: 7 }, (_, i) => dayBlock(addDays(s, i))).join('')}</div>`;
  }
  function renderMonth() {
    const a = state.anchor, [from] = viewRange(), now = new Date();
    const weeks = addDays(from, 35).getMonth() === a.getMonth() ? 6 : 5;
    let cells = '';
    for (let w = 0; w < weeks; w++) {
      const ws = addDays(from, w * 7), we = addDays(ws, 7);
      // 이번 주에 걸친 일정을 막대(칸 범위)로 만들고, 겹치지 않게 줄(lane)을 배정
      const segs = visibleEvents()
        .filter(e => startOfDay(e.start) < we && lastDay(e) >= ws)
        .sort((x, y) => (startOfDay(x.start) - startOfDay(y.start)) || (spanDays(y) - spanDays(x)) || (y.allDay - x.allDay) || (x.start - y.start))
        .map(e => {
          const sd = startOfDay(e.start), ld = lastDay(e);
          return { e, c0: sd < ws ? 0 : dayDiff(ws, sd), c1: ld >= we ? 6 : dayDiff(ws, ld), l: sd < ws, r: ld >= we };
        });
      const ends = [];
      segs.forEach(sg => {
        let L = ends.findIndex(x => x < sg.c0);
        if (L < 0) { L = ends.length; ends.push(0); }
        ends[L] = sg.c1; sg.lane = L;
      });
      const lanes = Math.min(3, ends.length);
      for (let c = 0; c < 7; c++) {
        const d = addDays(ws, c), evs = eventsOn(d), hol = state.holidays.get(ymd(d));
        const cls = [d.getMonth() !== a.getMonth() && 'out', d.getDay() === 0 && 'sun', hol && 'hol', sameDay(d, now) && 'today', sameDay(d, state.selDay) && 'sel'].filter(Boolean).join(' ');
        let inner = `<span class="n">${d.getDate()}</span>`;
        for (let L = 0; L < lanes; L++) {
          const sg = segs.find(x => x.lane === L && x.c0 === c);
          if (sg) {
            const k = sg.c1 - c + 1, cut = (sg.l ? 0 : 2) + (sg.r ? 0 : 2);
            inner += `<span class="ev bar${sg.l ? ' l' : ''}${sg.r ? ' r' : ''}" style="background:${sg.e.cal.color};width:calc(${k * 100}% - ${cut}px)">${esc(sg.e.title)}</span>`;
          } else inner += '<span class="ev gap"></span>';
        }
        const more = segs.filter(x => x.lane >= 3 && x.c0 <= c && x.c1 >= c).length;
        if (more) inner += `<span class="more">+${more}</span>`;
        cells += `<div class="cell ${cls}" role="button" tabindex="0" data-day="${ymd(d)}" aria-label="${d.getMonth() + 1}월 ${d.getDate()}일 일정 ${evs.length}개${hol ? ', ' + esc(hol) : ''}">${inner}</div>`;
      }
    }
    return `<div class="month">
      <div class="wk wk-head">${DOW.map(x => `<div>${x}</div>`).join('')}</div>
      <div class="wk">${cells}</div>
      <div class="month-list days">${dayBlock(state.selDay)}</div>
    </div>`;
  }
  function renderYear() {
    const y = state.anchor.getFullYear(), now = new Date();
    const byDay = new Map(), startCount = new Map();
    const yFrom = new Date(y, 0, 1), yTo = new Date(y, 11, 31);
    visibleEvents().forEach(e => {
      const sd = startOfDay(e.start), ld = lastDay(e);
      for (let d = sd < yFrom ? yFrom : sd; d <= ld && d <= yTo; d = addDays(d, 1)) { const k = ymd(d); if (!byDay.has(k)) byDay.set(k, e.cal.color); }
      const k = ymd(sd); startCount.set(k, (startCount.get(k) || 0) + 1);
    });
    let html = '<div class="year">';
    for (let mo = 0; mo < 12; mo++) {
      const first = new Date(y, mo, 1), days = new Date(y, mo + 1, 0).getDate();
      let g = '<span></span>'.repeat(first.getDay());
      let count = 0;
      for (let d = 1; d <= days; d++) {
        const dt = new Date(y, mo, d), k = ymd(dt), color = byDay.get(k);
        count += startCount.get(k) || 0;
        const cls = [color && 'has', (dt.getDay() === 0 || state.holidays.has(k)) && !color && 's', sameDay(dt, now) && 'td'].filter(Boolean).join(' ');
        g += `<span class="${cls}"${color ? ` style="background:${color}"` : ''}>${d}</span>`;
      }
      html += `<button class="mini ${y === now.getFullYear() && mo === now.getMonth() ? 'cur' : ''}" data-month="${mo}" aria-label="${mo + 1}월, 일정 ${count}개">
        <h3>${mo + 1}월</h3><div class="g">${g}</div><div class="cnt">${count ? `일정 ${count}개` : '&nbsp;'}</div></button>`;
    }
    return html + '</div>';
  }

  function go(delta) {
    const a = state.anchor;
    if (state.view === 'week') state.anchor = addDays(a, 7 * delta);
    else if (state.view === 'month') { state.anchor = new Date(a.getFullYear(), a.getMonth() + delta, 1); state.selDay = state.anchor; }
    else state.anchor = new Date(a.getFullYear() + delta, 0, 1);
    loadRange();
  }
  function bindMain() {
    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
    on('prev', () => go(-1));
    on('next', () => go(1));
    on('today', () => { state.anchor = new Date(); state.selDay = startOfDay(new Date()); loadRange(); });
    on('reload', () => { state.lastYear = { key: '', items: [] }; loadAnniv().catch(() => {}).then(() => loadRange()); });
    on('search', openSearch);
    on('anniv', openAnniv);
    app.querySelectorAll('[data-open-anniv]').forEach(b => b.onclick = openAnniv);
    on('go-cal', () => { state.view = 'week'; store.set('view', 'week'); state.anchor = new Date(); setTab('cal'); });
    on('tab-home', () => setTab('home'));
    on('tab-cal', () => setTab('cal'));
    on('tab-shop', () => setTab('shop'));
    bindShop();
    on('tab-more', openSettings);
    on('add', () => openEditor(null, { day: state.tab === 'cal' && state.view === 'month' ? state.selDay : null }));
    on('mic', () => openEditor(null, { day: state.tab === 'cal' && state.view === 'month' ? state.selDay : null, listen: true }));
    app.querySelectorAll('[data-kidonly]').forEach(b => b.onclick = () => {
      const k = b.dataset.kidonly;
      state.hidden = new Set(k ? state.calendars.filter(c => c.key !== 'us' && c.key !== k).map(c => c.key) : []);
      store.set('hidden', JSON.stringify([...state.hidden])); render();
    });
    app.querySelectorAll('[data-owner]').forEach(b => b.onclick = () => {
      state.owner = state.owner === b.dataset.owner ? '' : b.dataset.owner; store.set('ownerF', state.owner); render();
    });
    app.querySelectorAll('[data-clearf]').forEach(b => b.onclick = () => {
      state.owner = ''; state.hidden = new Set(); store.set('ownerF', ''); store.set('hidden', '[]'); render();
    });
    app.querySelectorAll('[data-hide]').forEach(b => b.onclick = () => {
      const k = b.dataset.hide;
      if (state.hidden.has(k)) state.hidden.delete(k); else state.hidden.add(k);
      store.set('hidden', JSON.stringify([...state.hidden]));
      render();
    });
    app.querySelectorAll('[data-view]').forEach(b => b.onclick = () => {
      state.view = b.dataset.view; store.set('view', state.view);
      if (state.view === 'month') state.selDay = startOfDay(state.anchor);
      loadRange();
    });
    app.querySelectorAll('[data-day]').forEach(b => {
      b.onclick = () => { state.selDay = fromYmd(b.dataset.day); render(); };
      b.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); b.click(); } };
    });
    app.querySelectorAll('[data-month]').forEach(b => b.onclick = () => {
      state.view = 'month'; store.set('view', 'month');
      state.anchor = new Date(state.anchor.getFullYear(), +b.dataset.month, 1);
      const now = new Date();
      state.selDay = (now.getFullYear() === state.anchor.getFullYear() && now.getMonth() === state.anchor.getMonth()) ? startOfDay(now) : state.anchor;
      loadRange();
    });
    app.querySelectorAll('[data-ev]').forEach(b => b.onclick = () => {
      const [key, id] = b.dataset.ev.split('|');
      const ev = state.events.concat(state.lastYear.items).find(e => e.id === id && e.cal.key === key);
      if (ev) openEditor(ev);
    });
  }

  // ================= 장보기 목록 ('우리' 캘린더의 먼 미래(2099년)에 저장용 일정 하나로 보관) =================
  function parseShop(v) { try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a.map(x => ({ t: String(x.t), d: !!x.d })) : []; } catch { return []; } }
  async function loadShop() {
    const cal = usCal();
    if (!cal) { state.shop = { id: null, items: [] }; return; }
    const r = await api(`/calendars/${encodeURIComponent(cal.id)}/events`, { params: { sharedExtendedProperty: 'kind=shop', singleEvents: 'false', maxResults: 5 } });
    const e = (r.items || []).find(x => x.status !== 'cancelled');
    state.shop = e ? { id: e.id, items: parseShop(e.extendedProperties && e.extendedProperties.shared && e.extendedProperties.shared.list) } : { id: null, items: [] };
  }
  async function shopMutate(fn) {
    const cal = usCal(); if (!cal) { toast("'우리' 캘린더를 찾지 못했어요"); return false; }
    await loadShop();
    const items = fn(state.shop.items.map(x => ({ ...x })));
    const list = JSON.stringify(items);
    if (list.length > 1000) { toast('목록이 너무 길어요. 산 것을 먼저 지워 주세요'); return false; }
    const shared = { kind: 'shop', list };
    if (state.shop.id) await api(`/calendars/${encodeURIComponent(cal.id)}/events/${encodeURIComponent(state.shop.id)}`, { method: 'PATCH', body: { extendedProperties: { shared } } });
    else {
      const r = await api(`/calendars/${encodeURIComponent(cal.id)}/events`, { method: 'POST', body: { summary: '🛒 장보기 목록 (지우지 마세요)', description: '우리집 캘린더 앱의 장보기 목록을 저장하는 일정이에요.', start: { date: '2099-12-31' }, end: { date: '2100-01-01' }, extendedProperties: { shared }, reminders: { useDefault: false, overrides: [] } } });
      state.shop.id = r.id;
    }
    state.shop.items = items; return true;
  }
  function shopScreen() {
    const it = state.shop ? state.shop.items : [];
    return `<header><div class="t"><h1 class="brand">장보기</h1></div></header>
    <section class="hsec"><form id="shop-form" class="shopform"><input id="shop-in" type="text" placeholder="사야 할 것 (쉼표로 여러 개)" aria-label="장보기 항목" autocomplete="off"><button class="primary" type="submit">추가</button></form></section>
    <section class="hsec ${state.shop ? '' : 'loading'}">${it.length ? it.map(x => `<div class="shoprow"><label class="check"><input type="checkbox" data-shop="${esc(x.t)}" ${x.d ? 'checked' : ''}><span class="${x.d ? 'done' : ''}">${esc(x.t)}</span></label><button type="button" class="x" data-shopdel="${esc(x.t)}" aria-label="${esc(x.t)} 지우기">×</button></div>`).join('') : `<div class="empty">${state.shop ? '살 것이 없어요' : '불러오는 중…'}</div>`}
      ${it.some(x => x.d) ? '<div style="margin-top:8px"><button class="text-btn" id="shop-clear">산 것 지우기</button></div>' : ''}
      <div class="note" style="margin-top:12px">두 분 폰에 같이 보여요. 1분마다, 그리고 열 때마다 새로 읽어요.</div></section>`;
  }
  function bindShop() {
    const act = async (fn) => { try { if (await shopMutate(fn)) render(); } catch (e) { if (e.message !== 'reauth') toast(e.message); } };
    const f = document.getElementById('shop-form');
    if (f) f.onsubmit = (e) => {
      e.preventDefault();
      const v = document.getElementById('shop-in').value.split(/[,\n]/).map(x => x.trim()).filter(Boolean);
      if (v.length) act(items => items.concat(v.filter(t => !items.some(x => x.t === t)).map(t => ({ t, d: false }))));
    };
    app.querySelectorAll('[data-shop]').forEach(b => b.onchange = () => act(items => items.map(x => x.t === b.dataset.shop ? { ...x, d: b.checked } : x)));
    app.querySelectorAll('[data-shopdel]').forEach(b => b.onclick = () => act(items => items.filter(x => x.t !== b.dataset.shopdel)));
    const c = document.getElementById('shop-clear'); if (c) c.onclick = () => act(items => items.filter(x => !x.d));
  }

  // ================= 기념일 (우리 캘린더에 매년 반복 종일 일정으로 저장) =================
  function usCal() { return state.calendars.find(c => c.key === 'us'); }
  async function loadAnniv() {
    const cal = usCal();
    if (!cal) { state.anniv = []; return; }
    let pageToken, items = [];
    do {
      const params = { sharedExtendedProperty: 'kind=anniv', singleEvents: 'false', maxResults: 250 };
      if (pageToken) params.pageToken = pageToken;
      const r = await api(`/calendars/${encodeURIComponent(cal.id)}/events`, { params });
      items = items.concat(r.items || []); pageToken = r.nextPageToken;
    } while (pageToken);
    const list = [], groups = new Map();
    items.filter(e => e.status !== 'cancelled').forEach(e => {
      const sh = (e.extendedProperties && e.extendedProperties.shared) || {};
      if (sh.lunar === '1' && sh.grp) {
        if (!e.start?.date) return;
        const dt = fromYmd(e.start.date);
        let g = groups.get(sh.grp);
        if (!g) { g = { id: e.id, evs: [], title: e.summary || '기념일', lunar: true, lm: +sh.lm, ld: +sh.ld, lp: sh.lp === '1', fb: sh.fb === '1', by: sh.by ? +sh.by : null, kid: sh.kid || null, grp: sh.grp, home: sh.home === '1', origin: dt }; groups.set(sh.grp, g); list.push(g); }
        g.evs.push({ id: e.id, date: dt }); if (dt < g.origin) g.origin = dt;
        return;
      }
      const m = plainText(e.description).match(new RegExp(ANNIV_RE.source));
      const o = sh.origin || (m && m[1]) || e.start?.date;
      if (!o) return;
      list.push({ id: e.id, evs: [{ id: e.id, date: fromYmd(o) }], title: e.summary || '기념일', origin: fromYmd(o), kid: sh.kid || null, home: sh.home === '1' });
    });
    state.anniv = list.sort((a, b) => a.origin - b.origin);
    // 음력 기념일은 해마다 따로 만들어 두므로, 앞으로 2년 안에 끊기면 9년 뒤까지 채워 둔다
    const thisY = new Date().getFullYear();
    for (const g of state.anniv.filter(x => x.lunar)) {
      const have = new Set(g.evs.map(x => x.date.getFullYear()));
      if (Math.max(...have) >= thisY + 2) continue;
      for (let y = thisY; y <= thisY + 9; y++) {
        if (have.has(y)) continue;
        const dt = lunarDate(g, y); if (!dt) continue;
        try { const r = await api(`/calendars/${encodeURIComponent(cal.id)}/events`, { method: 'POST', body: lunarBody(g, dt, g.home) }); g.evs.push({ id: r.id, date: dt }); } catch (e) { break; }
      }
    }
  }
  function annivReminders() {
    const overrides = [];
    if (settings.eveOn) { const [eh, em] = settings.eveTime.split(':').map(Number); overrides.push({ method: 'popup', minutes: 1440 - (eh * 60 + em) }); }
    return { useDefault: false, overrides };
  }
  function lunarBody(g, date, home) {
    return {
      summary: g.title, description: `[기념일 음력 ${g.lp ? '윤' : ''}${g.lm}/${g.ld}]`,
      start: { date: ymd(date) }, end: { date: ymd(addDays(date, 1)) },
      extendedProperties: { shared: lunarShared(g, date, home) },
      reminders: annivReminders(),
    };
  }
  async function loadLastYear() {
    const today = startOfDay(new Date()), key = ymd(today);
    if (state.lastYear.key === key) return;
    const d = new Date(today.getFullYear() - 1, today.getMonth(), today.getDate());
    try {
      const lists = await Promise.all(state.calendars.map(cal =>
        listAll(cal.id, d, addDays(d, 1)).then(items => items.filter(e => e.status !== 'cancelled' && !e.recurringEventId).map(e => toEvent(e, cal)))
      ));
      state.lastYear = { key, items: lists.flat().sort((a, b) => (b.allDay - a.allDay) || (a.start - b.start)) };
    } catch (e) { return; }
    if (state.tab === 'home' && !sheetRoot.innerHTML) render();
  }
  function annivBody(name, date, home, kid) {
    return {
      summary: name, description: `[기념일 ${date}]`,
      start: { date }, end: { date: ymd(addDays(fromYmd(date), 1)) },
      extendedProperties: { shared: { kind: 'anniv', origin: date, home: home ? '1' : '0', kid: kid || '' } },
    };
  }
  function openAnniv() {
    const cal = usCal();
    if (!cal) { toast("'우리' 캘린더를 찾지 못했어요"); return; }
    const today = startOfDay(new Date());
    let editing = null, busy = false;
    let lunarForm = false, pendName = null, kidForm = '';
    const kidCals = state.calendars.filter(c => c.key !== 'us');
    const until = annivUntil;
    const chipFor = (a) => (a.home && !a.lunar) ? `${(dayDiff(a.origin, today) + 1).toLocaleString('ko-KR')}일째` : (until(a) === 0 ? 'D-Day' : `D-${until(a)}`);
    const smallFor = (a) => (a.kid ? (state.calendars.find(c => c.key === a.kid) || { label: '' }).label + ' · ' : '') + (a.lunar ? `음력 ${a.lp ? '윤' : ''}${a.lm}월 ${a.ld}일${a.by ? ' · ' + a.by + '년생' : ''}` : `${a.origin.getFullYear()}.${a.origin.getMonth() + 1}.${a.origin.getDate()}`);
    const delAll = (a) => Promise.all(a.evs.map(x => api(`/calendars/${encodeURIComponent(cal.id)}/events/${encodeURIComponent(x.id)}`, { method: 'DELETE' })));
    const opts = (from, to, sel) => Array.from({ length: to - from + 1 }, (_, i) => from + i).map(n => `<option value="${n}" ${n === sel ? 'selected' : ''}>${n}</option>`).join('');
    const $ = id => document.getElementById(id);
    const done = async (msg) => { try { await loadAnniv(); } catch {} if (msg) toast(msg); draw(); loadRange(); };

    function draw() {
      sheetRoot.innerHTML = `<div class="scrim" id="scrim"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="an-title">
        <div class="grip"></div><h2 id="an-title">기념일</h2>
        <div class="note">별표를 누르면 홈 화면에 보여요(최대 3개). 가장 오래된 별표 기념일은 '함께한 지 N일째'로 크게 나와요(음력 기념일은 D-day 카드로 나와요). 기념일은 '우리' 캘린더에 매년 반복으로 저장돼서 두 분 폰에 같이 보여요.</div>
        <div id="an-list">${state.anniv.length ? state.anniv.map(a => `<div class="arow">
          <button class="star" data-star="${esc(a.id)}" aria-pressed="${a.home}" aria-label="${esc(a.title)} 홈에 표시">${ICON.star}</button>
          <button class="aname" data-edit="${esc(a.id)}"><span>${esc(a.title)}</span><small>${smallFor(a)}</small></button>
          <span class="chip">${chipFor(a)}</span></div>`).join('') : '<div class="empty">아직 기념일이 없어요</div>'}</div>
        <div class="field"><label for="an-name">${editing ? '기념일 수정' : '기념일 추가'}</label><input id="an-name" type="text" placeholder="예: 결혼기념일, 첫째 생일" value="${esc(pendName != null ? pendName : (editing ? editing.title : ''))}"></div>
        ${kidCals.length ? `<div class="field"><span class="lbl">아이 생일이면 누구? (예방접종·검진 일정에 자동으로 써요)</span><div class="pills" id="an-kid">${[{ key: '', label: '해당 없음' }].concat(kidCals).map(c => `<button class="pill" type="button" data-kid="${c.key}" aria-pressed="${kidForm === c.key}">${esc(c.label)}</button>`).join('')}</div></div>` : ''}
        <label class="check"><input type="checkbox" id="an-lunar" ${lunarForm ? 'checked' : ''}>음력으로 해마다 (생일·제사)</label>
        ${lunarForm ? `<div class="row"><div class="field"><label for="an-lm">음력 월</label><select id="an-lm">${opts(1, 12, editing && editing.lunar ? editing.lm : 1)}</select></div><div class="field"><label for="an-ld">음력 일</label><select id="an-ld">${opts(1, 30, editing && editing.lunar ? editing.ld : 1)}</select></div></div><label class="check"><input type="checkbox" id="an-leap" ${editing && editing.lunar && editing.lp ? 'checked' : ''}>윤달 (윤달이 있는 해에만 표시)</label>
          <label class="check"><input type="checkbox" id="an-fb" ${editing && editing.lunar && editing.fb ? 'checked' : ''}>윤달이 없는 해에는 평달로 표시</label>
          <div class="field"><label for="an-by">태어난 해 (생일이면 입력, 선택)</label><input id="an-by" type="number" inputmode="numeric" min="1900" max="2100" placeholder="예: 2019" value="${editing && editing.lunar && editing.by ? editing.by : ''}"></div>
          <div class="hint">해마다 그 음력 날짜에 맞는 양력 날에 표시돼요. 태어난 해를 넣으면 홈에 '만 N세 생일'로 보여요.</div>`
        : `<div class="field"><label for="an-date">날짜 (처음 시작한 날)</label><input id="an-date" type="date" value="${editing && !editing.lunar ? ymd(editing.origin) : ''}"></div>`}
        <div class="actions">${editing ? '<button class="danger" id="an-del">삭제</button>' : ''}<button class="ghost" id="an-close">${editing ? '취소' : '닫기'}</button><button class="primary" id="an-save">${editing ? '저장' : '추가'}</button></div>
      </div></div>`;
      $('scrim').onclick = (e) => { if (e.target.id === 'scrim') closeSheet(); };
      if ($('an-kid')) $('an-kid').onclick = (e) => { const b = e.target.closest('[data-kid]'); if (!b) return; kidForm = b.dataset.kid; $('an-kid').querySelectorAll('[data-kid]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); };
      $('an-lunar').onchange = () => { pendName = $('an-name').value; lunarForm = $('an-lunar').checked; draw(); };
      $('an-close').onclick = () => { if (editing) { editing = null; lunarForm = false; kidForm = ''; pendName = null; draw(); } else closeSheet(); };
      sheetRoot.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => { editing = state.anniv.find(a => a.id === b.dataset.edit) || null; lunarForm = !!(editing && editing.lunar); kidForm = (editing && editing.kid) || ''; pendName = null; draw(); });
      sheetRoot.querySelectorAll('[data-star]').forEach(b => b.onclick = async () => {
        if (busy) return; busy = true;
        const cur = state.anniv.find(a => a.id === b.dataset.star); if (!cur) { busy = false; return; }
        const on = !cur.home;
        if (on && state.anniv.filter(a => a.home).length >= 3) { toast('홈에는 기념일을 3개까지 표시할 수 있어요'); busy = false; return; }
        const setHome = (a, v) => Promise.all(a.evs.map(x => api(`/calendars/${encodeURIComponent(cal.id)}/events/${encodeURIComponent(x.id)}`, { method: 'PATCH', body: { extendedProperties: { shared: a.lunar
          ? lunarShared(a, x.date, v)
          : { kind: 'anniv', origin: ymd(a.origin), home: v ? '1' : '0', kid: a.kid || '' } } } })));
        try { await setHome(cur, on); await done(on ? '홈 화면에 표시해요' : null); }
        catch (e) { if (e.message !== 'reauth') toast(e.message); }
        busy = false;
      });
      $('an-save').onclick = async () => {
        if (busy) return;
        const name = $('an-name').value.trim();
        if (!name) { toast('기념일 이름을 입력해 주세요'); $('an-name').focus(); return; }
        busy = true; $('an-save').disabled = true;
        try {
          if (lunarForm) {
            const lm = +$('an-lm').value, ld = +$('an-ld').value;
            const home = editing ? editing.home : !state.anniv.some(a => a.home);
            const grp = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
            const by = +$('an-by').value || null;
            const g = { title: name, lm, ld, grp, lp: $('an-leap').checked, fb: $('an-fb').checked, by, kid: kidForm };
            $('an-save').textContent = '저장 중…';
            if (editing) await delAll(editing);
            let made = 0;
            for (let y = today.getFullYear(); y <= today.getFullYear() + 9; y++) {
              const dt = lunarDate(g, y); if (!dt || dt < today) continue;
              await api(`/calendars/${encodeURIComponent(cal.id)}/events`, { method: 'POST', body: lunarBody(g, dt, home) }); made++;
            }
            if (!made) throw new Error('이 음력 날짜를 양력으로 바꾸지 못했어요');
          } else {
            const date = $('an-date').value;
            if (!date) { toast('날짜를 골라 주세요'); busy = false; $('an-save').disabled = false; return; }
            if (editing && editing.lunar) {
              await delAll(editing);
              const body = annivBody(name, date, editing.home, kidForm); body.recurrence = ['RRULE:FREQ=YEARLY']; body.reminders = annivReminders();
              await api(`/calendars/${encodeURIComponent(cal.id)}/events`, { method: 'POST', body });
            } else if (editing) {
              await api(`/calendars/${encodeURIComponent(cal.id)}/events/${encodeURIComponent(editing.id)}`, { method: 'PATCH', body: annivBody(name, date, editing.home, kidForm) });
            } else {
              const body = annivBody(name, date, !state.anniv.some(a => a.home), kidForm);
              body.recurrence = ['RRULE:FREQ=YEARLY']; body.reminders = annivReminders();
              await api(`/calendars/${encodeURIComponent(cal.id)}/events`, { method: 'POST', body });
            }
          }
          editing = null; lunarForm = false; kidForm = ''; pendName = null; await done('저장했어요');
        } catch (e) { if (e.message !== 'reauth') toast(e.message); $('an-save') && ($('an-save').disabled = false); }
        busy = false;
      };
      if (editing) $('an-del').onclick = async () => {
        if (!window.confirm(`'${editing.title}' 기념일을 삭제할까요?\n구글 캘린더에서도 지워지고, 배우자 화면에서도 사라져요.`)) return;
        try { await delAll(editing); editing = null; lunarForm = false; await done('삭제했어요'); }
        catch (e) { if (e.message !== 'reauth') toast(e.message); }
      };
    }
    draw();
  }

  // ================= 날짜 고르기 (연도·월을 눌러 바로 넘기는 달력) =================
  function dateLabel(v) { const d = fromYmd(v); return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${DOW[d.getDay()]})`; }
  function enhanceDates(root) {
    const nat = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    root.querySelectorAll('input[type=date]').forEach(el => {
      let v = el.value || '';
      const show = () => nat.set.call(el, v ? dateLabel(v) : '');
      el.type = 'text'; el.readOnly = true; el.setAttribute('inputmode', 'none'); el.placeholder = '날짜 고르기'; el.classList.add('datebtn');
      Object.defineProperty(el, 'value', { get() { return v; }, set(x) { v = x || ''; show(); }, configurable: true });
      show();
      el.addEventListener('click', () => openDatePicker(el));
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDatePicker(el); } });
    });
  }
  // ---- 휴대폰 뒤로가기: 창(시트)이나 날짜 달력이 열려 있으면 앱이 닫히지 않고 그 창만 닫힘, 다른 탭이면 홈으로
  let sheetPushed = false, tabPushed = false, dpPushed = false, dpCloser = null, ignorePop = 0;
  function histBack() { ignorePop++; history.back(); }
  function syncSheetHistory() {
    const open = !!sheetRoot.innerHTML.trim();
    if (open && !sheetPushed) { history.pushState({ sheet: 1 }, ''); sheetPushed = true; }
    else if (!open && sheetPushed) { sheetPushed = false; histBack(); }
  }
  new MutationObserver(() => { enhanceDates(sheetRoot); syncSheetHistory(); }).observe(sheetRoot, { childList: true, subtree: true });
  window.addEventListener('popstate', () => {
    if (ignorePop) { ignorePop--; return; }
    if (dpCloser) { dpPushed = false; dpCloser(true); return; }
    if (sheetPushed) { sheetPushed = false; closeSheet(); return; }
    if (tabPushed) { tabPushed = false; setTab('home', true); }
  });
  // ---- 달력 탭에서 좌우로 밀면 이전/다음 (왼쪽으로 밀면 다음, 오른쪽으로 밀면 이전)
  let tch = null;
  app.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || state.tab !== 'cal') { tch = null; return; }
    const t = e.touches[0]; tch = { x: t.clientX, y: t.clientY, t: Date.now(), tg: e.target };
  }, { passive: true });
  app.addEventListener('touchend', (e) => {
    const st = tch; tch = null;
    if (!st || sheetRoot.innerHTML.trim() || document.querySelector('.dp-scrim')) return;
    if (st.tg.closest && st.tg.closest('input, textarea, select')) return;
    const t = e.changedTouches[0], dx = t.clientX - st.x, dy = t.clientY - st.y;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5 || Date.now() - st.t > 800) return;
    state.swipe = dx < 0 ? 'l' : 'r';
    const b = document.getElementById(dx < 0 ? 'next' : 'prev'); if (b) b.click();
  }, { passive: true });
  function openDatePicker(el) {
    if (document.querySelector('.dp-scrim')) return;
    const cur = el.value ? fromYmd(el.value) : null, min = el.min ? fromYmd(el.min) : null, today = startOfDay(new Date());
    const base = cur || (min && min > today ? min : today);
    let y = base.getFullYear(), m = base.getMonth(), view = 'day';
    const root = document.createElement('div'); root.className = 'dp-scrim'; document.body.appendChild(root);
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    const close = (viaPop) => {
      root.remove(); document.removeEventListener('keydown', esc, true); dpCloser = null;
      if (dpPushed && !viaPop) { dpPushed = false; histBack(); }
      try { el.focus(); } catch {}
    };
    document.addEventListener('keydown', esc, true);
    history.pushState({ dp: 1 }, ''); dpPushed = true; dpCloser = close;
    const pick = (d) => { el.value = ymd(d); el.dispatchEvent(new Event('change', { bubbles: true })); close(); };
    const draw = () => {
      let ys = y - (((y % 12) + 12) % 12), body = '', title;
      if (view === 'day') {
        const first = new Date(y, m, 1), start = addDays(first, -first.getDay());
        body = `<div class="dp-dow">${DOW.map((d, i) => `<span class="${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${d}</span>`).join('')}</div><div class="dp-days">` +
          Array.from({ length: 42 }, (_, i) => {
            const d = addDays(start, i), off = d.getMonth() !== m, dis = min && d < min;
            return `<button type="button" class="dp-d ${off ? 'off' : ''} ${sameDay(d, today) ? 'today' : ''} ${cur && sameDay(d, cur) ? 'sel' : ''}" data-d="${ymd(d)}" ${dis ? 'disabled' : ''}>${d.getDate()}</button>`;
          }).join('') + '</div>';
        title = `<button type="button" data-view="year">${y}년 ▾</button><button type="button" data-view="month">${m + 1}월 ▾</button>`;
      } else if (view === 'year') {
        body = '<div class="dp-grid">' + Array.from({ length: 12 }, (_, i) => ys + i).map(n => `<button type="button" class="dp-c ${n === base.getFullYear() ? 'sel' : ''}" data-y="${n}">${n}</button>`).join('') + '</div>';
        title = `<span>${ys} – ${ys + 11}년</span>`;
      } else {
        body = '<div class="dp-grid">' + Array.from({ length: 12 }, (_, i) => i).map(n => `<button type="button" class="dp-c ${n === base.getMonth() && y === base.getFullYear() ? 'sel' : ''}" data-m="${n}">${n + 1}월</button>`).join('') + '</div>';
        title = `<button type="button" data-view="year">${y}년 ▾</button>`;
      }
      root.innerHTML = `<div class="dp" role="dialog" aria-modal="true" aria-label="날짜 고르기">
        <div class="dp-head">${view === 'day' ? '<button type="button" data-nav="-12" aria-label="1년 전">«</button>' : ''}<button type="button" data-nav="-1" aria-label="이전">‹</button><div class="dp-title">${title}</div><button type="button" data-nav="1" aria-label="다음">›</button>${view === 'day' ? '<button type="button" data-nav="12" aria-label="1년 후">»</button>' : ''}</div>
        ${body}
        <div class="dp-foot"><button type="button" data-today>오늘</button>${el.hasAttribute('data-clear') ? '<button type="button" data-clr>지우기</button>' : ''}<button type="button" data-close>닫기</button></div></div>`;
    };
    root.onclick = (e) => {
      if (e.target === root) { close(); return; }
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.nav) {
        const n = +b.dataset.nav;
        if (view === 'day') { const d = new Date(y, m + n, 1); y = d.getFullYear(); m = d.getMonth(); }
        else if (view === 'month') y += n; else y += n * 12;
        draw();
      } else if (b.dataset.view) { view = b.dataset.view; draw(); }
      else if (b.dataset.y) { y = +b.dataset.y; view = 'month'; draw(); }
      else if (b.dataset.m) { m = +b.dataset.m; view = 'day'; draw(); }
      else if (b.dataset.d) pick(fromYmd(b.dataset.d));
      else if ('today' in b.dataset) pick(min && today < min ? min : today);
      else if ('clr' in b.dataset) { el.value = ''; el.dispatchEvent(new Event('change', { bubbles: true })); close(); }
      else if ('close' in b.dataset) close();
    };
    draw();
  }

  // ================= 등록 / 수정 시트 =================
  let recog = null;
  function closeSheet() { if (recog) { try { recog.abort(); } catch {} recog = null; } sheetRoot.innerHTML = ''; }

  function openEditor(ev, opts = {}) {
    const isNew = !ev;
    const src = ev || opts.prefill || null;
    const baseDay = opts.day || startOfDay(new Date());
    const f = src ? {
      title: src.title, date: ymd(src.start), endDate: src.allDay ? ymd(lastDay(src)) : ymd(src.end), allDay: src.allDay,
      start: src.allDay ? '10:00' : hm(src.start), end: src.allDay ? '11:00' : hm(src.end),
      cal: src.cal.key, owner: src.owner, memo: src.memo, location: src.location, chk: src.chk ? src.chk.i.join('\n') : '',
    } : { title: '', date: ymd(baseDay), endDate: ymd(baseDay), allDay: true, start: '10:00', end: '11:00', cal: state.calendars[0]?.key || 'us', owner: null, memo: '', location: '', chk: '' };
    let titleTouched = false;

    sheetRoot.innerHTML = `<div class="scrim" id="scrim">
      <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
        <div class="grip"></div>
        <h2 id="sheet-title">${!isNew ? '일정 수정' : opts.prefill ? '일정 복사' : '일정 등록'}</h2>
        ${isNew ? `<div class="quick">
          <input id="q" type="text" placeholder="예: 다음 주 화요일 4시 둘째 소아과 엄마가" aria-label="한 줄로 입력하거나 말하기" autocomplete="off">
          <button class="mic" id="micbtn" aria-label="말하기">${ICON.mic}</button>
        </div>
        <div class="hint" id="hint">${opts.prefill ? '날짜를 바꿔서 등록하세요. 한 줄로 다시 써도 돼요.' : '한 줄로 쓰거나 마이크를 누르고 말하면 아래 칸이 자동으로 채워져요.'}</div>
        ${tpls().length ? `<div class="pills" id="tpl" aria-label="자주 쓰는 일정">${tpls().map((t, i) => `<button class="pill" data-tpl="${i}">★ ${esc(t.t)}</button>`).join('')}</div>` : ''}` : ''}
        <div class="field"><label for="f-title">제목</label><input id="f-title" type="text" value="${esc(f.title)}"></div>
        <div class="row">
          <div class="field"><label for="f-date">시작 날짜</label><input id="f-date" type="date" value="${f.date}"></div>
          <div class="field"><label for="f-enddate">끝 날짜</label><input id="f-enddate" type="date" value="${f.endDate}" min="${f.date}"></div>
        </div>
        <div class="row" style="align-items:center">
          <label class="check" style="flex:0 0 auto"><input id="f-allday" type="checkbox" ${f.allDay ? 'checked' : ''}>하루 종일</label>
          <div class="hint" id="span-note" style="margin:0" role="status"></div>
        </div>
        <div class="row" id="time-row" ${f.allDay ? 'hidden' : ''}>
          <div class="field"><label for="f-start">시작</label><input id="f-start" type="time" value="${f.start}"></div>
          <div class="field"><label for="f-end">끝</label><input id="f-end" type="time" value="${f.end}"></div>
        </div>
        <div class="field"><span class="lbl">캘린더</span><div class="pills" id="f-cal">
          ${state.calendars.map(c => `<button class="pill" data-cal="${c.key}" aria-pressed="${f.cal === c.key}"><i class="dot" style="background:${c.color}"></i>${esc(c.label)}</button>`).join('')}
        </div></div>
        <div class="field"><span class="lbl">담당 (누가 챙기나요?)</span><div class="pills" id="f-owner">
          <button class="pill" data-owner="" aria-pressed="${!f.owner}">없음</button>
          ${OWNERS.map(o => `<button class="pill" data-owner="${o}" aria-pressed="${f.owner === o}">${o}</button>`).join('')}
        </div></div>
        <div class="field"><label for="f-loc">장소</label><input id="f-loc" type="text" value="${esc(f.location)}"></div>
        <div class="field"><label for="f-memo">메모</label><textarea id="f-memo">${esc(f.memo)}</textarea></div>
        <div class="field"><label for="f-chk">준비물 (한 줄에 하나씩)</label><textarea id="f-chk" placeholder="예: 물통&#10;여벌 옷">${esc(f.chk)}</textarea></div>
        ${!isNew && ev.chk ? `<div class="field"><span class="lbl">준비물 체크 (누르면 바로 저장돼요)</span><div id="chk-list">${ev.chk.i.map((t, i) => `<label class="check"><input type="checkbox" data-chk="${i}" ${ev.chk.d.includes(t) ? 'checked' : ''}>${esc(t)}</label>`).join('')}</div></div>` : ''}
        ${!isNew ? `<div class="field"><span class="lbl">확인</span><div class="row" style="align-items:center"><span id="ack-txt" class="hint" style="margin:0"></span><button class="text-btn" id="ack-btn" type="button"></button></div></div>` : ''}
        ${isNew ? `<div class="field"><span class="lbl">반복 (방과후·학원 같은 정해진 시간표)</span>
          <div class="pills" id="f-rep">${[['', '안 함'], ['d', '매일'], ['w', '매주'], ['m', '매월']].map(([k, l]) => `<button class="pill" type="button" data-rep="${k}" aria-pressed="${k === ''}">${l}</button>`).join('')}</div>
          <div class="pills" id="f-repdays" hidden aria-label="반복 요일">${DOW.slice(1).concat(DOW[0]).map((l, i) => `<button class="pill" type="button" data-wd="${i}" aria-pressed="false">${l}</button>`).join('')}</div>
          <div class="field" id="f-repend-wrap" hidden><label for="f-repend">반복 끝나는 날 (비우면 계속)</label><input id="f-repend" type="date" data-clear></div></div>` : ''}
        <div><button class="text-btn" id="saveTpl" type="button">★ 자주 쓰는 일정으로 저장</button></div>
        ${isNew ? `<div class="note" id="remind-note"></div>` : ''}
        <div class="actions">
          ${isNew ? '' : '<button class="danger" id="del">삭제</button><button class="ghost" id="copy">복사</button>'}
          <button class="ghost" id="cancel">취소</button>
          <button class="primary" id="save">${isNew ? '등록' : '저장'}</button>
        </div>
      </div></div>`;

    const $ = id => document.getElementById(id);
    const setPressed = (wrap, attr, val) => wrap.querySelectorAll(`[${attr}]`).forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute(attr) === val)));
    const refreshNote = () => {
      const n = $('remind-note'); if (!n) return;
      const parts = [];
      if (settings.eveOn) parts.push(`전날 ${timeLabel(new Date(`2000-01-01T${settings.eveTime}`))}`);
      if (settings.beforeOn && !$('f-allday').checked) parts.push('30분 전');
      n.textContent = parts.length ? `알림: ${parts.join(' · ')} (설정에서 바꿀 수 있어요)` : '알림 없음 (설정에서 켤 수 있어요)';
    };
    refreshNote();

    // 시작·끝 날짜: 시작을 바꾸면 기간 길이를 유지한 채 끝도 같이 움직이고, 끝이 시작보다 앞서면 맞춰 줌
    let lastStart = f.date;
    const syncSpan = () => {
      const s = $('f-date').value, e = $('f-enddate').value;
      $('f-enddate').min = s;
      const n = s && e ? dayDiff(fromYmd(s), fromYmd(e)) + 1 : 1;
      $('span-note').textContent = n > 1 ? `${n}일간 (${md(fromYmd(s))} – ${md(fromYmd(e))})` : '';
    };
    const setDates = (s, e) => { $('f-date').value = s; $('f-enddate').value = e || s; lastStart = s; syncSpan(); };
    $('f-date').onchange = () => {
      const s = $('f-date').value; if (!s) return;
      const dur = Math.max(0, dayDiff(fromYmd(lastStart), fromYmd($('f-enddate').value || lastStart))) || 0;
      setDates(s, ymd(addDays(fromYmd(s), dur)));
    };
    $('f-enddate').onchange = () => {
      const s = $('f-date').value, e = $('f-enddate').value;
      if (!e || e < s) $('f-enddate').value = s;
      syncSpan();
    };
    syncSpan();

    $('scrim').onclick = (e) => { if (e.target.id === 'scrim') closeSheet(); };
    $('cancel').onclick = closeSheet;
    $('f-allday').onchange = () => { $('time-row').hidden = $('f-allday').checked; refreshNote(); };
    $('f-start').onchange = () => {
      const [h, m] = $('f-start').value.split(':').map(Number);
      $('f-end').value = `${String((h + 1) % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    };
    $('f-title').oninput = () => { titleTouched = true; };
    $('f-cal').onclick = (e) => { const b = e.target.closest('[data-cal]'); if (b) { f.cal = b.dataset.cal; setPressed($('f-cal'), 'data-cal', f.cal); } };
    $('f-owner').onclick = (e) => { const b = e.target.closest('[data-owner]'); if (b) { f.owner = b.dataset.owner || null; setPressed($('f-owner'), 'data-owner', b.dataset.owner); } };
    if ($('tpl')) $('tpl').onclick = (e) => {
      const b = e.target.closest('[data-tpl]'); if (!b) return;
      const t = tpls()[+b.dataset.tpl]; if (!t) return;
      $('f-title').value = t.t; titleTouched = true;
      if (state.calendars.some(c => c.key === t.cal)) { f.cal = t.cal; setPressed($('f-cal'), 'data-cal', f.cal); }
      f.owner = t.owner || null; setPressed($('f-owner'), 'data-owner', t.owner || '');
      $('f-allday').checked = !!t.allDay; $('time-row').hidden = !!t.allDay;
      if (!t.allDay) { $('f-start').value = t.s || '10:00'; $('f-end').value = t.e || '11:00'; }
      $('f-loc').value = t.loc || ''; refreshNote(); syncSpan();
    };
    $('saveTpl').onclick = () => {
      const t = $('f-title').value.trim();
      if (!t) { toast('제목을 먼저 입력해 주세요'); $('f-title').focus(); return; }
      const item = { t, cal: f.cal, owner: f.owner, allDay: $('f-allday').checked, s: $('f-start').value || '10:00', e: $('f-end').value || '11:00', loc: $('f-loc').value.trim() };
      setTpls([item, ...tpls().filter(x => !(x.t === item.t && x.cal === item.cal))].slice(0, 12));
      toast('자주 쓰는 일정에 저장했어요. 다음 등록 때 위에 나와요');
    };
    if (!isNew) $('copy').onclick = () => { const e = ev; closeSheet(); openEditor(null, { prefill: e }); };

    // 한 줄 입력 → 칸 채우기
    const applyQuick = (text) => {
      const p = window.parseKo(text, new Date(), state.calendars.map(c => c.label));
      if (!titleTouched) $('f-title').value = p.title;
      setDates(ymd(p.date), p.endDate ? ymd(p.endDate) : ymd(p.date));
      $('f-allday').checked = p.allDay; $('time-row').hidden = p.allDay;
      if (!p.allDay) {
        const pad = n => String(n).padStart(2, '0');
        $('f-start').value = `${pad(p.start.h)}:${pad(p.start.m)}`;
        const e = p.end || { h: (p.start.h + 1) % 24, m: p.start.m };
        $('f-end').value = `${pad(e.h)}:${pad(e.m)}`;
      }
      if (p.calName) { const c = state.calendars.find(c => c.label === p.calName); if (c) { f.cal = c.key; setPressed($('f-cal'), 'data-cal', f.cal); } }
      if (p.owner) { f.owner = p.owner; setPressed($('f-owner'), 'data-owner', p.owner); }
      refreshNote();
    };
    if (isNew) {
      $('q').oninput = () => applyQuick($('q').value);
      $('q').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('save').click(); } };
      $('micbtn').onclick = () => toggleListen();
      if (opts.listen) toggleListen(); else setTimeout(() => $('q').focus(), 50);
    }

    function toggleListen() {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) { toast('이 브라우저는 음성 입력을 지원하지 않아요. 크롬에서 열어주세요.'); return; }
      if (recog) { recog.stop(); return; }
      recog = new SR();
      recog.lang = 'ko-KR'; recog.interimResults = true; recog.continuous = false;
      $('micbtn').classList.add('on'); $('hint').textContent = '듣고 있어요… 말을 마치면 자동으로 멈춰요.';
      recog.onresult = (e) => {
        const text = Array.from(e.results).map(r => r[0].transcript).join(' ');
        $('q').value = text; applyQuick(text);
      };
      recog.onerror = (e) => { if (e.error === 'not-allowed') toast('마이크 권한을 허용해 주세요.'); else if (e.error !== 'aborted' && e.error !== 'no-speech') toast('음성 인식 오류: ' + e.error); };
      recog.onend = () => {
        recog = null;
        const btn = $('micbtn'); if (btn) btn.classList.remove('on');
        const hint = $('hint'); if (hint) hint.textContent = '내용을 확인하고 등록을 눌러주세요. 고칠 곳은 아래 칸에서 바로 고치면 돼요.';
      };
      try { recog.start(); } catch { recog = null; }
    }

    if (!isNew && ev.chk) $('chk-list').onchange = async () => {
      let m;
      const done = Array.from($('chk-list').querySelectorAll('input')).filter(x => x.checked).map(x => ev.chk.i[+x.dataset.chk]);
      try {
        await api(`/calendars/${encodeURIComponent(ev.cal.id)}/events/${encodeURIComponent(ev.id)}`, { method: 'PATCH', body: { extendedProperties: { shared: m = sharedPatch(ev, { chk: JSON.stringify({ i: ev.chk.i, d: done }) }) } } });
        applyShared(ev, m); render();
      } catch (e) { if (e.message !== 'reauth') toast(e.message); }
    };
    let rep = '';
    if (isNew) {
      const syncRep = () => { $('f-repdays').hidden = rep !== 'w'; $('f-repend-wrap').hidden = !rep; setPressed($('f-rep'), 'data-rep', rep); };
      $('f-rep').onclick = (e) => { const b = e.target.closest('[data-rep]'); if (!b) return; rep = b.dataset.rep; syncRep(); };
      $('f-repdays').onclick = (e) => { const b = e.target.closest('[data-wd]'); if (b) b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); };
    }
    if (!isNew) {
      const ackUi = () => {
        $('ack-txt').textContent = ev.ack ? `${ev.ack.by} 확인함 · ${md(new Date(ev.ack.at))} ${timeLabel(new Date(ev.ack.at))}` : '아직 확인 표시가 없어요';
        $('ack-btn').textContent = ev.ack ? '확인 취소' : '확인했어요';
      };
      ackUi();
      $('ack-btn').onclick = async () => {
        if (!ev.ack && !settings.me) { toast('더보기 › 설정에서 이 폰이 엄마인지 아빠인지 먼저 골라 주세요'); return; }
        const m = sharedPatch(ev, { ack: ev.ack ? null : JSON.stringify({ by: settings.me, at: Date.now() }) });
        try {
          await api(`/calendars/${encodeURIComponent(ev.cal.id)}/events/${encodeURIComponent(ev.id)}`, { method: 'PATCH', body: { extendedProperties: { shared: m } } });
          applyShared(ev, m); ackUi(); render();
        } catch (e) { if (e.message !== 'reauth') toast(e.message); }
      };
    }
    $('save').onclick = async () => {
      const title = $('f-title').value.trim();
      if (!title) { toast('제목을 입력해 주세요'); $('f-title').focus(); return; }
      const date = $('f-date').value, allDay = $('f-allday').checked;
      let endDate = $('f-enddate').value || date; if (endDate < date) endDate = date;
      const cal = state.calendars.find(c => c.key === f.cal);
      if (!cal) { toast('캘린더를 골라주세요'); return; }
      const body = {
        summary: title,
        location: $('f-loc').value.trim(),
        description: [f.owner ? `[담당: ${f.owner}]` : '', $('f-memo').value.trim()].filter(Boolean).join('\n') || '',
      };
      const chkItems = $('f-chk').value.split('\n').map(x => x.trim()).filter(Boolean);
      if (chkItems.length) {
        const chkVal = JSON.stringify({ i: chkItems, d: ((ev && ev.chk && ev.chk.d) || []).filter(t => chkItems.includes(t)) });
        if (chkVal.length > 1000) { toast('준비물이 너무 많아요. 조금 줄여 주세요'); return; }
        body.extendedProperties = { shared: sharedPatch(ev, { chk: chkVal }) };
      } else if (!isNew && ev.chk) body.extendedProperties = { shared: sharedPatch(ev, { chk: null }) };
      if (isNew && rep) {
        let rule = 'RRULE:FREQ=' + { d: 'DAILY', w: 'WEEKLY', m: 'MONTHLY' }[rep];
        if (rep === 'w') {
          const codes = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
          const picked = Array.from($('f-repdays').querySelectorAll('[aria-pressed=true]')).map(b => codes[+b.dataset.wd]);
          rule += ';BYDAY=' + (picked.length ? picked.join(',') : ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][fromYmd(date).getDay()]);
        }
        const until = $('f-repend').value;
        if (until && until >= date) rule += ';UNTIL=' + (allDay ? until.replace(/-/g, '') : until.replace(/-/g, '') + 'T145959Z');
        body.recurrence = [rule];
      }
      let startDt, endDt = null;
      if (allDay) {
        startDt = fromYmd(date);
        body.start = { date }; body.end = { date: ymd(addDays(fromYmd(endDate), 1)) };
      } else {
        const st = $('f-start').value || '10:00'; let en = $('f-end').value || st;
        startDt = new Date(`${date}T${st}:00`);
        endDt = new Date(`${endDate}T${en}:00`);
        if (endDt <= startDt) endDt = new Date(startDt.getTime() + 3600000);
        body.start = { dateTime: `${date}T${st}:00`, timeZone: TZ };
        body.end = { dateTime: `${ymd(endDt)}T${hm(endDt)}:00`, timeZone: TZ };
      }
      if (!isNew && ev.allDay !== allDay) {   // 종일 ↔ 시간 일정 전환: 옛 값을 비워야 구글이 받아 줌
        if (allDay) { body.start.dateTime = null; body.start.timeZone = null; body.end.dateTime = null; body.end.timeZone = null; }
        else { body.start.date = null; body.end.date = null; }
      }
      if (isNew) {
        const overrides = [];
        if (settings.beforeOn && !allDay) overrides.push({ method: 'popup', minutes: 30 });
        if (settings.eveOn) {
          const [eh, em] = settings.eveTime.split(':').map(Number);
          const eve = addDays(startOfDay(startDt), -1); eve.setHours(eh, em, 0, 0);
          const mins = Math.round((startDt - eve) / 60000);
          if (mins > 0 && mins <= 40320) overrides.push({ method: 'popup', minutes: mins });
        }
        body.reminders = { useDefault: false, overrides };
      }
      const btn = $('save'); btn.disabled = true; btn.textContent = '저장 중…';
      try {
        if (!allDay && endDt) {
          const clash = await findClash(startDt, endDt, ev && ev.id);
          if (clash && !window.confirm(`'${clash.title}' (${timeLabel(clash.start)}) 일정이 같은 시간에 있어요.\n그래도 저장할까요?`)) {
            btn.disabled = false; btn.textContent = isNew ? '등록' : '저장'; return;
          }
        }
        if (isNew) {
          await api(`/calendars/${encodeURIComponent(cal.id)}/events`, { method: 'POST', body });
          toast(`${cal.label} 캘린더에 등록했어요`);
        } else {
          let calId = ev.cal.id;
          if (cal.key !== ev.cal.key) {
            await api(`/calendars/${encodeURIComponent(ev.cal.id)}/events/${encodeURIComponent(ev.id)}/move`, { method: 'POST', params: { destination: cal.id } });
            calId = cal.id;
          }
          await api(`/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(ev.id)}`, { method: 'PATCH', body });
          toast('저장했어요');
        }
        closeSheet();
        state.selDay = startOfDay(startDt);
        if (state.view !== 'year') state.anchor = startDt;
        loadRange();
      } catch (e) {
        if (e.message !== 'reauth') { toast(e.message); btn.disabled = false; btn.textContent = isNew ? '등록' : '저장'; }
      }
    };

    if (!isNew) $('del').onclick = async () => {
      const what = ev.recurring ? '이 반복 일정 중 이 날짜 하나만' : `'${ev.title}' 일정을`;
      if (!window.confirm(`${what} 삭제할까요?\n구글 캘린더에서도 지워지고, 배우자 화면에서도 사라져요.`)) return;
      try {
        await api(`/calendars/${encodeURIComponent(ev.cal.id)}/events/${encodeURIComponent(ev.id)}`, { method: 'DELETE' });
        closeSheet(); loadRange();
        if (ev.recurring) toast('삭제했어요');
        else toast('삭제했어요', { label: '되돌리기', fn: async () => {
          try { await api(`/calendars/${encodeURIComponent(ev.cal.id)}/events`, { method: 'POST', body: evToBody(ev) }); toast('되돌렸어요'); loadRange(); }
          catch (e) { if (e.message !== 'reauth') toast(e.message); }
        } });
      } catch (e) { if (e.message !== 'reauth') toast(e.message); }
    };
  }

  // ================= 여러 일정 붙여넣기 =================
  function openBulk() {
    let calKey = state.calendars[0]?.key || 'us', rows = [];
    const $ = id => document.getElementById(id);
    const pad = n => String(n).padStart(2, '0');
    const HAS_DATE = /\d{1,2}\s*[\/.월]\s*\d{1,2}|\d{4}\s*[.\-/년]|오늘|내일|낼|모레|글피|요일/;
    sheetRoot.innerHTML = `<div class="scrim" id="scrim"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="bk-title">
      <div class="grip"></div><h2 id="bk-title">여러 일정 붙여넣기</h2>
      <div class="note">카톡이나 학교 안내문에서 복사한 일정을 붙여넣으세요. 한 줄에 일정 하나씩, 날짜가 들어 있는 줄만 읽어요.<br>예) 12/24(수) 겨울방학식 · 1월 5일 오후 3시 둘째 소아과</div>
      <div class="field"><label for="bk-text">붙여넣기</label><textarea id="bk-text" style="height:120px"></textarea></div>
      <div class="field"><span class="lbl">캘린더 (줄에 이름이 있으면 그 캘린더로)</span><div class="pills" id="bk-cal">${state.calendars.map(c => `<button class="pill" data-cal="${c.key}" aria-pressed="${calKey === c.key}"><i class="dot" style="background:${c.color}"></i>${esc(c.label)}</button>`).join('')}</div></div>
      <div id="bk-list" role="status"></div>
      <div class="actions"><button class="ghost" id="bk-close">닫기</button><button class="primary" id="bk-save" disabled>등록</button></div>
    </div></div>`;
    const calOf = (r) => state.calendars.find(c => c.label === r.p.calName) || state.calendars.find(c => c.key === calKey);
    const draw = () => {
      $('bk-list').innerHTML = rows.length ? rows.map((r, i) => {
        const p = r.p, c = calOf(r);
        const when = `${md(p.date)}${p.endDate ? ' – ' + md(p.endDate) : ''}${p.allDay ? '' : ' ' + timeLabel(new Date(2000, 0, 1, p.start.h, p.start.m))}`;
        return `<label class="check" style="align-items:flex-start"><input type="checkbox" data-row="${i}" ${r.on ? 'checked' : ''}><span><b>${esc(p.title || r.line)}</b><br><small style="color:var(--muted)">${when} · ${esc(c ? c.label : '')}</small></span></label>`;
      }).join('') : '<div class="empty">날짜가 들어 있는 줄이 아직 없어요</div>';
      const n = rows.filter(r => r.on).length;
      $('bk-save').disabled = !n; $('bk-save').textContent = n ? `${n}개 등록` : '등록';
      $('bk-list').querySelectorAll('[data-row]').forEach(x => x.onchange = () => { rows[+x.dataset.row].on = x.checked; draw(); });
    };
    const parse = () => {
      rows = $('bk-text').value.split(/\n+/).map(l => l.trim()).filter(Boolean).map(line => {
        const norm = line.replace(/\(([월화수목금토일])\)/g, ' ').replace(/^(\d{1,2})\.\s*(\d{1,2})\.?(?=\s)/, '$1/$2');
        if (!HAS_DATE.test(norm)) return null;
        return { line, p: window.parseKo(' ' + norm + ' ', new Date(), state.calendars.map(c => c.label)), on: true };
      }).filter(Boolean);
      draw();
    };
    $('bk-text').oninput = parse;
    $('scrim').onclick = (e) => { if (e.target.id === 'scrim') closeSheet(); };
    $('bk-close').onclick = closeSheet;
    $('bk-cal').onclick = (e) => { const b = e.target.closest('[data-cal]'); if (!b) return; calKey = b.dataset.cal; $('bk-cal').querySelectorAll('[data-cal]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); draw(); };
    $('bk-save').onclick = async () => {
      const todo = rows.filter(r => r.on); if (!todo.length) return;
      $('bk-save').disabled = true; let ok = 0;
      for (const r of todo) {
        const p = r.p, cal = calOf(r); if (!cal) continue;
        const date = ymd(p.date), endD = p.endDate ? ymd(p.endDate) : date;
        const body = { summary: p.title || r.line, description: p.owner ? `[담당: ${p.owner}]` : '' };
        let startDt;
        if (p.allDay) { startDt = fromYmd(date); body.start = { date }; body.end = { date: ymd(addDays(fromYmd(endD), 1)) }; }
        else {
          const st = `${pad(p.start.h)}:${pad(p.start.m)}`, e = p.end || { h: (p.start.h + 1) % 24, m: p.start.m };
          startDt = new Date(`${date}T${st}:00`); let endDt = new Date(`${endD}T${pad(e.h)}:${pad(e.m)}:00`);
          if (endDt <= startDt) endDt = new Date(startDt.getTime() + 3600000);
          body.start = { dateTime: `${date}T${st}:00`, timeZone: TZ }; body.end = { dateTime: `${ymd(endDt)}T${hm(endDt)}:00`, timeZone: TZ };
        }
        const overrides = [];
        if (settings.beforeOn && !p.allDay) overrides.push({ method: 'popup', minutes: 30 });
        if (settings.eveOn) {
          const [eh, em] = settings.eveTime.split(':').map(Number);
          const eve = addDays(startOfDay(startDt), -1); eve.setHours(eh, em, 0, 0);
          const mins = Math.round((startDt - eve) / 60000); if (mins > 0 && mins <= 40320) overrides.push({ method: 'popup', minutes: mins });
        }
        body.reminders = { useDefault: false, overrides };
        try { await api(`/calendars/${encodeURIComponent(cal.id)}/events`, { method: 'POST', body }); ok++; $('bk-save').textContent = `${ok}/${todo.length}…`; }
        catch (e) { if (e.message === 'reauth') return; toast(e.message); break; }
      }
      closeSheet(); toast(`${ok}개 일정을 등록했어요`); loadRange();
    };
    draw();
  }

  // ================= 예방접종 일정 만들기 (질병관리청 표준일정표 요약) =================
  const VAX = [
    { m: 0, t: 'B형간염 1차 (출생 직후)' }, { m: 0, d: 14, t: 'BCG 결핵 (생후 4주 이내)' }, { m: 1, t: 'B형간염 2차' },
    { m: 2, t: 'DTaP·IPV·Hib·폐렴구균·로타 1차' }, { m: 4, t: 'DTaP·IPV·Hib·폐렴구균·로타 2차' },
    { m: 6, t: 'DTaP·Hib·폐렴구균·B형간염 3차 (로타 3차는 RV5만)' }, { m: 6, t: '인플루엔자 시작 (생후 6개월부터 매년)' },
    { m: 12, t: 'MMR 1차·수두 1차·Hib 4차·폐렴구균 4차 (12~15개월)' }, { m: 12, t: 'A형간염 1차·일본뇌염 1차·IPV 3차 (12~23개월, IPV는 6~18개월)' },
    { m: 13, t: '일본뇌염 2차 (불활성화 백신, 1차 후 약 1개월)' }, { m: 15, t: 'DTaP 4차 (15~18개월)' }, { m: 18, t: 'A형간염 2차 (1차 후 6개월 이상)' },
    { m: 24, t: '일본뇌염 3차 (불활성화 백신, 2차 후 약 12개월)' }, { m: 48, t: 'DTaP·IPV·MMR 추가접종 (만 4~6세)' },
    { m: 72, t: '일본뇌염 4차 (만 6세)' }, { m: 132, t: 'Tdap·일본뇌염 5차·HPV (만 11~12세)' },
  ];
  function addMonths(d, n) { const x = new Date(d.getFullYear(), d.getMonth() + n, 1); x.setDate(Math.min(d.getDate(), new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate())); return x; }
  // 영유아 건강검진(국민건강보험공단 8차)·구강검진 시기: [차수, 시작, 끝]  (일 단위는 d, 나머지는 개월)
  const CHECKUPS = [['1차', { d: 14 }, { d: 35 }, '생후 14~35일'], ['2차', 4, 6, '4~6개월'], ['3차', 9, 12, '9~12개월'], ['4차', 18, 24, '18~24개월'], ['5차', 30, 36, '30~36개월'], ['6차', 42, 48, '42~48개월'], ['7차', 54, 60, '54~60개월'], ['8차', 66, 71, '66~71개월']];
  const ORALS = [['1차', 18, 29], ['2차', 30, 41], ['3차', 42, 53], ['4차', 54, 65]];
  function birthOf(key) {
    const a = state.anniv.find(x => x.kid === key); if (!a) return null;
    if (!a.lunar) return a.origin;
    return a.by ? lunarDate({ lm: a.lm, ld: a.ld, lp: a.lp, fb: a.fb }, a.by) : null;
  }
  function openVax() {
    const kids = state.calendars.filter(c => c.key !== 'us');
    if (!kids.length) { toast('첫째·둘째 캘린더를 찾지 못했어요'); return; }
    let kid = kids[0].key, rows = [], linked = null;
    const cats = { vax: true, chk: true, oral: true };
    const $ = id => document.getElementById(id);
    sheetRoot.innerHTML = `<div class="scrim" id="scrim"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="vx-title">
      <div class="grip"></div><h2 id="vx-title">예방접종·영유아검진 일정</h2>
      <div class="note">질병관리청 표준예방접종일정표와 국민건강보험공단 영유아 건강·구강검진 시기를 요약한 참고용이에요. 실제 시기·백신 종류는 소아과에서 꼭 확인하세요. 지난 것은 빼고 앞으로 남은 것만 종일 일정으로 만들어요. 검진은 받을 수 있는 기간 전체가 막대로 표시돼요.</div>
      <div class="field"><span class="lbl">아이</span><div class="pills" id="vx-kid">${kids.map(c => `<button class="pill" data-kid="${c.key}" aria-pressed="${kid === c.key}"><i class="dot" style="background:${c.color}"></i>${esc(c.label)}</button>`).join('')}</div></div>
      <div class="field"><label for="vx-birth">생일(양력)</label><input id="vx-birth" type="date"><div class="hint" id="vx-src" style="margin-top:4px"></div></div>
      <label class="check" id="vx-saveb-wrap" hidden><input type="checkbox" id="vx-saveb" checked>이 생일을 기념일로도 저장 (다음부터 자동)</label>
      <div class="field"><span class="lbl">만들 일정</span><div class="pills" id="vx-cats">${[['vax', '예방접종'], ['chk', '영유아 건강검진'], ['oral', '구강검진']].map(([k, l]) => `<button class="pill" data-cat="${k}" aria-pressed="true">${l}</button>`).join('')}</div></div>
      <div id="vx-list" role="status"></div>
      <div class="actions"><button class="ghost" id="vx-close">닫기</button><button class="primary" id="vx-save" disabled>등록</button></div></div></div>`;
    const today = startOfDay(new Date());
    const win = (b, x, y) => typeof x === 'object' ? [addDays(b, x.d), addDays(b, y.d)] : [addMonths(b, x), addDays(addMonths(b, y + 1), -1)];
    const pickKid = () => {
      linked = birthOf(kid);
      if (linked) $('vx-birth').value = ymd(linked);
      $('vx-src').textContent = linked ? '기념일에 등록된 생일을 가져왔어요' : '아직 등록된 생일이 없어요';
      $('vx-saveb-wrap').hidden = !!linked;
      draw();
    };
    const draw = () => {
      const b = $('vx-birth').value, bd = b ? fromYmd(b) : null;
      rows = [];
      if (bd) {
        if (cats.vax) VAX.forEach(v => { const d = addDays(addMonths(bd, v.m), v.d || 0); rows.push({ t: '💉 ' + v.t, s: d, e: d, desc: '질병관리청 표준예방접종일정표 참고. 실제 시기는 소아과에서 확인하세요.', on: true }); });
        if (cats.chk) CHECKUPS.forEach(([n, x, y, label]) => { const [s0, e0] = win(bd, x, y); rows.push({ t: `🩺 영유아 건강검진 ${n} (${label.includes('생후') ? label : '생후 ' + label})`, s: s0, e: e0, desc: `검진 가능 기간 ${md(s0)} ${s0.getFullYear()} – ${md(e0)} ${e0.getFullYear()}. 국민건강보험공단 영유아 건강검진 기준 참고용이에요.`, on: true }); });
        if (cats.oral) ORALS.forEach(([n, x, y]) => { const [s0, e0] = win(bd, x, y); rows.push({ t: `🦷 영유아 구강검진 ${n} (생후 ${x}~${y}개월)`, s: s0, e: e0, desc: `검진 가능 기간 ${md(s0)} ${s0.getFullYear()} – ${md(e0)} ${e0.getFullYear()}. 국민건강보험공단 영유아 구강검진 기준 참고용이에요.`, on: true }); });
        rows = rows.filter(r => r.e >= today).sort((p, q) => p.s - q.s);
      }
      $('vx-list').innerHTML = !b ? '<div class="empty">생일을 고르면 앞으로 남은 일정이 나와요</div>' : rows.length ? rows.map((r, i) => `<label class="check" style="align-items:flex-start;height:auto;padding:6px 0"><input type="checkbox" data-r="${i}" checked><span><b>${esc(r.t)}</b><br><small style="color:var(--muted)">${+r.s === +r.e ? `${md(r.s)} ${r.s.getFullYear()}` : `${md(r.s)} ${r.s.getFullYear()} – ${md(r.e)} ${r.e.getFullYear()}`}</small></span></label>`).join('') : '<div class="empty">남은 일정이 없어요</div>';
      const upd = () => { const n = rows.filter(r => r.on).length; $('vx-save').disabled = !n; $('vx-save').textContent = n ? `${n}개 등록` : '등록'; };
      $('vx-list').querySelectorAll('[data-r]').forEach(x => x.onchange = () => { rows[+x.dataset.r].on = x.checked; upd(); });
      upd();
    };
    $('vx-birth').onchange = () => { $('vx-src').textContent = ''; draw(); };
    $('scrim').onclick = (e) => { if (e.target.id === 'scrim') closeSheet(); }; $('vx-close').onclick = closeSheet;
    $('vx-kid').onclick = (e) => { const b = e.target.closest('[data-kid]'); if (!b) return; kid = b.dataset.kid; $('vx-kid').querySelectorAll('[data-kid]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); $('vx-birth').value = ''; pickKid(); };
    $('vx-cats').onclick = (e) => { const b = e.target.closest('[data-cat]'); if (!b) return; cats[b.dataset.cat] = !cats[b.dataset.cat]; b.setAttribute('aria-pressed', String(cats[b.dataset.cat])); draw(); };
    $('vx-save').onclick = async () => {
      const cal = state.calendars.find(c => c.key === kid), todo = rows.filter(r => r.on); if (!cal || !todo.length) return;
      $('vx-save').disabled = true; let ok = 0;
      if (!linked && $('vx-saveb').checked && usCal()) {
        try {
          const body = annivBody(`${cal.label} 생일`, $('vx-birth').value, false, kid); body.recurrence = ['RRULE:FREQ=YEARLY']; body.reminders = annivReminders();
          await api(`/calendars/${encodeURIComponent(usCal().id)}/events`, { method: 'POST', body }); await loadAnniv().catch(() => {});
        } catch (e) { if (e.message === 'reauth') return; toast(e.message); }
      }
      for (const r of todo) {
        const body = { summary: r.t, description: r.desc, start: { date: ymd(r.s) }, end: { date: ymd(addDays(r.e, 1)) }, reminders: annivReminders() };
        try { await api(`/calendars/${encodeURIComponent(cal.id)}/events`, { method: 'POST', body }); ok++; $('vx-save').textContent = `${ok}/${todo.length}…`; } catch (e) { if (e.message === 'reauth') return; toast(e.message); break; }
      }
      closeSheet(); toast(`${ok}개 일정을 만들었어요`); loadRange();
    };
    pickKid();
  }

  // ================= 빈 시간 찾기 =================
  function openFree() {
    const $ = id => document.getElementById(id);
    let dur = 60;
    const t0 = startOfDay(new Date());
    sheetRoot.innerHTML = `<div class="scrim" id="scrim"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="fr-title">
      <div class="grip"></div><h2 id="fr-title">빈 시간 찾기</h2>
      <div class="note">세 캘린더(우리·첫째·둘째)에 시간이 정해진 일정이 없는 시간을 찾아요. 하루 종일 일정은 무시해요.</div>
      <div class="row"><div class="field"><label for="fr-from">부터</label><input id="fr-from" type="date" value="${ymd(t0)}"></div><div class="field"><label for="fr-to">까지</label><input id="fr-to" type="date" value="${ymd(addDays(t0, 13))}"></div></div>
      <div class="field"><span class="lbl">필요한 시간</span><div class="pills" id="fr-dur">${[[30, '30분'], [60, '1시간'], [120, '2시간'], [180, '3시간']].map(([m, l]) => `<button class="pill" data-d="${m}" aria-pressed="${m === dur}">${l}</button>`).join('')}</div></div>
      <div class="row"><div class="field"><label for="fr-s">하루 중 시작</label><select id="fr-s">${Array.from({ length: 16 }, (_, i) => i + 6).map(h => `<option value="${h}" ${h === 9 ? 'selected' : ''}>${h}시</option>`).join('')}</select></div><div class="field"><label for="fr-e">끝</label><select id="fr-e">${Array.from({ length: 17 }, (_, i) => i + 7).map(h => `<option value="${h}" ${h === 21 ? 'selected' : ''}>${h}시</option>`).join('')}</select></div></div>
      <div id="fr-list" role="status"></div>
      <div class="actions"><button class="ghost" id="fr-close">닫기</button><button class="primary" id="fr-go">찾기</button></div></div></div>`;
    $('scrim').onclick = (e) => { if (e.target.id === 'scrim') closeSheet(); }; $('fr-close').onclick = closeSheet;
    $('fr-dur').onclick = (e) => { const b = e.target.closest('[data-d]'); if (!b) return; dur = +b.dataset.d; $('fr-dur').querySelectorAll('[data-d]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); };
    $('fr-go').onclick = async () => {
      const from = fromYmd($('fr-from').value || ymd(t0)), to = fromYmd($('fr-to').value || ymd(addDays(t0, 13)));
      const hs = +$('fr-s').value, he = +$('fr-e').value;
      if (to < from || dayDiff(from, to) > 60) { toast('날짜 범위를 60일 안으로 맞춰 주세요'); return; }
      if (he <= hs) { toast('끝 시간이 시작보다 늦어야 해요'); return; }
      $('fr-go').disabled = true; $('fr-list').innerHTML = '<div class="empty">찾는 중…</div>';
      try {
        const lists = await Promise.all(state.calendars.map(cal => listAll(cal.id, from, addDays(to, 1)).then(it => it.filter(e => e.status !== 'cancelled' && e.start?.dateTime))));
        const busy = lists.flat().map(e => [new Date(e.start.dateTime), new Date(e.end.dateTime)]).sort((a, b) => a[0] - b[0]);
        const now = new Date(), out = [];
        for (let d = from; d <= to; d = addDays(d, 1)) {
          let cur = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hs), end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), he);
          if (cur < now) cur = new Date(Math.ceil(now / 900000) * 900000);
          const gaps = [];
          for (const [bs, be] of busy) {
            if (be <= cur || bs >= end) continue;
            if (bs > cur && bs - cur >= dur * 60000) gaps.push([cur, bs]);
            if (be > cur) cur = be;
          }
          if (end > cur && end - cur >= dur * 60000) gaps.push([cur, end]);
          if (gaps.length) out.push([d, gaps]);
        }
        $('fr-list').innerHTML = out.length ? out.map(([d, gaps]) => `<div class="field"><span class="lbl">${md(d)}</span><div class="pills">${gaps.map(([a, b]) => `<button class="pill" data-slot="${a.getTime()}">${hm(a)}–${hm(b)}</button>`).join('')}</div></div>`).join('') + '<div class="hint">시간대를 누르면 그 시간으로 일정 등록 화면이 열려요.</div>' : '<div class="empty">그 조건에 맞는 빈 시간이 없어요</div>';
        $('fr-list').querySelectorAll('[data-slot]').forEach(b => b.onclick = () => {
          const st = new Date(+b.dataset.slot);
          closeSheet();
          openEditor(null, { day: startOfDay(st), prefill: { title: '', start: st, end: new Date(st.getTime() + dur * 60000), allDay: false, cal: state.calendars[0], owner: null, memo: '', location: '' } });
        });
      } catch (e) { if (e.message !== 'reauth') { $('fr-list').innerHTML = ''; toast(e.message); } }
      $('fr-go').disabled = false;
    };
  }

  // ================= 백업 (CSV) =================
  async function exportCsv() {
    toast('일정을 모으는 중…');
    try {
      const y = new Date().getFullYear(), from = new Date(y - 1, 0, 1), to = new Date(y + 2, 0, 1);
      const lists = await Promise.all(state.calendars.map(cal => listAll(cal.id, from, to).then(it => it.filter(e => e.status !== 'cancelled' && !(e.extendedProperties && e.extendedProperties.shared && e.extendedProperties.shared.kind === 'shop')).map(e => toEvent(e, cal)))));
      const f = (d, all) => all ? ymd(d) : `${ymd(d)} ${hm(d)}`;
      const rows = [['캘린더', '제목', '시작', '끝', '종일', '장소', '담당', '메모', '준비물']];
      lists.flat().sort((a, b) => a.start - b.start).forEach(e => rows.push([e.cal.label, e.title, f(e.start, e.allDay), e.allDay ? ymd(lastDay(e)) : f(e.end, false), e.allDay ? 'Y' : '', e.location, e.owner || '', e.memo, e.chk ? e.chk.i.join(' / ') : '']));
      state.anniv.forEach(a => rows.push(['우리', '[기념일] ' + a.title, a.lunar ? `음력 ${a.lp ? '윤' : ''}${a.lm}/${a.ld}` : ymd(a.origin), '', 'Y', '', '', '', '']));
      const csv = '\uFEFF' + rows.map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a'); a.href = url; a.download = `우리집캘린더-백업-${ymd(new Date()).replace(/-/g, '')}.csv`; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast(`${rows.length - 1}개 일정을 파일로 저장했어요`);
    } catch (e) { if (e.message !== 'reauth') toast(e.message); }
  }

  // 같은 시간에 이미 있는 일정 찾기 (시간이 정해진 일정만)
  async function findClash(from, to, ignoreId) {
    try {
      const lists = await Promise.all(state.calendars.map(cal =>
        api(`/calendars/${encodeURIComponent(cal.id)}/events`, { params: { timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', maxResults: 50 } })
          .then(r => (r.items || []).filter(e => e.status !== 'cancelled' && e.start && e.start.dateTime && e.id !== ignoreId).map(e => toEvent(e, cal)))
      ));
      return lists.flat()[0] || null;
    } catch (e) { if (e.message === 'reauth') throw e; return null; }
  }

  // ================= 검색 =================
  // 지난 5년 ~ 앞으로 1년 일정을 한 번 받아 두고, 글자 일부만 맞아도 찾는다 (한국어 부분 검색).
  let searchCache = null;
  async function loadSearchPool() {
    if (searchCache) return searchCache;
    const now = new Date();
    const from = new Date(now.getFullYear() - 5, 0, 1), to = new Date(now.getFullYear() + 1, now.getMonth() + 1, 1);
    const lists = await Promise.all(state.calendars.map(cal =>
      listAll(cal.id, from, to).then(items => items.filter(e => e.status !== 'cancelled').map(e => toEvent(e, cal)))
    ));
    searchCache = lists.flat();
    return searchCache;
  }
  function norm(t) { return String(t || '').toLowerCase().replace(/\s+/g, ''); }

  function openSearch() {
    const f = { q: store.get('lastQuery') || '', cal: '', owner: '', when: 'past' };
    sheetRoot.innerHTML = `<div class="scrim" id="scrim"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sr-title" style="height:92vh">
      <div class="grip"></div>
      <h2 id="sr-title">일정 검색</h2>
      <div class="quick">
        <input id="sq" type="search" placeholder="예: 소아과, 예방접종, 수영" aria-label="검색어" autocomplete="off" value="${esc(f.q)}">
      </div>
      <div class="pills" id="s-when">
        <button class="pill" data-when="past" aria-pressed="true">지난 일정</button>
        <button class="pill" data-when="future" aria-pressed="false">다가오는 일정</button>
        <button class="pill" data-when="all" aria-pressed="false">전체</button>
      </div>
      <div class="pills" id="s-cal">
        <button class="pill" data-cal="" aria-pressed="true">모든 캘린더</button>
        ${state.calendars.map(c => `<button class="pill" data-cal="${c.key}" aria-pressed="false"><i class="dot" style="background:${c.color}"></i>${esc(c.label)}</button>`).join('')}
      </div>
      <div class="pills" id="s-owner">
        <button class="pill" data-owner="" aria-pressed="true">담당 전체</button>
        ${OWNERS.map(o => `<button class="pill" data-owner="${o}" aria-pressed="false">${o}</button>`).join('')}
      </div>
      <div id="s-status" class="hint" style="margin-top:0" role="status" aria-live="polite">불러오는 중…</div>
      <div id="s-results" class="days" style="padding:0"></div>
      <div class="actions"><button class="ghost" id="s-close" style="flex:1">닫기</button></div>
    </div></div>`;
    const $ = id => document.getElementById(id);
    const pick = (wrap, attr, key) => wrap.onclick = (e) => {
      const b = e.target.closest(`[${attr}]`); if (!b) return;
      f[key] = b.getAttribute(attr);
      wrap.querySelectorAll(`[${attr}]`).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      run();
    };
    pick($('s-when'), 'data-when', 'when');
    pick($('s-cal'), 'data-cal', 'cal');
    pick($('s-owner'), 'data-owner', 'owner');
    $('scrim').onclick = (e) => { if (e.target.id === 'scrim') closeSheet(); };
    $('s-close').onclick = closeSheet;
    let timer;
    $('sq').oninput = () => { clearTimeout(timer); timer = setTimeout(() => { f.q = $('sq').value; store.set('lastQuery', f.q); run(); }, 250); };
    setTimeout(() => $('sq').focus(), 50);

    let pool = null;
    loadSearchPool().then(p => { pool = p; run(); }).catch(e => { if (e.message !== 'reauth') $('s-status').textContent = e.message; });

    function run() {
      if (!pool || !$('s-results')) return;
      const q = norm(f.q), now = new Date();
      const terms = String(f.q || '').trim().split(/\s+/).map(norm).filter(Boolean);
      let res = pool.filter(ev => {
        if (f.cal && ev.cal.key !== f.cal) return false;
        if (f.owner && ev.owner !== f.owner) return false;
        if (f.when === 'past' && ev.start >= now) return false;
        if (f.when === 'future' && lastDay(ev) < startOfDay(now)) return false;
        if (!terms.length) return true;
        const hay = norm(ev.title + ' ' + ev.memo + ' ' + ev.location + ' ' + (ev.owner || ''));
        return terms.every(t => hay.includes(t));
      });
      res.sort((a, b) => f.when === 'future' ? a.start - b.start : b.start - a.start);
      const total = res.length;
      res = res.slice(0, 100);
      if (!terms.length && !f.cal && !f.owner) {
        $('s-status').textContent = '검색어를 입력하세요. 지난 5년 일정에서 찾아요.';
        $('s-results').innerHTML = ''; return;
      }
      $('s-status').textContent = total ? `${total}개 찾았어요${total > 100 ? ' (최근 100개만 보여요)' : ''}` : '찾는 일정이 없어요';
      const today = startOfDay(now);
      $('s-results').innerHTML = res.map(ev => {
        const d = startOfDay(ev.start), diff = Math.round((d - today) / 86400000);
        const rel = diff === 0 ? '오늘' : diff < 0 ? (diff > -31 ? `${-diff}일 전` : diff > -365 ? `${Math.round(-diff / 30)}개월 전` : `${Math.floor(-diff / 365)}년 전`) : `${diff}일 후`;
        return `<section class="day"><h2 style="color:var(--muted)">${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${DOW[d.getDay()]}) · ${rel}</h2>${card(ev)}</section>`;
      }).join('');
      $('s-results').querySelectorAll('[data-ev]').forEach(b => b.onclick = () => {
        const [key, id] = b.dataset.ev.split('|');
        const ev = pool.find(e => e.id === id && e.cal.key === key);
        if (ev) { closeSheet(); openEditor(ev); }
      });
    }
  }

  // ================= 설정 =================
  function openSettings() {
    const modes = [['auto', '자동'], ['light', '밝게'], ['dark', '어둡게']];
    sheetRoot.innerHTML = `<div class="scrim" id="scrim"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="set-title">
      <div class="grip"></div>
      <h2 id="set-title">설정</h2>
      <div class="field"><span class="lbl">테마 색</span>
        <div class="sw-row" id="s-theme">${Object.entries(THEMES).map(([k, t]) => `<button class="sw" data-theme-pick="${k}" aria-pressed="${settings.theme === k}"><span style="background:${t.accent}">${settings.theme === k ? ICON.check : ''}</span>${t.name}</button>`).join('')}</div>
      </div>
      <div class="field"><span class="lbl">화면 밝기</span>
        <div class="pills" id="s-mode">${modes.map(([k, l]) => `<button class="pill" data-mode="${k}" aria-pressed="${settings.mode === k}">${l}</button>`).join('')}</div>
      </div>
      <div class="field"><span class="lbl">기념일</span><div><button class="text-btn" id="s-anniv">기념일 추가·수정</button></div></div>
      <div class="field"><span class="lbl">도구</span>
        <div><button class="text-btn" id="s-bulk">여러 일정 붙여넣기 (카톡·학사일정)</button></div>
        <div><button class="text-btn" id="s-free">빈 시간 찾기</button></div>
        <div><button class="text-btn" id="s-vax">예방접종·영유아검진 일정 만들기</button></div>
        <div><button class="text-btn" id="s-csv">일정 백업 파일 받기 (엑셀용 CSV)</button></div>
      </div>
      <div class="field"><span class="lbl">홈 화면에 앱처럼 추가</span><div class="hint" style="margin:0">크롬 오른쪽 위 ⋮ 메뉴 › '홈 화면에 추가'를 누르면 바탕화면에서 바로 열려요.</div></div>
      <div class="field"><span class="lbl">글자 크기</span><div class="pills" id="s-fs">${FONTS.map(([v, l]) => `<button class="pill" data-fs="${v}" aria-pressed="${settings.fs === v}">${l}</button>`).join('')}</div></div>
      <div class="field"><span class="lbl">이 폰을 쓰는 사람 (일정 '확인했어요' 표시에 쓰여요)</span><div class="pills" id="s-me">${['', '엄마', '아빠'].map(v => `<button class="pill" data-me="${v}" aria-pressed="${settings.me === v}">${v || '선택 안 함'}</button>`).join('')}</div></div>
      <div class="field"><span class="lbl">기본 알림 (이 폰에서 새로 등록하는 일정에 적용)</span>
        <label class="check"><input type="checkbox" id="s-eve" ${settings.eveOn ? 'checked' : ''}>전날 알림</label>
        <input type="time" id="s-evetime" value="${settings.eveTime}" aria-label="전날 알림 시간" style="height:46px;padding:0 12px;border-radius:12px;border:1px solid var(--input-line);background:var(--card);font-size:15px">
        <label class="check"><input type="checkbox" id="s-before" ${settings.beforeOn ? 'checked' : ''}>일정 30분 전 알림</label>
      </div>
      <div class="field"><span class="lbl">자주 쓰는 일정 (이 폰에 저장돼요)</span><div id="s-tpls"></div></div>
      <div class="note">알림은 각자의 구글 캘린더 앱으로 와요. 배우자가 등록한 일정의 알림은 구글 캘린더 앱 › 설정 › 각 캘린더(우리·첫째·둘째) › 기본 알림에서 정할 수 있어요.<br>아이 이름은 구글 캘린더에서 캘린더 이름을 바꾸면 여기에도 반영돼요.</div>
      <div class="actions"><button class="ghost" id="logout">연결 해제</button><button class="primary" id="s-save">저장</button></div>
    </div></div>`;
    const $ = id => document.getElementById(id);
    $('scrim').onclick = (e) => { if (e.target.id === 'scrim') closeSheet(); };
    $('s-theme').onclick = (e) => {
      const b = e.target.closest('[data-theme-pick]'); if (!b) return;
      store.set('theme', b.dataset.themePick); applyTheme();
      $('s-theme').querySelectorAll('[data-theme-pick]').forEach(x => { const on = x === b; x.setAttribute('aria-pressed', String(on)); x.firstElementChild.innerHTML = on ? ICON.check : ''; });
    };
    $('s-mode').onclick = (e) => {
      const b = e.target.closest('[data-mode]'); if (!b) return;
      store.set('mode', b.dataset.mode); applyTheme();
      $('s-mode').querySelectorAll('[data-mode]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    };
    $('s-anniv').onclick = openAnniv;
    $('s-bulk').onclick = openBulk; $('s-free').onclick = openFree; $('s-vax').onclick = openVax; $('s-csv').onclick = exportCsv;
    $('s-fs').onclick = (e) => { const b = e.target.closest('[data-fs]'); if (!b) return; store.set('fs', b.dataset.fs); applyFont(); $('s-fs').querySelectorAll('[data-fs]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); };
    $('s-me').onclick = (e) => { const b = e.target.closest('[data-me]'); if (!b) return; store.set('me', b.dataset.me); $('s-me').querySelectorAll('[data-me]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); };
    const drawTpls = () => {
      const a = tpls();
      $('s-tpls').innerHTML = a.length
        ? a.map((t, i) => `<div class="trow"><span>★ ${esc(t.t)}</span><button data-del="${i}" aria-label="${esc(t.t)} 삭제">삭제</button></div>`).join('')
        : '<div class="empty">일정 등록 화면에서 ★ 버튼으로 저장하면 여기에 모여요</div>';
      $('s-tpls').querySelectorAll('[data-del]').forEach(b => b.onclick = () => { const x = tpls(); x.splice(+b.dataset.del, 1); setTpls(x); drawTpls(); });
    };
    drawTpls();
    $('s-save').onclick = () => {
      store.set('eveOn', $('s-eve').checked ? '1' : '0');
      store.set('eveTime', $('s-evetime').value || '21:00');
      store.set('beforeOn', $('s-before').checked ? '1' : '0');
      closeSheet(); toast('설정을 저장했어요');
    };
    $('logout').onclick = () => {
      if (state.token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(state.token, () => {});
      ['token', 'tokenExp', 'signedIn', 'email'].forEach(k => store.del(k));
      state.token = null; closeSheet(); renderLogin();
    };
  }

  // 돌아오면, 그리고 1분마다 새로 읽기 (배우자가 추가한 일정 반영)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && store.get('signedIn') && (!state.token || state.tokenExp - Date.now() < 300000)) silentToken();
    if (document.visibilityState === 'visible' && state.token && !sheetRoot.innerHTML && Date.now() - state.loadedAt > 30000) { if (state.tab === 'shop') loadShop().then(render).catch(() => {}); else loadRange(); }
  });
  setInterval(() => {
    if (document.visibilityState !== 'visible' || !state.token || sheetRoot.innerHTML) return;
    if (state.tab === 'shop') { if (document.activeElement && document.activeElement.id === 'shop-in') return; loadShop().then(render).catch(() => {}); }
    else loadRange();
  }, 60000);
  // 만료 5분 전부터 조용히 갱신 시도 (앱을 보고 있을 때만)
  setInterval(() => { if (document.visibilityState === 'visible' && state.token && state.tokenExp - Date.now() < 300000) silentToken(); }, 30000);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheetRoot.innerHTML) closeSheet(); });

  // 새 버전이 올라오면 저절로 새로고침 (폰 브라우저의 옛 화면 캐시 방지)
  const APP_VERSION = 14;
  async function checkVersion() {
    try {
      const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
      const { v } = await r.json();
      if (v > APP_VERSION && !sheetRoot.innerHTML) location.replace(location.pathname + '?v=' + v);
    } catch {}
  }
  checkVersion();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkVersion(); });

  initAuth();
})();
