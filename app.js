(() => {
  // ================= 기본 설정 =================
  const KINDS = [
    { key: 'us',   name: '우리', color: '#2563EB' },
    { key: 'kid1', name: '첫째', color: '#EA580C' },
    { key: 'kid2', name: '둘째', color: '#0F766E' },
  ];
  const OWNERS = ['엄마', '아빠', '같이'];
  const SCOPES = 'https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events';
  const API = 'https://www.googleapis.com/calendar/v3';
  const HOLIDAY_CAL = 'ko.south_korea#holiday@group.v.calendar.google.com';
  const OWNER_RE = /\[\s*담당\s*:\s*(엄마|아빠|같이)\s*\]/;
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
  };

  const state = {
    token: null, tokenExp: 0, tokenClient: null,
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
    const a = state.anchor;
    if (state.view === 'week') { const s = mondayOf(a); return [s, addDays(s, 7)]; }
    if (state.view === 'month') { const s = sundayOf(new Date(a.getFullYear(), a.getMonth(), 1)); return [s, addDays(s, 42)]; }
    return [new Date(a.getFullYear(), 0, 1), new Date(a.getFullYear() + 1, 0, 1)];
  }

  let toastTimer;
  function toast(msg) { const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2400); }
  const ICON = {
    left: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
    right: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
    refresh: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
    gear: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    search: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
    mic: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
    plus: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  };

  // ================= 구글 로그인 =================
  function initAuth() {
    if (!window.google?.accounts?.oauth2) { setTimeout(initAuth, 200); return; }
    state.tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: window.CONFIG.clientId,
      scope: SCOPES,
      callback: onToken,
      error_callback: (e) => { if (e?.type !== 'popup_closed') console.warn(e); renderLogin(); },
    });
    const saved = Number(store.get('tokenExp') || 0);
    if (store.get('token') && saved > Date.now()) onToken({ access_token: store.get('token'), expires_at: saved });
    else renderLogin();
  }
  function requestToken() {
    state.tokenClient.requestAccessToken({ prompt: store.get('signedIn') ? '' : 'consent', login_hint: store.get('email') || undefined });
  }
  async function onToken(resp) {
    if (resp.error) { renderLogin(); return; }
    state.token = resp.access_token;
    state.tokenExp = resp.expires_at || Date.now() + (Number(resp.expires_in || 3600) - 60) * 1000;
    store.set('signedIn', '1'); store.set('token', state.token); store.set('tokenExp', String(state.tokenExp));
    try { await loadCalendars(); } catch (e) { if (e.message !== 'reauth') renderMessage('캘린더를 불러오지 못했어요', e.message); return; }
    await loadRange();
  }
  function expire() { state.token = null; store.del('token'); store.del('tokenExp'); closeSheet(); renderLogin(); }
  async function api(path, { params, method = 'GET', body } = {}) {
    if (!state.token || Date.now() > state.tokenExp) { expire(); throw new Error('reauth'); }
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
  }
  function toEvent(e, cal) {
    const allDay = !!e.start?.date;
    const start = allDay ? fromYmd(e.start.date) : new Date(e.start.dateTime);
    const end = allDay ? fromYmd(e.end.date) : new Date(e.end?.dateTime || e.start.dateTime);
    const desc = plainText(e.description);
    const m = desc.match(OWNER_RE);
    return {
      id: e.id, title: e.summary || '(제목 없음)', start, end, allDay, cal,
      owner: m ? m[1] : null, memo: desc.replace(OWNER_RE, '').trim(),
      location: e.location || '', recurring: !!e.recurringEventId,
    };
  }
  function eventsOn(day) {
    const s = startOfDay(day), e = addDays(s, 1);
    return state.events.filter(ev => ev.start < e && (ev.end > s || (+ev.end === +ev.start && sameDay(ev.start, s))));
  }

  // ================= 화면 =================
  function renderMessage(title, body) { app.innerHTML = `<div class="center"><h1>${esc(title)}</h1><p>${esc(body)}</p></div>`; }
  function renderLogin() {
    const again = !!store.get('signedIn');
    app.innerHTML = `<div class="center">
      <img src="icon-192.png" width="72" height="72" alt="" style="border-radius:18px">
      <h1>우리집 캘린더</h1>
      <p>${again ? '보안을 위해 1시간마다 한 번 눌러 다시 연결해요.<br>' : ''}구글 계정으로 로그인하면 공유 캘린더<br>'우리 · 첫째 · 둘째' 일정을 보여드려요.</p>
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

  function render() {
    if (!state.token) return;
    const h = headerTitle();
    const missing = KINDS.filter(k => !state.calendars.some(c => c.key === k.key));
    let html = `<header>
      <div class="t"><div class="range">${esc(h.range)}</div><h1>${esc(h.title)}</h1></div>
      <button class="icon-btn" id="search" aria-label="일정 검색">${ICON.search}</button>
      <button class="icon-btn" id="reload" aria-label="새로고침">${ICON.refresh}</button>
      <button class="icon-btn" id="settings" aria-label="설정">${ICON.gear}</button>
      <button class="icon-btn" id="prev" aria-label="이전">${ICON.left}</button>
      <button class="icon-btn" id="next" aria-label="다음">${ICON.right}</button>
    </header>
    <div class="toolbar">
      <div class="seg" role="group" aria-label="보기">
        ${[['week', '주'], ['month', '월'], ['year', '년']].map(([v, l]) => `<button data-view="${v}" aria-pressed="${state.view === v}">${l}</button>`).join('')}
      </div>
      ${h.isNow ? '' : '<button class="text-btn" id="today">오늘</button>'}
      <div class="legend">${state.calendars.map(c => `<span><i class="dot" style="background:${c.color}"></i>${esc(c.label)}</span>`).join('')}</div>
    </div>`;
    if (missing.length) html += `<div class="banner warn">구글 캘린더에서 ${missing.map(k => `'${k.name}'`).join(', ')} 캘린더를 찾지 못했어요. 공유 초대를 수락했는지 확인해 주세요.</div>`;
    if (state.error) html += `<div class="banner err">${esc(state.error)}</div>`;
    html += `<div class="${state.loading ? 'loading' : ''}">` +
      (state.view === 'week' ? renderWeek() : state.view === 'month' ? renderMonth() : renderYear()) + '</div>';
    html += `<div class="fabs">
      <button class="fab white" id="mic" aria-label="말로 일정 등록">${ICON.mic}</button>
      <button class="fab blue" id="add" aria-label="일정 등록">${ICON.plus}</button>
    </div>`;
    app.innerHTML = html;
    bindMain();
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
        <span class="meta" style="display:block">${time} · ${esc(ev.cal.label)}${ev.location ? ' · ' + esc(ev.location) : ''}</span>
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
      const segs = state.events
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
    state.events.forEach(e => {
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
    on('reload', () => loadRange());
    on('settings', openSettings);
    on('search', openSearch);
    on('add', () => openEditor(null, { day: state.view === 'month' ? state.selDay : null }));
    on('mic', () => openEditor(null, { day: state.view === 'month' ? state.selDay : null, listen: true }));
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
      const ev = state.events.find(e => e.id === id && e.cal.key === key);
      if (ev) openEditor(ev);
    });
  }

  // ================= 등록 / 수정 시트 =================
  let recog = null;
  function closeSheet() { if (recog) { try { recog.abort(); } catch {} recog = null; } sheetRoot.innerHTML = ''; }

  function openEditor(ev, opts = {}) {
    const isNew = !ev;
    const baseDay = opts.day || startOfDay(new Date());
    const f = ev ? {
      title: ev.title, date: ymd(ev.start), endDate: ev.allDay ? ymd(lastDay(ev)) : ymd(ev.end), allDay: ev.allDay,
      start: ev.allDay ? '10:00' : hm(ev.start), end: ev.allDay ? '11:00' : hm(ev.end),
      cal: ev.cal.key, owner: ev.owner, memo: ev.memo, location: ev.location,
    } : { title: '', date: ymd(baseDay), endDate: ymd(baseDay), allDay: true, start: '10:00', end: '11:00', cal: state.calendars[0]?.key || 'us', owner: null, memo: '', location: '' };
    let titleTouched = false;

    sheetRoot.innerHTML = `<div class="scrim" id="scrim">
      <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
        <div class="grip"></div>
        <h2 id="sheet-title">${isNew ? '일정 등록' : '일정 수정'}</h2>
        ${isNew ? `<div class="quick">
          <input id="q" type="text" placeholder="예: 다음 주 화요일 4시 둘째 소아과 엄마가" aria-label="한 줄로 입력하거나 말하기" autocomplete="off">
          <button class="mic" id="micbtn" aria-label="말하기">${ICON.mic}</button>
        </div>
        <div class="hint" id="hint">한 줄로 쓰거나 마이크를 누르고 말하면 아래 칸이 자동으로 채워져요.</div>` : ''}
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
        ${isNew ? `<div class="note" id="remind-note"></div>` : ''}
        <div class="actions">
          ${isNew ? '' : '<button class="danger" id="del">삭제</button>'}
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
      let startDt;
      if (allDay) {
        startDt = fromYmd(date);
        body.start = { date }; body.end = { date: ymd(addDays(fromYmd(endDate), 1)) };
      } else {
        const st = $('f-start').value || '10:00'; let en = $('f-end').value || st;
        startDt = new Date(`${date}T${st}:00`);
        let endDt = new Date(`${endDate}T${en}:00`);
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
        toast('삭제했어요'); closeSheet(); loadRange();
      } catch (e) { if (e.message !== 'reauth') toast(e.message); }
    };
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
    sheetRoot.innerHTML = `<div class="scrim" id="scrim"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="set-title">
      <div class="grip"></div>
      <h2 id="set-title">설정</h2>
      <div class="field"><span class="lbl">기본 알림 (이 폰에서 새로 등록하는 일정에 적용)</span>
        <label class="check"><input type="checkbox" id="s-eve" ${settings.eveOn ? 'checked' : ''}>전날 알림</label>
        <input type="time" id="s-evetime" value="${settings.eveTime}" aria-label="전날 알림 시간" style="height:46px;padding:0 12px;border-radius:10px;border:1px solid #D6D6D1;font-size:15px">
        <label class="check"><input type="checkbox" id="s-before" ${settings.beforeOn ? 'checked' : ''}>일정 30분 전 알림</label>
      </div>
      <div class="note">알림은 각자의 구글 캘린더 앱으로 와요. 배우자가 등록한 일정의 알림은 구글 캘린더 앱 › 설정 › 각 캘린더(우리·첫째·둘째) › 기본 알림에서 정할 수 있어요.<br>아이 이름은 구글 캘린더에서 캘린더 이름을 바꾸면 여기에도 반영돼요.</div>
      <div class="actions"><button class="ghost" id="logout">연결 해제</button><button class="primary" id="s-save">저장</button></div>
    </div></div>`;
    const $ = id => document.getElementById(id);
    $('scrim').onclick = (e) => { if (e.target.id === 'scrim') closeSheet(); };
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
    if (document.visibilityState === 'visible' && state.token && !sheetRoot.innerHTML && Date.now() - state.loadedAt > 30000) loadRange();
  });
  setInterval(() => { if (document.visibilityState === 'visible' && state.token && !sheetRoot.innerHTML) loadRange(); }, 60000);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheetRoot.innerHTML) closeSheet(); });

  // 새 버전이 올라오면 저절로 새로고침 (폰 브라우저의 옛 화면 캐시 방지)
  const APP_VERSION = 5;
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
