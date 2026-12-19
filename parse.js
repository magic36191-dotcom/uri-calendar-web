// 한국어 한 줄 일정 해석기
// 예: "다음 주 화요일 4시 둘째 소아과 엄마가" → 날짜, 시간, 캘린더, 담당, 제목
(function (root) {
  const WEEKDAYS = { '월': 0, '화': 1, '수': 2, '목': 3, '금': 4, '토': 5, '일': 6 };

  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function mondayOf(d) { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }

  /**
   * @param {string} text  사용자가 말하거나 쓴 한 줄
   * @param {Date} now     기준 시각
   * @param {string[]} calNames  캘린더 이름들 (예: ['우리','첫째','둘째'])
   */
  function parseKo(text, now = new Date(), calNames = []) {
    let s = ' ' + String(text || '').replace(/\s+/g, ' ').trim() + ' ';
    const out = { title: '', date: null, allDay: true, start: null, end: null, calName: null, owner: null };
    const cut = (re) => { const m = s.match(re); if (m) s = s.replace(m[0], ' '); return m; };
    const today = startOfDay(now);

    // ----- 담당 -----
    let m = cut(/\s(엄마|아빠)\s*(?:가|이|랑|담당|께서)?(?=\s)/);
    if (m) out.owner = m[1];
    else if ((m = cut(/\s(?:둘이\s*)?(?:같이|함께|다\s*같이)(?=\s)/))) out.owner = '같이';
    s = s.replace(/\s담당\s/g, ' ');

    // ----- 캘린더 -----
    const names = [...calNames].sort((a, b) => b.length - a.length);
    for (const n of names) {
      const re = new RegExp('\\s' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*(?:의|이|가|는|도)?(?=\\s)');
      if (re.test(s)) { out.calName = n; s = s.replace(re, ' '); break; }
    }

    // ----- 날짜 -----
    if ((m = cut(/(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?/))) {
      out.date = new Date(+m[1], +m[2] - 1, +m[3]);
    } else if ((m = cut(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/)) || (m = cut(/\s(\d{1,2})\/(\d{1,2})(?=\s)/))) {
      let d = new Date(today.getFullYear(), +m[1] - 1, +m[2]);
      if (d < addDays(today, -30)) d = new Date(today.getFullYear() + 1, +m[1] - 1, +m[2]);
      out.date = d;
    } else if ((m = cut(/(오늘|내일|낼|모레|글피)/))) {
      out.date = addDays(today, { '오늘': 0, '내일': 1, '낼': 1, '모레': 2, '글피': 3 }[m[1]]);
    } else if ((m = cut(/(이번\s*주|담\s*주|다음\s*주|다다음\s*주)?\s*([월화수목금토일])\s*요일/))) {
      const idx = WEEKDAYS[m[2]];
      const which = (m[1] || '').replace(/\s/g, '');
      if (which) {
        const offset = which === '이번주' ? 0 : which === '다다음주' ? 14 : 7;
        out.date = addDays(mondayOf(today), offset + idx);
      } else {
        const todayIdx = (today.getDay() + 6) % 7;
        out.date = addDays(today, (idx - todayIdx + 7) % 7);
        out._bareWeekday = true;
      }
    } else if ((m = cut(/\s(\d{1,2})\s*일(?=\s|에)/))) {
      let d = new Date(today.getFullYear(), today.getMonth(), +m[1]);
      if (d < today) d = new Date(today.getFullYear(), today.getMonth() + 1, +m[1]);
      out.date = d;
    }

    // ----- 시간 -----
    const times = [];
    const timeRe = /(오전|오후|아침|낮|저녁|밤|새벽)?\s*(\d{1,2})\s*(?::\s*(\d{2})|시\s*(?:(반)|(\d{1,2})\s*분)?)/g;
    let period = null, tm;
    while ((tm = timeRe.exec(s)) !== null) {
      const raw = tm[0];
      if (!/시|:/.test(raw)) continue;
      const p = tm[1] || period;
      let h = +tm[2];
      const min = tm[3] ? +tm[3] : tm[4] ? 30 : tm[5] ? +tm[5] : 0;
      if (h > 24 || min > 59) continue;
      if (p === '오후' || p === '저녁' || p === '밤') { if (h < 12) h += 12; }
      else if (p === '낮') { if (h < 6) h += 12; }
      else if (p === '오전' || p === '아침' || p === '새벽') { if (h === 12) h = 0; }
      else if (!tm[3] && h >= 1 && h <= 7) h += 12;   // "3시" → 오후 3시
      if (tm[1]) period = tm[1];
      times.push({ h: h % 24, m: min, raw });
      if (times.length === 2) break;
    }
    if (!times.length) {
      if ((m = s.match(/정오/))) times.push({ h: 12, m: 0, raw: m[0] });
    }
    if (times.length) {
      out.allDay = false;
      out.start = { h: times[0].h, m: times[0].m };
      if (times[1]) out.end = { h: times[1].h, m: times[1].m };
      times.forEach(t => { s = s.replace(t.raw, ' '); });
    }
    if (!out.date) out.date = today;
    // "토요일 10시"를 토요일 밤에 말하면 다음 주 토요일로
    if (out._bareWeekday && out.start && +out.date === +today &&
        (out.start.h * 60 + out.start.m) <= (now.getHours() * 60 + now.getMinutes())) out.date = addDays(today, 7);
    delete out._bareWeekday;

    // ----- 제목 -----
    s = s
      .replace(/(부터|까지|~|-)/g, ' ')
      .replace(/\s(일정|약속)?\s*(추가|등록|넣어|잡아)\s*(줘|주세요|해줘|해 줘|해주세요|해)?/g, ' ')
      .replace(/\s(해줘|해 줘|해주세요|넣어줘|잡아줘|부탁해)(?=\s)/g, ' ')
      .replace(/\s(에|에서|으로|로|에는|은|는|을|를)(?=\s)/g, ' ')
      .replace(/\s+/g, ' ').trim()
      .replace(/^(에|에서|은|는|을|를)\s+/, '');
    out.title = s;
    return out;
  }

  root.parseKo = parseKo;
  if (typeof module !== 'undefined') module.exports = { parseKo };
})(typeof window !== 'undefined' ? window : globalThis);
