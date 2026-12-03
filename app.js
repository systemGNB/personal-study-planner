/*
 * Тренажёр аналитика — офлайн PWA.
 * Всё содержимое — в data/ (см. docs/CONTENT.md): manifest.json перечисляет наборы вопросов,
 * темы, настройки, план недель и список изменений. Код менять не нужно, чтобы добавить вопросы или тему.
 * Новый формат вопроса = новая запись в TYPES (раздел «Типы вопросов»).
 * Прогресс — в localStorage телефона.
 */
(function () {
  'use strict';

  // =====================================================================
  // Константы интерфейса
  // =====================================================================
  var KEY = 'analyst-trainer.v1';
  var MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  var MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  var WD = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
  var WD_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  var STYLE_PILL = { lav: 'var(--lav)', red: 'var(--red)', peri: 'var(--peri)', pink: 'var(--pink)', ink: 'var(--pill-ink)', outline: 'var(--pill-outline)' };
  var SKINS = [['accent', 'Акцент'], ['bright', 'Яркое'], ['paper', 'Бумага'], ['sage', 'Шалфей'], ['sky', 'Небо']];

  var ACH = [
    { id: 'first', ic: '●', t: 'Первый раунд', d: 'Пройти один раунд' },
    { id: 'streak3', ic: '✦', t: 'Серия 3 дня', d: '3 дня подряд с раундом' },
    { id: 'streak7', ic: '✦', t: 'Серия 7 дней', d: '7 дней подряд с раундом' },
    { id: 'streak30', ic: '✦', t: 'Серия 30 дней', d: '30 дней подряд с раундом' },
    { id: 'perfect1', ic: '★', t: 'Раунд без ошибок', d: '10 из 10 верно' },
    { id: 'perfect5', ic: '★', t: '5 раундов без ошибок', d: 'Пять раундов 10 из 10' },
    { id: 'answers100', ic: '◆', t: '100 ответов', d: 'Ответить на 100 вопросов' },
    { id: 'answers500', ic: '◆', t: '500 ответов', d: 'Ответить на 500 вопросов' },
    { id: 'detective', ic: '⌕', t: 'Детектив SQL', d: 'Найти 10 ошибок в запросах' },
    { id: 'fixer', ic: '↺', t: 'Работа над ошибками', d: 'Пройти 5 раундов по слабым местам' },
    { id: 'metricsAll', ic: '▲', t: 'Все метрики', d: 'Выучить все продуктовые и маркетинговые метрики' }
  ];

  // =====================================================================
  // Данные (загружаются из data/)
  // =====================================================================
  var CFG = {
    roundSize: 10, dailyNewDefault: 10, intervals: [0, 3, 7, 14, 30, 60, 90], learnedBox: 2,
    xp: { r: 10, p: 5, w: 2 }, levels: [[0, 'Стажёр']]
  };
  var VERSION = '', TOPICS = [], TOPIC = {}, QS = [], BY_ID = {}, WEEKS = [], CHANGES = [], CONCEPTS = {}, READING = [];

  // =====================================================================
  // Хранилище прогресса
  // =====================================================================
  var mem = null;
  function load() {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { s = mem; }
    s = s || {};
    s.q = s.q || {}; s.log = s.log || []; s.days = s.days || {}; s.xp = s.xp || 0;
    s.perfect = s.perfect || 0; s.found = s.found || 0; s.weakRounds = s.weakRounds || 0;
    s.ach = s.ach || {}; s.week = s.week || {}; s.notes = s.notes || {};
    s.settings = s.settings || {}; s.bank = s.bank || { count: 0, version: '' };
    return s;
  }
  function save() { mem = S; try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* без localStorage работаем в памяти */ } pushSnap(); }

  // Снимок для уведомлений: service worker не видит localStorage, поэтому кладём короткую сводку в Cache Storage
  var snapT = null;
  function pushSnap() {
    clearTimeout(snapT);
    snapT = setTimeout(function () {
      if (!QS.length || !window.caches) return;
      try {
        var left = dayLeft().length, due = left, nl = left;
        var sk = streak(), act = !!(S.days[today()] && S.days[today()].rounds);
        var snap = { day: today(), done: due + nl === 0, due: due, 'new': nl, streak: sk, streakTomorrow: act ? sk : 0, terms: pushTerms('term'), excel: pushTerms('excel') };
        caches.open('trainer-state').then(function (c) {
          return c.put('state.json', new Response(JSON.stringify(snap), { headers: { 'Content-Type': 'application/json' } }));
        }).catch(function () {});
      } catch (e) { /* не критично */ }
    }, 300);
  }

  // Понятия для текста уведомлений: ещё не выученные, сначала из «Работы над ошибками», затем темы недели, затем всё остальное
  function pushTerms(kind) {
    var topics = kind === 'excel' ? ['excel'] : ['metrics', 'marketing', 'stats', 'cases'], out = [], seen = {};
    var ws = weekScope(), rest = QS.filter(function (q) { return !isLearned(q.id); });
    var order = fixList().concat(rest.filter(function (q) { return ws && inScope(q, ws); }), shuffle(rest));
    order.forEach(function (q) {
      if (out.length >= 12 || topics.indexOf(q.topic) < 0 || isLearned(q.id)) return;
      var t = String(q.t || '').split(' — ')[0].trim();
      if (kind === 'excel') { if (!/^[А-ЯЁA-Z.]{2,}$/.test(t)) return; }
      else {
        if (t.length > 28 || /[?«»:≠]| vs /.test(t) || /^(Почему|Связь|Как|Сколько|Что|Это|Какой|Какая|Где|Когда)(\s|$)/i.test(t)) return;
        if (/^[А-ЯЁA-Z][а-яёa-z]/.test(t)) t = t.charAt(0).toLowerCase() + t.slice(1); // «медиана», но DAU и CTR как есть
      }
      if (!seen[t]) { seen[t] = 1; out.push(t); }
    });
    return out;
  }

  // =====================================================================
  // Push-уведомления (отправляет GitHub Actions, см. docs/PUSH.md)
  // =====================================================================
  var PUSH = { sub: null, checked: false };
  function pushSupported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
  function pushCfg() { return CFG.push || {}; }
  function b64u(str) {
    var p = '='.repeat((4 - str.length % 4) % 4), raw = atob((str + p).replace(/-/g, '+').replace(/_/g, '/')), a = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) a[i] = raw.charCodeAt(i); return a;
  }
  function pushRefresh() {
    if (!pushSupported()) { PUSH.checked = true; return Promise.resolve(); }
    return navigator.serviceWorker.ready.then(function (r) { return r.pushManager.getSubscription(); })
      .then(function (s) { PUSH.sub = s; PUSH.checked = true; }).catch(function () { PUSH.checked = true; });
  }
  function pushCardHtml() {
    var times = (pushCfg().times || []).join(', ');
    var h = '<h3>Уведомления</h3>';
    if (!pushSupported()) return h + '<p class="small muted">Работают в установленном приложении на Android. Открой Study Planner с главного экрана.</p>';
    if (Notification.permission === 'denied') return h + '<p class="small muted">Уведомления запрещены. Разреши их для Study Planner: настройки Android → Приложения → Study Planner → Уведомления.</p>';
    if (!PUSH.checked) return h + '<p class="small muted">Проверяю…</p>';
    if (!PUSH.sub) return h + '<p class="small muted">Напоминания в ' + esc(times) + ' — с понятиями, которые ты ещё не выучила. Если раунд дня уже сделан — «на сегодня всё».</p><button class="btn full mt" data-act="pushon">Включить уведомления</button>';
    var key = JSON.stringify(PUSH.sub);
    return h + '<p class="small muted">Включены на этом телефоне: ' + esc(times) + '.</p>' +
      '<p class="small mt">Чтобы они приходили, ключ телефона один раз добавляется в GitHub (секрет PUSH_SUBSCRIPTION).</p>' +
      '<div class="actions"><button class="btn full" data-act="pushcopy">Скопировать ключ телефона</button>' +
      '<button class="btn ghost full" data-act="pushtest">Проверить уведомление</button>' +
      '<button class="btn ghost full" data-act="pushoff">Выключить</button></div>' +
      '<textarea id="pushKey" class="report mt" rows="3" readonly hidden>' + esc(key) + '</textarea>';
  }
  function pushCardUpdate() { var c = $('#pushCard'); if (c) c.innerHTML = pushCardHtml(); }
  function copyText(txt, ta) {
    function fallback() { if (ta) { ta.hidden = false; ta.removeAttribute('readonly'); ta.focus(); ta.select(); try { document.execCommand('copy'); toast('Скопировано'); } catch (e) { toast('Выдели текст и скопируй вручную'); } ta.setAttribute('readonly', ''); } }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(function () { toast('Скопировано'); }, fallback); else fallback();
  }
  var S = load();
  function applySkin() {
    var k = S.settings.skin || 'accent', root = document.documentElement;
    if (!SKINS.some(function (x) { return x[0] === k; })) k = 'accent';
    if (k === 'bright') root.removeAttribute('data-skin'); else root.setAttribute('data-skin', k);
    var bg = getComputedStyle(root).getPropertyValue('--bg').trim();
    Array.prototype.forEach.call(document.querySelectorAll('meta[name=theme-color]'), function (m) { m.setAttribute('content', k === 'bright' ? m.getAttribute('data-c') : bg); });
  }
  applySkin();

  // =====================================================================
  // Даты и утилиты
  // =====================================================================
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parse(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function today() { return iso(new Date()); }
  function addDays(s, n) { var d = parse(s); d.setDate(d.getDate() + n); return iso(d); }
  function monday(s) { var d = parse(s); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return iso(d); }
  function human(s) { var d = parse(s); return d.getDate() + ' ' + MONTHS[d.getMonth()]; }
  function shortD(s) { var d = parse(s); return d.getDate() + ' ' + MONTHS_SHORT[d.getMonth()]; }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmt(text) { return esc(text).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\n/g, '<br>'); }
  function $(sel) { return document.querySelector(sel); }
  function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function plural(n, one, few, many) { var a = n % 10, b = n % 100; if (a === 1 && b !== 11) return one; if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return few; return many; }
  function pct(a, b) { return b ? Math.round(a / b * 100) : 0; }
  function toast(msg) { var t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(function () { t.hidden = true; }, 2800); }

  // автопроверка: регистр, пробелы, кавычки, $, «,»/«;»/«.» не важны
  function norm(s) {
    return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[«»“”„]/g, '"').replace(/[\s ]+/g, '')
      .replace(/^=/, '').replace(/×/g, '*').replace(/\$/g, '');
  }
  function variants(s) { var n = norm(s); return [n, n.replace(/,/g, ';'), n.replace(/,/g, '.')]; }
  function autoMatch(input, accept) {
    var vi = variants(input);
    return (accept || []).some(function (a) { var va = variants(a); return vi.some(function (x) { return va.indexOf(x) >= 0; }); });
  }

  // =====================================================================
  // Загрузка данных по манифесту
  // =====================================================================
  function fetchJSON(url) { return fetch(url, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); }); }
  function opt(url) { return url ? fetchJSON('data/' + url).catch(function () { return null; }) : Promise.resolve(null); }

  function loadData() {
    return fetchJSON('data/manifest.json').then(function (m) {
      return Promise.all([opt(m.config), opt(m.topics), opt(m.weeks), opt(m.changelog), opt(m.concepts), opt(m.reading)].concat((m.packs || []).map(opt)))
        .then(function (r) {
          if (r[0]) for (var k in r[0]) CFG[k] = r[0][k];
          if (r[1]) { TOPICS = r[1].topics || []; TOPIC = {}; TOPICS.forEach(function (t) { TOPIC[t.id] = t; }); }
          if (r[2]) WEEKS = r[2].weeks || [];
          if (r[3]) CHANGES = r[3].entries || [];
          if (r[4]) CONCEPTS = r[4].concepts || {};
          if (r[5]) READING = r[5].items || [];
          var qs = [], seen = {};
          r.slice(6).forEach(function (p) {
            if (!p) return;
            (p.questions || []).forEach(function (q) {
              if (!q || !q.id || seen[q.id] || !TYPES[q.type] || !TOPIC[q.topic]) return; // незнакомое пропускаем, а не падаем
              q.pack = p.pack; seen[q.id] = 1; qs.push(q);
            });
          });
          QS = qs; BY_ID = {}; QS.forEach(function (q) { BY_ID[q.id] = q; });
          VERSION = m.version || '';
          migrateIntervals();
          var n = QS.length;
          if (S.bank.count && n > S.bank.count) setTimeout(function () { toast('Новые вопросы: +' + (n - S.bank.count)); }, 500);
          else if (S.bank.version && VERSION && VERSION !== S.bank.version) setTimeout(function () { toast('Приложение обновлено — смотри «Что нового» в «Прогрессе»'); }, 500);
          S.bank = { count: n, version: VERSION, checked: today(), seen: S.bank.seen || '' }; save();
        });
    });
  }

  // =====================================================================
  // Интервальные повторения
  // =====================================================================
  function st(id) { return S.q[id]; }
  function isLearned(id) { var s = st(id); return !!(s && s.box >= CFG.learnedBox); }
  function inScope(q, f) {
    if (!f) return true;
    if (f.topic && q.topic !== f.topic) return false;
    if (f.tag && (q.tags || []).indexOf(f.tag) < 0) return false;
    if (f.idset && !f.idset[q.id]) return false;
    return true;
  }
  // темы недели: блоки вопросов из data/weeks.json → focus
  function setOf(ids) { var o = {}; (ids || []).forEach(function (i) { o[i] = 1; }); return o; }
  function weekFocus() { var w = currentWeek(); return (w && w.focus) || []; }
  function isCase(q) { return q.topic === 'cases' || q.topic === 'articles'; }      // развёрнутый ответ — отдельно от ежедневного раунда
  function isExtra(q) { return !!(TOPIC[q.topic] && TOPIC[q.topic].extra); }       // дополнительная тема — только по желанию
  function dailyOk(q) { return !isCase(q) && !isExtra(q); }
  function caseScope() {
    var ids = []; weekFocus().forEach(function (b) { b.ids.forEach(function (i) { if (BY_ID[i] && isCase(BY_ID[i])) ids.push(i); }); });
    if (!ids.length) QS.forEach(function (q) { if (isCase(q)) ids.push(q.id); });
    return { idset: setOf(ids), name: 'Кейсы недели' };
  }
  function casesAvailable() { var f = caseScope(); return dueList(f).length + newList(f).length; }
  function dkList() { return QS.filter(function (q) { var s = st(q.id); return s && s.dk > 0 && !isLearned(q.id); }); }
  function markDk(q) { var s = st(q.id); if (!s) return; s.dk = (s.dk || 0) + 1; s.dkAt = today(); save(); }
  function blockScope(b) { return { idset: setOf(b.ids), name: b.name }; }
  function weekScope() { var ids = []; weekFocus().forEach(function (b) { ids = ids.concat(b.ids); }); return ids.length ? { idset: setOf(ids), name: 'Темы недели' } : null; }
  function scopeStats(f) {
    var qs = QS.filter(function (q) { return inScope(q, f); });
    var learned = qs.filter(function (q) { return isLearned(q.id); }).length, seen = qs.filter(function (q) { return st(q.id); }).length;
    var p = qs.length ? learned / qs.length : 0;
    return { total: qs.length, learned: learned, seen: seen, pct: p, lvl: Math.min(5, Math.floor(p * 5 + 1e-9)) };
  }
  function dueList(f) {
    var t = today();
    var n = sessNow();
    return QS.filter(function (q) { var s = st(q.id); return s && s.dn <= n && inScope(q, f); })
      .sort(function (a, b) { return st(a.id).dn - st(b.id).dn; });
  }
  function newList(f) { return QS.filter(function (q) { return !st(q.id) && inScope(q, f); }); }
  function dailyNew() { return S.settings.dailyNew || CFG.dailyNewDefault; }
  function dayRec(d) { d = d || today(); return S.days[d] || (S.days[d] = { rounds: 0, answers: 0, fresh: 0 }); }
  function newLeft() { return Math.max(0, dailyNew() - dayRec().fresh); }

  // ===== Набор дня: по N вопросов из каждой группы (SQL, Excel, метрики, статистика) =====
  // Набор собирается один раз на день занятий и не меняется, пока ты не начнёшь следующий день занятий.
  function perTopic() { return S.settings.perTopic || CFG.dailyPerTopic || 5; }
  function dailyGroups() { return CFG.daily || [{ name: 'Все темы', topics: TOPICS.filter(function (t) { return !t.extra; }).map(function (t) { return t.id; }) }]; }
  function placeRank() {
    if (placeRank.v === VERSION && placeRank.m) return placeRank.m;
    var m = {}; WEEKS.forEach(function (w, wi) { (w.focus || []).forEach(function (b) { (b.ids || []).forEach(function (id) { if (!(id in m)) m[id] = wi; }); }); });
    placeRank.m = m; placeRank.v = VERSION; return m;
  }
  function buildDaySet() {
    var n = sessNow(), per = perTopic(), rank = placeRank(), maxDue = CFG.dailyMaxDue == null ? 3 : CFG.dailyMaxDue;
    var old = S.dayset && S.dayset.sess === n ? S.dayset : null;
    var groups = dailyGroups().map(function (g) {
      var inG = function (q) { return g.topics.indexOf(q.topic) >= 0 && !isExtra(q); };
      var due = dueList().filter(inG);
      // новые: сначала из прошлых и текущей недели, потом будущие недели, потом остальные; внутри — вперемешку
      var fresh = shuffle(QS.filter(function (q) { return inG(q) && !st(q.id); }))
        .sort(function (a, b) { var x = a.id in rank ? rank[a.id] : 99, y = b.id in rank ? rank[b.id] : 99; return x - y; });
      var ids = due.slice(0, maxDue).map(function (q) { return q.id; });
      fresh.forEach(function (q) { if (ids.length < per) ids.push(q.id); });
      due.slice(maxDue).forEach(function (q) { if (ids.length < per) ids.push(q.id); });
      return { name: g.name, ids: ids.slice(0, per) };
    });
    var all = []; groups.forEach(function (g) { all = all.concat(g.ids); });
    var done = {}; if (old) all.forEach(function (id) { if (old.done[id]) done[id] = 1; });
    S.dayset = { sess: n, per: per, ver: VERSION, groups: groups, ids: all, done: done };
    save(); return S.dayset;
  }
  function daySet() {
    if (!QS.length) return { groups: [], ids: [], done: {} };
    var d = S.dayset;
    if (!d || d.sess !== sessNow() || d.per !== perTopic()) return buildDaySet();
    return d;
  }
  function dayLeft() { var d = daySet(); return d.ids.filter(function (id) { return !d.done[id] && BY_ID[id]; }); }
  // для раунда: чередуем группы, чтобы не шло 5 SQL подряд
  function dayLeftMixed() {
    var d = daySet(), lists = d.groups.map(function (g) { return shuffle(g.ids.filter(function (id) { return !d.done[id] && BY_ID[id]; })); }), out = [];
    for (var i = 0; lists.some(function (l) { return l.length; }); i++) lists.forEach(function (l) { if (l.length) out.push(BY_ID[l.shift()]); });
    return out;
  }
  function weakness(q) { var s = st(q.id); if (!s) return 0; var n = s.right + s.wrong + (s.partial || 0); return n ? (s.wrong + 0.5 * (s.partial || 0)) / n : 0; }
  function weakList(f) {
    return QS.filter(function (q) { return weakness(q) > 0 && !isLearned(q.id) && inScope(q, f); }) // выученные выходят из списка
      .sort(function (a, b) { return weakness(b) - weakness(a) || (st(b.id).wrong - st(a.id).wrong); });
  }

  // Последний ответ по каждому вопросу (из журнала)
  function lastMap() { var m = {}; S.log.forEach(function (l) { m[l.id] = l; }); return m; }
  // Дни занятий: день, в который был хотя бы один ответ. Интервалы считаются в них, а не в календарных днях,
  // поэтому пропущенные дни ничего не сдвигают — вопросы ждут следующего входа.
  function sessNow() { var ss = S.sess || { n: 0, last: '' }; return ss.last === today() ? ss.n : ss.n + 1; }
  function sessTouch() { var t = today(); if (!S.sess) S.sess = { n: 0, last: '' }; if (S.sess.last !== t) { S.sess.n++; S.sess.last = t; } return S.sess.n; }
  function sessIndex() { var m = {}, n = 0; S.log.forEach(function (l) { if (!m[l.d]) m[l.d] = ++n; }); return m; }
  // Повторы вне расписания: не берём то, на что верно ответила в последние 3 дня занятий; дальше — что давно не видела
  function restOrder(pool) {
    var m = lastMap(), ix = sessIndex(), from = sessNow() - 2;
    return shuffle(pool).filter(function (q) { var l = m[q.id]; return !(l && l.g === 'r' && ix[l.d] >= from); })
      .sort(function (a, b) { var x = m[a.id] ? m[a.id].d : '', y = m[b.id] ? m[b.id].d : ''; return x < y ? -1 : x > y ? 1 : 0; });
  }
  // Переход на расписание по дням занятий (и интервалы 3–7–14–30…)
  function migrateIntervals() {
    if (S.settings.iv === 4) return;
    var m = lastMap(), ix = sessIndex(), I = CFG.intervals, dates = Object.keys(ix);
    S.sess = { n: dates.length, last: dates.length ? dates[dates.length - 1] : '' };
    Object.keys(S.q).forEach(function (id) {
      var s = S.q[id], l = m[id]; if (!s) return;
      if (!l) { s.dn = sessNow(); return; }
      s.dn = ix[l.d] + (l.g === 'r' ? I[Math.min(Math.max(s.box, 1), I.length - 1)] : 1);
    });
    S.settings.iv = 4; save();
  }

  // Работа над ошибками = «Не помню» + ошибки; сначала «Не помню», затем самые слабые
  function fixList(f) {
    var dk = dkList().filter(function (q) { return inScope(q, f); }).sort(function (a, b) { return st(b.id).dk - st(a.id).dk; });
    var seen = setOf(dk.map(function (q) { return q.id; }));
    return dk.concat(weakList(f).filter(function (q) { return !seen[q.id]; }));
  }

  function grade(q, g, mode) {
    var t = today(), s = st(q.id), isNew = !s, I = CFG.intervals, k = sessTouch();
    if (!s) s = S.q[q.id] = { box: 0, dn: k, right: 0, wrong: 0, partial: 0 };
    var early = (mode === 'free' || mode === 'weak' || mode === 'tag') && s.dn > k; // досрочный повтор не двигает вверх
    if (g === 'r') {
      s.right++;
      if (!early) { s.box = Math.min(s.box + 1, I.length - 1); s.dn = k + I[s.box]; }
      if (s.box >= CFG.learnedBox && !s.learnedAt) s.learnedAt = t;
    } else if (g === 'p') {
      s.partial = (s.partial || 0) + 1;
      if (!early) { s.box = Math.max(s.box, 1); s.dn = k + 1; }
    } else {
      s.wrong++; s.box = 0; s.dn = k + 1;
    }
    var dr = dayRec(); dr.answers++; if (isNew) dr.fresh++;
    if (S.dayset && S.dayset.sess === k && S.dayset.ids.indexOf(q.id) >= 0) S.dayset.done[q.id] = 1;
    S.xp += CFG.xp[g];
    S.log.push({ d: t, id: q.id, g: g });
    if (q.type === 'find' && g !== 'w') S.found++;
    save();
  }

  // =====================================================================
  // Уровни, серии, достижения
  // =====================================================================
  function level(xp) {
    var L = CFG.levels, i = 0; while (i + 1 < L.length && xp >= L[i + 1][0]) i++;
    return { n: i + 1, total: L.length, name: L[i][1], from: L[i][0], to: L[i + 1] ? L[i + 1][0] : null, next: L[i + 1] ? L[i + 1][1] : null };
  }
  function streak() {
    var d = today(), n = 0;
    if (!(S.days[d] && S.days[d].rounds)) d = addDays(d, -1);
    while (S.days[d] && S.days[d].rounds) { n++; d = addDays(d, -1); }
    return n;
  }
  function topicStats(id) {
    var qs = QS.filter(function (q) { return q.topic === id; });
    var learned = qs.filter(function (q) { return isLearned(q.id); }).length;
    var seen = qs.filter(function (q) { return st(q.id); }).length;
    var p = qs.length ? learned / qs.length : 0;
    return { total: qs.length, learned: learned, seen: seen, pct: p, lvl: Math.min(5, Math.floor(p * 5 + 1e-9)) };
  }
  function checkAch() {
    var got = [];
    function give(id) { if (!S.ach[id]) { S.ach[id] = today(); got.push(id); } }
    var answers = S.log.length, sk = streak();
    if (Object.keys(S.days).some(function (k) { return S.days[k].rounds > 0; })) give('first');
    if (sk >= 3) give('streak3'); if (sk >= 7) give('streak7'); if (sk >= 30) give('streak30');
    if (S.perfect >= 1) give('perfect1'); if (S.perfect >= 5) give('perfect5');
    if (answers >= 100) give('answers100'); if (answers >= 500) give('answers500');
    if (S.found >= 10) give('detective'); if (S.weakRounds >= 5) give('fixer');
    var mq = QS.filter(function (q) { return q.topic === 'metrics' || q.topic === 'marketing'; });
    if (mq.length && mq.every(function (q) { return isLearned(q.id); })) give('metricsAll');
    if (got.length) save();
    return got;
  }
  function achName(id) { for (var i = 0; i < ACH.length; i++) if (ACH[i].id === id) return ACH[i].t; return id; }

  // =====================================================================
  // Типы вопросов. Каждый тип: render(q, ui) → HTML и act: { действие(q, ui, el) }.
  // Чтобы добавить формат — добавь запись сюда и опиши поля в docs/CONTENT.md.
  // =====================================================================
  function answerBox(text, label, extra) { return '<div class="ans' + (extra || '') + '"><div class="lbl">' + (label || 'Ответ') + '</div>' + fmt(text) + '</div>'; }
  function mineBox(text, label) { return text ? '<div class="ans"><div class="lbl">' + label + '</div><div class="mine">' + esc(text) + '</div></div>' : ''; }
  function nextBtn() { return '<button class="btn full" data-act="next">' + (R.i + 1 < R.items.length ? 'Дальше' : 'Завершить') + '</button>'; }
  function readText() { var ta = $('#answer'); return ta ? ta.value : (R.ui.text || ''); }

  var DUNNO = '<button class="btn ghost full" data-act="dunno">Не помню</button>';

  // ответ целиком, если нажато «Не помню»
  function dkView(q) {
    var h = '<div class="ans dkmark"><div class="lbl">Не помню · вопрос добавлен в «Работу над ошибками»</div></div>', L = 'ABCDEF';
    if (q.type === 'input') h += answerBox(q.a, 'Ответ');
    else if (q.type === 'order') h += '<div class="ans"><div class="lbl">Правильный порядок</div><ol class="rightorder">' + q.items.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol></div>' + (q.a ? answerBox(q.a, 'Пояснение') : '');
    else if (q.type === 'find') {
      h += '<div class="code find">';
      q.code.forEach(function (line, li) {
        h += '<span class="ln"><span class="no">' + (li + 1) + '</span><span class="toks">';
        line.forEach(function (tok, ti) { var e = q.err.some(function (x) { return x[0] === li && x[1] === ti; }); h += '<span class="tok' + (e ? ' right' : '') + '">' + esc(tok) + '</span> '; });
        h += '</span></span>';
      });
      h += '</div>' + answerBox(q.a, 'Ошибка в зелёном элементе · Разбор');
    } else if (q.type === 'pick') {
      q.options.forEach(function (o, i) { h += '<div class="opt' + (i === q.wrong ? ' ok' : '') + '"><span class="k">' + L[i] + '</span>' + (q.plain ? '<div>' + esc(o) + '</div>' : '<div class="code">' + esc(o) + '</div>') + '</div>'; });
      h += answerBox(q.a, 'Неправильный — ' + L[q.wrong] + ' · Разбор');
    }
    return h + '<div class="actions">' + nextBtn() + '</div>';
  }

  // «Простыми словами»: объяснение понятия с примером и ссылками (data/concepts.json)
  function explainHtml(q) {
    var c = q.concept && CONCEPTS[q.concept]; if (!c) return '';
    var h = '<div class="explain"><div class="lbl">Простыми словами</div><h3>' + esc(c.title) + '</h3><p>' + esc(c.text) + '</p>';
    if (c.example) h += '<p class="ex"><b>Пример.</b> ' + esc(c.example) + '</p>';
    (c.links || []).forEach(function (l) { if (/^https:\/\//.test(l.url || '')) h += '<a class="srcbtn" href="' + esc(l.url) + '" target="_blank" rel="noopener"><span>' + esc(l.title) + '</span><b>↗</b></a>'; });
    return h + '</div>';
  }

  var TYPES = {
    // --- ввод ответа: check = "self" (самооценка) или "auto" (сверка с accept) ---
    input: {
      render: function (q, ui) {
        var auto = q.check === 'auto', h = '';
        if (!ui.revealed) {
          return '<textarea id="answer" rows="' + (auto ? 2 : 4) + '" placeholder="' + (auto ? 'Твой ответ' : 'Напиши, как вспомнишь') + '"></textarea>' +
            '<div class="actions"><button class="btn full" data-act="reveal">' + (auto ? 'Проверить' : 'Показать ответ') + '</button>' + DUNNO + '</div>';
        }
        h += mineBox(ui.text, 'Твой ответ') + answerBox(q.a, 'Эталон');
        if (q.blocks && ui.showBlocks) h += blocksHtml(q, ui);
        h += '<div class="actions">';
        if (!ui.g) {
          h += '<div class="grades"><button class="btn g-ok" data-act="grade" data-g="r">Верно</button><button class="btn g-mid" data-act="grade" data-g="p">Частично</button><button class="btn g-bad" data-act="grade" data-g="w">Не вспомнила</button></div>';
        } else {
          if (auto && ui.g === 'w' && !ui.overridden) h += '<button class="btn ghost full" data-act="override">Засчитать как верно</button>';
          if (q.blocks && ui.g !== 'r' && !ui.showBlocks) h += '<button class="btn ghost full" data-act="blocks">Подсказка: собрать из блоков</button>';
          h += nextBtn();
        }
        return h + '</div>';
      },
      act: {
        reveal: function (q, ui) { ui.text = readText(); ui.revealed = true; if (q.check === 'auto') finishQ(autoMatch(ui.text, q.accept) ? 'r' : 'w'); },
        grade: function (q, ui, el) { finishQ(el.getAttribute('data-g')); if (ui.g === 'w') markDk(q); if (q.blocks && ui.g !== 'r') ui.showBlocks = true; },
        override: function (q, ui) {
          // отменить автооценку «неверно» и засчитать как верно
          S.log.pop(); S.xp -= CFG.xp.w; dayRec().answers--;
          var s = st(q.id); s.wrong = Math.max(0, s.wrong - 1);
          if (ui.prev) { s.box = ui.prev.box; s.dn = ui.prev.dn; } else { s.box = 0; s.dn = sessNow(); }
          ui.overridden = true; finishQ('r');
        },
        blocks: function (q, ui) { ui.showBlocks = true; },
        blk: function (q, ui, el) { ui.bl.line.push(+el.getAttribute('data-b')); },
        unblk: function (q, ui, el) { ui.bl.line.splice(+el.getAttribute('data-pos'), 1); }
      }
    },

    // --- расставь по порядку: items в правильном порядке ---
    order: {
      render: function (q, ui) {
        if (!ui.ord) { var idx = q.items.map(function (_, i) { return i; }), sh; do { sh = shuffle(idx); } while (q.items.length > 1 && sh.join() === idx.join()); ui.ord = { view: sh, pick: [] }; }
        var h = '';
        ui.ord.view.forEach(function (ii) {
          var p = ui.ord.pick.indexOf(ii), cls = p >= 0 ? ' on' : '';
          if (ui.g) cls += (p === ii ? ' ok' : ' bad');
          h += '<button class="ord' + cls + '" data-act="ord" data-i="' + ii + '"><span class="num">' + (p >= 0 ? p + 1 : '') + '</span><span>' + esc(q.items[ii]) + '</span>' +
            (ui.g && p !== ii ? '<span class="fix">→ ' + (ii + 1) + '</span>' : '') + '</button>';
        });
        h += '<div class="actions">';
        if (!ui.g) h += '<button class="btn full" data-act="checkord"' + (ui.ord.pick.length < q.items.length ? ' disabled' : '') + '>Проверить</button>' + DUNNO;
        else { if (q.a) h += answerBox(q.a, 'Пояснение'); h += nextBtn(); }
        return h + '</div>';
      },
      act: {
        ord: function (q, ui, el) { if (ui.g) return; var ii = +el.getAttribute('data-i'), p = ui.ord.pick.indexOf(ii); if (p >= 0) ui.ord.pick.splice(p, 1); else ui.ord.pick.push(ii); },
        checkord: function (q, ui) { finishQ(ui.ord.pick.every(function (v, i) { return v === i; }) ? 'r' : 'w'); }
      }
    },

    // --- найди ошибку: code — строки из элементов, err — [[строка, элемент], …] ---
    find: {
      render: function (q, ui) {
        var h = '<div class="code find">';
        q.code.forEach(function (line, li) {
          h += '<span class="ln"><span class="no">' + (li + 1) + '</span><span class="toks">';
          line.forEach(function (tok, ti) {
            var key = li + ':' + ti, cls = 'tok', isErr = q.err.some(function (e) { return e[0] === li && e[1] === ti; });
            if (ui.revealed) { if (isErr) cls += ' right'; else if (ui.sel === key) cls += ' wrong'; } else if (ui.sel === key) cls += ' sel';
            h += '<button class="' + cls + '" data-act="tok" data-k="' + key + '">' + esc(tok) + '</button> ';
          });
          h += '</span></span>';
        });
        h += '</div>';
        if (!ui.revealed) {
          return h + '<p class="muted small mt">Нажми на проблемный элемент и напиши, что с ним не так.</p><textarea id="answer" rows="3" placeholder="Что не так"></textarea>' +
            '<div class="actions"><button class="btn full" data-act="checkfind"' + (ui.sel ? '' : ' disabled') + '>Проверить</button>' + DUNNO + '</div>';
        }
        h += mineBox(ui.text, 'Твоё объяснение') + answerBox(q.a, ui.hit ? 'Элемент найден верно · Разбор' : 'Ошибка в зелёном элементе · Разбор') + '<div class="actions">';
        if (!ui.g) h += '<div class="grades two"><button class="btn g-ok" data-act="grade" data-g="r">Объяснила верно</button><button class="btn g-mid" data-act="grade" data-g="p">Объяснила частично</button></div>';
        else h += nextBtn();
        return h + '</div>';
      },
      act: {
        tok: function (q, ui, el) { if (ui.revealed) return; ui.text = readText(); var k = el.getAttribute('data-k'); ui.sel = ui.sel === k ? null : k; },
        checkfind: function (q, ui) {
          ui.text = readText(); ui.revealed = true; var sp = ui.sel.split(':');
          ui.hit = q.err.some(function (e) { return e[0] === +sp[0] && e[1] === +sp[1]; });
          if (!ui.hit) finishQ('w');
        },
        grade: function (q, ui, el) { finishQ(el.getAttribute('data-g')); }
      }
    },

    // --- какой вариант неправильный: options, wrong — индекс неверного, plain — текст вместо кода ---
    pick: {
      render: function (q, ui) {
        var h = '', L = 'ABCDEF';
        q.options.forEach(function (o, i) {
          var cls = 'opt'; if (ui.g) { if (i === q.wrong) cls += ' ok'; else if (i === ui.pick) cls += ' bad'; }
          h += '<button class="' + cls + '" data-act="pick" data-i="' + i + '"' + (ui.g ? ' disabled' : '') + '><span class="k">' + L[i] + '</span>' +
            (q.plain ? '<div>' + esc(o) + '</div>' : '<div class="code">' + esc(o) + '</div>') + '</button>';
        });
        if (ui.g) h += answerBox(q.a, ui.g === 'r' ? 'Верно · Разбор' : 'Неправильный — ' + L[q.wrong] + ' · Разбор') + '<div class="actions">' + nextBtn() + '</div>';
        else h += '<div class="actions">' + DUNNO + '</div>';
        return h;
      },
      act: { pick: function (q, ui, el) { if (ui.g) return; ui.pick = +el.getAttribute('data-i'); finishQ(ui.pick === q.wrong ? 'r' : 'w'); } }
    }
  };

  function blocksHtml(q, ui) {
    if (!ui.bl) ui.bl = { pool: shuffle(q.blocks.map(function (b, i) { return i; })), line: [] };
    var h = '<div class="ans neutral"><div class="lbl">Собери из блоков</div><div class="assembled">';
    ui.bl.line.forEach(function (bi, pos) { h += '<button class="blk" data-act="unblk" data-pos="' + pos + '">' + esc(q.blocks[bi]) + '</button>'; });
    h += '</div><div class="blocks">';
    ui.bl.pool.forEach(function (bi) { if (ui.bl.line.indexOf(bi) < 0) h += '<button class="blk" data-act="blk" data-b="' + bi + '">' + esc(q.blocks[bi]) + '</button>'; });
    h += '</div>';
    if (ui.bl.line.length === q.blocks.length) {
      var ok = ui.bl.line.map(function (bi) { return q.blocks[bi]; }).join('|') === q.blocks.join('|');
      h += '<div class="small" style="font-weight:700;color:' + (ok ? 'var(--ok)' : 'var(--bad)') + '">' + (ok ? 'Собрано верно' : 'Порядок не тот, попробуй ещё') + '</div>';
    }
    return h + '</div>';
  }

  // =====================================================================
  // Код доступа: спрашивается один раз на устройстве (хэш кода — в data/config.json → pin)
  // =====================================================================
  function sha256(str) {
    function rr(v, n) { return (v >>> n) | (v << (32 - n)); }
    var K = [], H = [], i, j, isP = {}, c = 0;
    for (var cand = 2; c < 64; cand++) {
      if (!isP[cand]) { for (i = 0; i < 313; i += cand) isP[i] = cand; if (c < 8) H[c] = (Math.pow(cand, .5) * 4294967296) | 0; K[c++] = (Math.pow(cand, 1 / 3) * 4294967296) | 0; }
    }
    str = unescape(encodeURIComponent(str));
    var bytes = [], bitLen = str.length * 8;
    for (i = 0; i < str.length; i++) bytes.push(str.charCodeAt(i));
    bytes.push(0x80); while (bytes.length % 64 !== 56) bytes.push(0);
    for (i = 7; i >= 0; i--) bytes.push(i > 3 ? 0 : (bitLen >>> (i * 8)) & 255);
    for (j = 0; j < bytes.length; j += 64) {
      var w = [], a = H.slice(0);
      for (i = 0; i < 64; i++) {
        if (i < 16) w[i] = (bytes[j + i * 4] << 24) | (bytes[j + i * 4 + 1] << 16) | (bytes[j + i * 4 + 2] << 8) | bytes[j + i * 4 + 3];
        else { var w15 = w[i - 15], w2 = w[i - 2]; w[i] = (w[i - 16] + (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))) | 0; }
        var t1 = (a[7] + (rr(a[4], 6) ^ rr(a[4], 11) ^ rr(a[4], 25)) + ((a[4] & a[5]) ^ (~a[4] & a[6])) + K[i] + w[i]) | 0;
        var t2 = ((rr(a[0], 2) ^ rr(a[0], 13) ^ rr(a[0], 22)) + ((a[0] & a[1]) ^ (a[0] & a[2]) ^ (a[1] & a[2]))) | 0;
        a = [(t1 + t2) | 0].concat(a); a[4] = (a[4] + t1) | 0; a.pop();
      }
      for (i = 0; i < 8; i++) H[i] = (H[i] + a[i]) | 0;
    }
    var hex = ''; for (i = 0; i < 8; i++) for (j = 3; j >= 0; j--) { var b = (H[i] >>> (j * 8)) & 255; hex += (b < 16 ? '0' : '') + b.toString(16); }
    return hex;
  }
  var LOCKED = false, PIN = { v: '', err: false };
  function needPin() { return !!(CFG.pin && CFG.pin.hash && S.settings.unlocked !== CFG.pin.hash); }
  function renderLock() {
    document.body.classList.add('locked');
    var dots = ''; for (var i = 0; i < 4; i++) dots += '<span class="pd' + (i < PIN.v.length ? ' on' : '') + '"></span>';
    var keys = ''; ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].forEach(function (k) {
      keys += k === '' ? '<span></span>' : '<button class="pk" data-act="' + (k === '⌫' ? 'pinback' : 'pin') + '" data-d="' + k + '" aria-label="' + (k === '⌫' ? 'Стереть' : k) + '">' + k + '</button>';
    });
    $('#view').innerHTML = '<div class="lock"><div class="lock-t">Введите код</div><div class="pdots' + (PIN.err ? ' err' : '') + '">' + dots + '</div>' +
      '<div class="lock-m">' + (PIN.err ? 'Неверный код' : '&nbsp;') + '</div><div class="pkeys">' + keys + '</div></div>';
  }
  function pinInput(d) {
    if (PIN.v.length >= 4) return;
    PIN.v += d; PIN.err = false;
    if (PIN.v.length < 4) return renderLock();
    var h = sha256(CFG.pin.salt + ':' + PIN.v);
    if (h === CFG.pin.hash) {
      S.settings.unlocked = h; save(); LOCKED = false; PIN = { v: '', err: false };
      document.body.classList.remove('locked'); checkAch(); render();
    } else { PIN = { v: '', err: true }; renderLock(); }
  }

  // =====================================================================
  // Навигация
  // =====================================================================
  var tab = 'home', R = null, sub = null; // sub — экран внутри вкладки (report)
  function setTab(t) {
    tab = t; R = null; sub = null; document.body.classList.remove('in-round');
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === t); });
    render(); window.scrollTo(0, 0);
  }
  function render() {
    if (LOCKED) return renderLock();
    if (R) return renderRound();
    if (sub === 'report') return renderReport();
    if (tab === 'home') { renderHome(); pushSnap(); } else if (tab === 'week') renderWeek(); else if (tab === 'read') renderRead(); else renderProgress();
  }

  // =====================================================================
  // Главная
  // =====================================================================
  var BLOB = '<svg class="blob" viewBox="0 0 200 200" aria-hidden="true"><path d="M100 18c14 0 22 16 26 30 10-12 28-20 40-10s6 30-4 42c16 2 32 12 30 28s-22 22-38 20c6 14 8 34-6 42s-30-4-38-16c-8 12-24 24-38 16s-12-28-6-42c-16 2-36-4-38-20s14-26 30-28C48 68 42 48 54 38s30-2 40 10c4-14 12-30 26-30z" transform="translate(-10 0)"/></svg>';

  function weekDays() {
    var m = monday(today()), t = today(), out = '';
    for (var i = 0; i < 7; i++) {
      var d = addDays(m, i), done = S.days[d] && S.days[d].rounds > 0;
      out += '<div class="day' + (done ? ' on' : '') + (d === t ? ' today' : '') + '"><span class="st">' + (done ? '★' : '') + '</span>' + WD_SHORT[i] + '<b>' + parse(d).getDate() + '</b></div>';
    }
    return '<div class="days">' + out + '</div>';
  }
  function allTags() {
    var c = {}; QS.forEach(function (q) { (q.tags || []).forEach(function (t) { c[t] = (c[t] || 0) + 1; }); });
    return Object.keys(c).sort().map(function (t) { return { t: t, n: c[t] }; });
  }

  function renderHome() {
    var t = today(), d = parse(t), sk = streak(), weak = fixList().length, cs = casesAvailable();
    var ds = daySet(), left = dayLeft().length, total = ds.ids.length;
    var html = '<div class="top"><div><h1>Тренажёр</h1><div class="date">' + WD[d.getDay()] + ', ' + human(t) + '</div></div>' +
      '<div class="chips"><span class="chip">🔥 ' + sk + '</span><span class="chip">' + S.xp + ' XP</span></div></div>';
    html += '<div class="hero">' + BLOB + '<h1>Раунд дня</h1>';
    if (!QS.length) html += '<p>Вопросы не загрузились. Подключись к интернету один раз и открой приложение снова.</p></div>';
    else if (left > 0) {
      html += '<p>Осталось <b>' + left + '</b> из ' + total + '</p><div class="dgroups">' + ds.groups.map(function (g) {
        var l = g.ids.filter(function (id) { return !ds.done[id]; }).length;
        return '<span class="dg' + (l ? '' : ' ok') + '">' + esc(g.name) + '&nbsp;<b>' + (l ? l : '✓') + '</b></span>';
      }).join('') + '</div><button class="btn light" data-act="start">' + (left < total ? 'Продолжить' : 'Начать') + '</button></div>';
    }
    else html += '<p>На сегодня всё. Новый набор появится, когда придёшь в следующий раз.</p><button class="btn light" data-act="free">Свободная тренировка</button></div>';
    html += weekDays();
    if (weak) html += '<button class="card row weak" data-act="weak" style="width:100%;text-align:left"><div><h3>Работа над ошибками</h3><div class="muted small">' + weak + ' ' + plural(weak, 'вопрос', 'вопроса', 'вопросов') + ': ошибки и «Не&nbsp;помню»</div></div><span class="link">Начать</span></button>';
    if (cs) html += '<button class="card row" data-act="cases" style="width:100%;text-align:left"><div><h3>Кейсы недели</h3><div class="muted small">' + cs + ' ' + plural(cs, 'кейс', 'кейса', 'кейсов') + ' с развёрнутым ответом</div></div><span class="link">Решать</span></button>';
    var focus = weekFocus();
    if (focus.length) {
      html += '<h2>Темы недели</h2><div class="grid">';
      focus.forEach(function (b, bi) {
        var f = blockScope(b), ts = scopeStats(f); if (!ts.total) return;
        var dk = dueList(f).length;
        html += '<button class="tile s-' + esc(b.style || 'outline') + (focus.length % 2 && bi === focus.length - 1 ? ' wide' : '') + '" data-act="block" data-b="' + bi + '"><div><div class="lvl">Уровень ' + ts.lvl + ' из 5</div><h3>' + esc(b.name) + '</h3></div>' +
          '<div><div class="bar"><i style="width:' + Math.round(ts.pct * 100) + '%"></i></div><div class="meta">' + ts.learned + ' из ' + ts.total + ' выучено' + (dk ? ' · повторить ' + dk : '') + '</div></div></button>';
      });
      html += '</div>';
    } else {
    html += '<h2>Темы</h2><div class="grid">';
    TOPICS.forEach(function (tp) {
      var ts = topicStats(tp.id); if (!ts.total) return;
      var dk = dueList({ topic: tp.id }).length;
      html += '<button class="tile s-' + esc(tp.style || 'outline') + (tp.wide ? ' wide' : '') + '" data-act="topic" data-topic="' + esc(tp.id) + '"><div><div class="lvl">Уровень ' + ts.lvl + ' из 5</div><h3>' + esc(tp.name) + '</h3></div>' +
        '<div><div class="bar"><i style="width:' + Math.round(ts.pct * 100) + '%"></i></div><div class="meta">' + ts.learned + ' из ' + ts.total + ' выучено' + (dk ? ' · повторить ' + dk : '') + '</div></div></button>';
    });
    html += '</div>';
    }
    var tags = allTags();
    if (tags.length) {
      html += '<h2>Подборки</h2><div class="seg">';
      tags.forEach(function (x) { html += '<button data-act="tag" data-tag="' + esc(x.t) + '">' + esc(x.t) + ' · ' + x.n + '</button>'; });
      html += '</div>';
    }
    var extras = TOPICS.filter(function (tp) { return tp.extra && QS.some(function (q) { return q.topic === tp.id; }); });
    if (extras.length) {
      html += '<h2>Дополнительно <span class="muted small">по желанию</span></h2>';
      extras.forEach(function (tp) {
        var es = scopeStats({ topic: tp.id });
        html += '<button class="card row" data-act="extra" data-topic="' + esc(tp.id) + '" style="width:100%;text-align:left"><div><h3>' + esc(tp.name) + '</h3><div class="muted small">' + (tp.desc ? esc(tp.desc) + ' · ' : '') + es.learned + '&nbsp;из&nbsp;' + es.total + '</div></div><span class="link">Открыть</span></button>';
      });
    }
    var w = currentWeek();
    if (w) {
      var nl2 = (w.links || []).length;
      html += '<h2>Неделя</h2><button class="card row" style="width:100%;text-align:left" data-act="gotoweek"><div><h3>' + esc(w.title) + '</h3><div class="muted small">Материалы недели: ' + nl2 + '</div></div><span class="link">Открыть</span></button>';
    }
    $('#view').innerHTML = html;
  }

  // =====================================================================
  // Раунд
  // =====================================================================
  function startRound(mode, f) {
    f = f || null; var N = CFG.roundSize, items;
    if (mode === 'dk') mode = 'weak';
    if (mode === 'weak') items = fixList(f).slice(0, N);
    else if (mode === 'cases' || mode === 'extra') {
      if (mode === 'cases') f = caseScope();
      else { var et = (f && f.topic) || (QS.filter(isExtra)[0] || {}).topic || ''; f = { topic: et, name: TOPIC[et] ? TOPIC[et].name : 'Дополнительно' }; }
      var dC = dueList(f), nC = shuffle(newList(f)); items = dC.concat(nC).slice(0, mode === 'cases' ? 5 : N);
      if (!items.length) items = shuffle(QS.filter(function (q) { return inScope(q, f); })).slice(0, mode === 'cases' ? 5 : N);
    }
    else if (mode === 'free' || mode === 'tag') {
      var pool = QS.filter(function (q) { return inScope(q, f); });
      if (!f) pool = pool.filter(dailyOk);
      // сначала то, что пора повторить, потом новые вопросы (темы недели), потом давно не виденные;
      // верно решённое за последние 3 дня не попадает
      var dueF = dueList(f).filter(function (q) { return pool.indexOf(q) >= 0; });
      var freshF = shuffle(newList(f || weekScope())).filter(function (q) { return pool.indexOf(q) >= 0; });
      items = dueF.concat(freshF);
      if (items.length < N) items = items.concat(restOrder(pool.filter(function (q) { return st(q.id) && items.indexOf(q) < 0; })));
      if (items.length < N) items = items.concat(shuffle(pool.filter(function (q) { return !st(q.id) && items.indexOf(q) < 0; })));
      items = items.slice(0, N);
    } else {
      if (!f) items = dayLeftMixed().slice(0, N);
      else {
        var due = dueList(f), fresh = shuffle(newList(f));
        items = due.slice(0, N); fresh.forEach(function (q) { if (items.length < N) items.push(q); });
      }
      if (!items.length) return QS.some(function (q) { return inScope(q, f) && (f || dailyOk(q)); }) ? startRound('free', f) : toast('Здесь пока нет вопросов');
    }
    if (!items.length) return toast('Здесь пока нет вопросов');
    R = { mode: mode, f: f, items: shuffle(items), i: 0, res: [], xp0: S.xp, lv0: level(S.xp).n, ui: {} };
    document.body.classList.add('in-round'); renderRound(); window.scrollTo(0, 0);
  }
  function scopeName(f, mode) {
    if (mode === 'weak') return 'Работа над ошибками';
    if (f && f.topic) return TOPIC[f.topic] ? TOPIC[f.topic].name : '';
    if (f && f.tag) return f.tag;
    if (f && f.name) return f.name;
    return mode === 'free' ? 'Свободная тренировка' : 'Все темы';
  }
  function storyHtml(q) {
    var h = '<div class="story"><div class="lbl">Кейс</div><h3>' + esc(q.case || '') + '</h3><p>' + esc(q.story) + '</p>';
    if (q.src && /^https:\/\//.test(q.src.url || '')) h += '<a class="srcbtn main" href="' + esc(q.src.url) + '" target="_blank" rel="noopener"><span>Открыть статью: ' + esc(q.src.title || 'источник') + '</span><b>↗</b></a>';
    return h + '</div>';
  }
  function tableHtml(t) {
    var h = '<div class="tbl"><table class="mini"><tr><th class="rn"></th>';
    t.cols.forEach(function (c) { h += '<th>' + esc(c) + '</th>'; });
    h += '</tr>';
    if (t.labels) { h += '<tr class="lab"><td class="rn">1</td>'; t.labels.forEach(function (c) { h += '<td>' + esc(c) + '</td>'; }); h += '</tr>'; }
    t.rows.forEach(function (r, i) { h += '<tr><td class="rn">' + (i + (t.start || 2)) + '</td>'; r.forEach(function (c) { h += '<td>' + esc(c) + '</td>'; }); h += '</tr>'; });
    return h + '</table></div>';
  }
  function noteHtml(q, ui) {
    if (!ui.noteOpen) return '';
    var cur = S.notes[q.id] ? S.notes[q.id].text : '';
    return '<div class="card notebox"><h3>Заметка к вопросу</h3><p class="small muted">Например: вопрос непонятный, ответ спорный, хочу больше таких задач. Попадёт в отчёт для Claude.</p>' +
      '<textarea id="note" rows="3" placeholder="Что не так или что добавить">' + esc(cur) + '</textarea>' +
      '<div class="actions"><button class="btn full" data-act="savenote">Сохранить заметку</button>' + (cur ? '<button class="btn ghost full" data-act="delnote">Удалить заметку</button>' : '') + '</div></div>';
  }

  function renderRound() {
    if (R.done) return renderFinish();
    var q = R.items[R.i], ui = R.ui, n = R.items.length, T = TYPES[q.type];
    var cls = ui.g === 'r' ? 'state-ok' : ui.g === 'w' ? 'state-bad' : ui.g === 'p' ? 'state-mid' : '';
    var tp = TOPIC[q.topic] || {};
    var html = '<div class="rtop"><button class="x" data-act="quit" aria-label="Закрыть">×</button><div class="bar"><i style="width:' + Math.round(R.i / n * 100) + '%"></i></div><div class="n">' + (R.i + 1) + ' / ' + n + '</div>' +
      '<button class="x flag' + (S.notes[q.id] ? ' on' : '') + '" data-act="note" aria-label="Заметка">⚑</button></div>';
    html += noteHtml(q, ui);
    html += '<div class="qbox ' + cls + '"><span class="pill" style="background:' + (STYLE_PILL[tp.style] || 'var(--pill-outline)') + '">' + esc(tp.name || '') + '</span>';
    if (q.story) html += storyHtml(q);
    html += '<p class="q">' + esc(q.q) + '</p>';
    if (q.table) html += tableHtml(q.table);
    if (ui.dk) {
      var dv = dkView(q), cut = dv.lastIndexOf('<div class="actions">');
      html += dv.slice(0, cut) + explainHtml(q) + dv.slice(cut);
    } else {
      var body = T.render(q, ui);
      if (ui.g && ui.g !== 'r') { var at = body.lastIndexOf('<div class="actions">'); if (at >= 0) body = body.slice(0, at) + explainHtml(q) + body.slice(at); }
      html += body;
    }
    html += '</div>';
    $('#view').innerHTML = html;
    var ta = $('#answer'); if (ta && ui.text) ta.value = ui.text;
  }

  function finishQ(g) {
    var q = R.items[R.i], s = st(q.id);
    R.ui.prev = s ? { box: s.box, dn: s.dn } : null; // для «Засчитать как верно»
    R.ui.g = g; grade(q, g, R.mode); R.res[R.i] = g;
  }

  function endRound() {
    var n = R.res.filter(Boolean).length;
    if (n) {
      dayRec().rounds++;
      if (n >= CFG.roundSize && R.res.every(function (g) { return g === 'r'; })) S.perfect++;
      if (R.mode === 'weak') S.weakRounds++;
      save(); R.newAch = checkAch();
    }
    R.done = true; renderRound(); window.scrollTo(0, 0);
  }

  function renderFinish() {
    var res = R.res.filter(Boolean), n = res.length, ok = res.filter(function (g) { return g === 'r'; }).length, gained = S.xp - R.xp0, lv = level(S.xp), sk = streak();
    var html = '<div class="top"><div><h1>Раунд завершён</h1><div class="date">' + esc(scopeName(R.f, R.mode)) + '</div></div></div>';
    html += '<div class="big">' + ok + ' / ' + n + '</div><p class="muted">верных ответов</p>';
    html += '<div class="stats3"><div class="stat" style="background:var(--lav)"><b>+' + gained + '</b><span>XP</span></div><div class="stat" style="background:var(--peri)"><b>🔥 ' + sk + '</b><span>' + plural(sk, 'день', 'дня', 'дней') + ' подряд</span></div><div class="stat" style="background:var(--pink)"><b>' + lv.n + '</b><span>уровень</span></div></div>';
    if (lv.n > R.lv0) html += '<div class="card"><h3>Новый уровень: ' + esc(lv.name) + '</h3></div>';
    if (R.newAch && R.newAch.length) html += '<div class="card"><h3>Достижения</h3><ul>' + R.newAch.map(function (a) { return '<li>' + esc(achName(a)) + '</li>'; }).join('') + '</ul></div>';
    var wrong = R.items.filter(function (_, i) { return R.res[i] === 'w'; });
    if (wrong.length) html += '<div class="card"><h3>Вернутся завтра</h3><ul>' + wrong.map(function (q) { return '<li>' + esc(q.t) + '</li>'; }).join('') + '</ul></div>';
    var csN = R.mode === 'plan' && !R.f ? casesAvailable() : 0;
    if (csN) html += '<div class="card offer"><h3>Перейти к кейсам?</h3><p class="small muted">' + csN + ' ' + plural(csN, 'кейс', 'кейса', 'кейсов') + ' недели с развёрнутым ответом. Решаются отдельно от ежедневного раунда.</p><button class="btn full mt" data-act="cases">Перейти к кейсам</button></div>';
    html += '<div class="actions"><button class="btn ' + (csN ? 'ghost ' : '') + 'full" data-act="again">Ещё раунд</button><button class="btn ghost full" data-act="home">На главную</button></div>';
    $('#view').innerHTML = html;
  }

  // =====================================================================
  // Неделя
  // =====================================================================
  var weekIdx = null;
  function currentWeekIndex() {
    var t = today(), i;
    for (i = 0; i < WEEKS.length; i++) if (WEEKS[i].start <= t && t <= WEEKS[i].end) return i;
    for (i = 0; i < WEEKS.length; i++) if (WEEKS[i].start > t) return i;
    return WEEKS.length - 1;
  }
  function currentWeek() { var i = currentWeekIndex(); return i >= 0 ? WEEKS[i] : null; }
  function weekResult(w) {
    var logs = S.log.filter(function (l) { return l.d >= w.start && l.d <= w.end; });
    var ok = logs.filter(function (l) { return l.g === 'r'; }).length, rounds = 0, d = w.start;
    while (d <= w.end) { if (S.days[d]) rounds += S.days[d].rounds; d = addDays(d, 1); }
    var learned = QS.filter(function (q) { var s = st(q.id); return s && s.learnedAt && s.learnedAt >= w.start && s.learnedAt <= w.end && s.box >= CFG.learnedBox; });
    var xp = logs.reduce(function (a, l) { return a + (CFG.xp[l.g] || 0); }, 0);
    return { answers: logs.length, ok: ok, acc: pct(ok, logs.length), rounds: rounds, learned: learned, xp: xp };
  }
  function checklist(w, kind) {
    var ws = S.week[w.id] || {}, h = '';
    (w[kind] || []).forEach(function (t, i) {
      var on = ws[kind] && ws[kind][i];
      h += '<button class="chk' + (on ? ' on' : '') + '" data-act="chk" data-kind="' + kind + '" data-i="' + i + '"><span class="box">' + (on ? '✓' : '') + '</span><span class="t">' + fmt(t) + '</span></button>';
    });
    return h;
  }
  function countDone(w, kind) { var ws = S.week[w.id] || {}; return (w[kind] || []).filter(function (_, i) { return ws[kind] && ws[kind][i]; }).length; }

  function renderWeek() {
    if (!WEEKS.length) { $('#view').innerHTML = '<h1>Неделя</h1><div class="empty muted">План недели не загрузился. Подключись к интернету один раз и открой приложение снова.</div>'; return; }
    if (weekIdx == null) weekIdx = currentWeekIndex();
    var w = WEEKS[weekIdx], t = today();
    var html = '<div class="wnav"><button class="x" data-act="wprev"' + (weekIdx > 0 ? '' : ' disabled style="opacity:.3"') + '>‹</button><div class="muted small">Неделя ' + (weekIdx + 1) + ' · ' + shortD(w.start) + ' – ' + shortD(w.end) + '</div><button class="x" data-act="wnext"' + (weekIdx < WEEKS.length - 1 ? '' : ' disabled style="opacity:.3"') + '>›</button></div>';
    html += '<h1>' + esc(w.title) + '</h1>';
    if (w.links && w.links.length) {
      html += '<h2>Материалы недели</h2><div class="links">';
      w.links.forEach(function (l) {
        if (!/^https:\/\//.test(l.url || '')) return;
        html += '<a class="lnk" href="' + esc(l.url) + '" target="_blank" rel="noopener"><span class="lt">' + esc(l.title) + ' ↗</span>' + (l.note ? '<span class="ln2">' + esc(l.note) + '</span>' : '') + '</a>';
      });
      html += '</div>';
    }
    if (w.start <= t) {
      var r = weekResult(w);
      html += '<h2>Итог недели</h2><div class="stats3"><div class="stat" style="background:var(--lav)"><b>' + r.rounds + '</b><span>' + plural(r.rounds, 'раунд', 'раунда', 'раундов') + '</span></div><div class="stat" style="background:var(--peri)"><b>' + r.acc + '%</b><span>верных</span></div><div class="stat" style="background:var(--pink)"><b>+' + r.xp + '</b><span>XP</span></div></div>';
      if (r.learned.length) {
        html += '<div class="card"><h3>Выучено за неделю: ' + r.learned.length + '</h3>';
        TOPICS.forEach(function (tp) {
          var items = r.learned.filter(function (q) { return q.topic === tp.id; });
          if (items.length) html += '<div class="small muted mt">' + esc(tp.name) + '</div><ul class="learned">' + items.map(function (q) { return '<li>' + esc(q.t) + '</li>'; }).join('') + '</ul>';
        });
        html += '</div>';
      }
    }
    $('#view').innerHTML = html;
  }

  // =====================================================================
  // Прогресс и отчёт для Claude
  // =====================================================================
  function renderProgress() {
    var lv = level(S.xp), sk = streak(), p = lv.to ? pct(S.xp - lv.from, lv.to - lv.from) : 100;
    var html = '<div class="top"><div><h1>Прогресс</h1></div><div class="chips"><span class="chip">🔥 ' + sk + '</span></div></div>';
    html += '<div class="lvlcard"><div class="small">Уровень ' + lv.n + ' из ' + lv.total + '</div><h1 style="font-size:28px;margin-top:4px">' + esc(lv.name) + '</h1>' +
      '<div class="bar"><i style="width:' + p + '%"></i></div><div class="small mt">' + S.xp + ' XP' + (lv.to ? ' · до уровня «' + esc(lv.next) + '» ' + (lv.to - S.xp) + ' XP' : '') + '</div></div>';
    html += '<button class="card row mt2" data-act="report" style="width:100%;text-align:left;background:var(--ink);color:var(--on-ink)"><div><h3>Отчёт для Claude</h3><div class="small" style="opacity:.7">Слабые места и заметки одним текстом — скопируй и отправь в чат</div></div><span class="link">Открыть</span></button>';
    var fx = fixList();
    html += '<h2>Работа над ошибками</h2>';
    if (!fx.length) html += '<div class="card muted">Сюда попадают вопросы, где ты ошиблась или нажала «Не помню». Вопрос уходит отсюда, когда ты его выучишь.</div>';
    else {
      html += '<div class="card weak"><p class="small muted">Над этим надо поработать (' + fx.length + '):</p><ol class="errs">' + fx.slice(0, 12).map(function (q) {
        var s = st(q.id), tags = [];
        if (s.dk) tags.push('«Не помню»' + (s.dk > 1 ? ' ×' + s.dk : ''));
        var ew = Math.max(0, s.wrong - (s.dk || 0)); // «Не помню» тоже считается ошибкой — не дублируем
        if (ew) tags.push(ew + ' ' + plural(ew, 'ошибка', 'ошибки', 'ошибок'));
        return '<li><span>' + esc(q.t) + '</span><b>' + tags.join(' · ') + '</b></li>';
      }).join('') + '</ol>' + (fx.length > 12 ? '<p class="small muted">и ещё ' + (fx.length - 12) + '</p>' : '') + '<button class="btn full mt" data-act="weak">Начать раунд по ошибкам</button></div>';
    }
    html += '<h2>Вся программа</h2><p class="small muted" style="margin-top:-4px">Темы до весны. Процент появляется, когда в тему добавлены вопросы.</p>';
    TOPICS.forEach(function (tp) {
      var ts = topicStats(tp.id);
      if (!ts.total) { html += '<div class="card"><div class="row"><h3>' + esc(tp.name) + '</h3><span class="small muted">уточняется</span></div></div>'; return; }
      html += '<div class="card"><div class="row"><h3>' + esc(tp.name) + '</h3><span class="small">' + Math.round(ts.pct * 100) + '%</span></div><div class="bar"><i style="width:' + Math.round(ts.pct * 100) + '%"></i></div><div class="small muted mt">Выучено ' + ts.learned + ' из ' + ts.total + ' · начато ' + ts.seen + ' · уровень ' + ts.lvl + ' из 5</div></div>';
    });
    html += '<h2>Достижения</h2><div class="achs">';
    ACH.forEach(function (a) { var got = S.ach[a.id]; html += '<div class="ach' + (got ? ' got' : '') + '"><span class="ic">' + a.ic + '</span><h3>' + esc(a.t) + '</h3><div class="small">' + (got ? 'Получено ' + shortD(got) : esc(a.d)) + '</div></div>'; });
    html += '</div>';
    if (CHANGES.length) {
      html += '<h2>Что нового</h2>';
      CHANGES.slice(0, 3).forEach(function (c) { html += '<div class="card"><div class="small muted">' + esc(c.date ? human(c.date) : '') + ' · версия ' + esc(c.version) + '</div><ul>' + (c.items || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>'; });
    }
    html += '<h2>Настройки</h2><div class="card"><h3>Оформление</h3><div class="seg mt">';
    SKINS.forEach(function (k) { html += '<button data-act="skin" data-k="' + k[0] + '" class="' + ((S.settings.skin || 'accent') === k[0] ? 'on' : '') + '">' + k[1] + '</button>'; });
    html += '</div></div><div class="card"><h3>Вопросов в день по каждой теме</h3><p class="small muted">SQL, Excel, метрики и статистика — по столько вопросов в наборе дня.</p><div class="seg mt">';
    [3, 5, 7, 10].forEach(function (n) { html += '<button data-act="daily" data-n="' + n + '" class="' + (perTopic() === n ? 'on' : '') + '">' + n + '</button>'; });
    html += '</div></div>';
    html += '<div class="card" id="pushCard">' + pushCardHtml() + '</div>';
    html += '<div class="card"><h3>Копия прогресса</h3><p class="small muted">Прогресс хранится в памяти телефона. Если очистить данные браузера, он пропадёт. Раз в неделю сохраняй копию в файл.</p>' +
      '<div class="actions"><button class="btn full" data-act="export">Сохранить копию прогресса</button><button class="btn ghost full" data-act="import">Загрузить копию</button></div><input type="file" id="importFile" accept="application/json,.json" hidden></div>';
    if (!PUSH.checked) pushRefresh().then(pushCardUpdate);
    html += '<div class="card"><h3>Вопросы</h3><p class="small muted">В банке ' + QS.length + ' ' + plural(QS.length, 'вопрос', 'вопроса', 'вопросов') + (VERSION ? ' · версия ' + esc(VERSION) : '') + '. С интернетом обновляется при каждом открытии.</p><button class="btn ghost full mt" data-act="update">Проверить обновления</button></div>';
    $('#view').innerHTML = html;
  }

  // ===== Читать: кейсы, статьи и истории продуктов — ссылки, по 3 на выбор, без вопросов =====
  var READ_KINDS = [['case', 'Кейсы и статьи'], ['story', 'Истории продуктов']];
  function readDone(id) { return !!(S.read && S.read[id]); }
  function readCard(it) {
    return '<div class="card rd"><div class="rd-co">' + esc(it.company) + '<span class="muted"> · ' + esc(it.source || '') + '</span></div>' +
      '<a class="rd-t" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer">' + esc(it.title) + '</a>' +
      '<div class="rd-act"><a class="btn small-btn" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer">Открыть</a>' +
      '<button class="btn ghost small-btn" data-act="readdone" data-id="' + esc(it.id) + '">Прочитала</button></div></div>';
  }
  function renderRead() {
    var html = '<div class="top"><div><h1>Читать</h1><div class="date">Кейсы, статьи и истории продуктов</div></div></div>';
    if (!READING.length) html += '<div class="card muted">Список не загрузился. Подключись к интернету и открой приложение снова.</div>';
    READ_KINDS.forEach(function (k) {
      var all = READING.filter(function (it) { return it.kind === k[0]; });
      if (!all.length) return;
      var unread = all.filter(function (it) { return !readDone(it.id); }), read = all.filter(function (it) { return readDone(it.id); });
      html += '<h2>' + k[1] + '</h2>';
      if (!unread.length) html += '<div class="card muted small">Всё прочитано. Новые появятся с обновлением.</div>';
      unread.slice(0, 3).forEach(function (it) { html += readCard(it); });
      if (unread.length > 3) html += '<p class="small muted rd-more">Ещё ' + (unread.length - 3) + ' в очереди — появятся, когда отметишь прочитанное.</p>';
      if (read.length) {
        html += '<details class="rd-done"><summary>Прочитано: ' + read.length + '</summary>' + read.map(function (it) {
          return '<div class="rd-line"><a href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer"><b>' + esc(it.company) + '.</b> ' + esc(it.title) + '</a><button class="link" data-act="readundo" data-id="' + esc(it.id) + '">Вернуть</button></div>';
        }).join('') + '</details>';
      }
    });
    $('#view').innerHTML = html;
  }

  function reportText() {
    var t = today(), lv = level(S.xp), from7 = addDays(t, -6), L = [];
    var logs7 = S.log.filter(function (l) { return l.d >= from7; }), ok7 = logs7.filter(function (l) { return l.g === 'r'; }).length;
    var rounds = 0; Object.keys(S.days).forEach(function (k) { rounds += S.days[k].rounds; });
    L.push('ОТЧЁТ ТРЕНАЖЁРА · ' + t + ' · версия ' + VERSION);
    L.push('Всего: ответов ' + S.log.length + ', раундов ' + rounds + ', серия ' + streak() + ' дн., уровень «' + lv.name + '» (' + S.xp + ' XP)');
    L.push('За 7 дней: ответов ' + logs7.length + ', верно ' + pct(ok7, logs7.length) + '%');
    L.push(''); L.push('ПО ТЕМАМ (выучено / начато / всего · точность за всё время):');
    TOPICS.forEach(function (tp) {
      var ts = topicStats(tp.id); if (!ts.total) return;
      var lg = S.log.filter(function (l) { return BY_ID[l.id] && BY_ID[l.id].topic === tp.id; });
      L.push('- ' + tp.name + ': ' + ts.learned + ' / ' + ts.seen + ' / ' + ts.total + (lg.length ? ' · ' + pct(lg.filter(function (l) { return l.g === 'r'; }).length, lg.length) + '%' : ' · ещё не начато'));
    });
    var fx = fixList();
    L.push(''); L.push('РАБОТА НАД ОШИБКАМИ (' + fx.length + ', показаны до 30):');
    if (!fx.length) L.push('- пока нет');
    fx.slice(0, 30).forEach(function (q) { var s = st(q.id); L.push('- [' + q.id + '] ' + q.t + ': верно ' + s.right + ', частично ' + (s.partial || 0) + ', ошибок ' + s.wrong + (s.dk ? ', «Не помню» ' + s.dk : '')); });
    var nk = Object.keys(S.notes);
    L.push(''); L.push('ЗАМЕТКИ К ВОПРОСАМ:');
    if (!nk.length) L.push('- нет');
    nk.forEach(function (id) { L.push('- [' + id + '] ' + (BY_ID[id] ? BY_ID[id].t : '(вопрос удалён)') + ': ' + S.notes[id].text); });
    var w = currentWeek();
    if (w) { L.push(''); L.push('НЕДЕЛЯ «' + w.title + '» (' + w.start + ' – ' + w.end + ')'); }
    return L.join('\n');
  }
  function renderReport() {
    var html = '<div class="rtop"><button class="x" data-act="closereport" aria-label="Назад">‹</button><div style="font-weight:700">Отчёт для Claude</div></div>';
    html += '<p class="muted small">Нажми «Скопировать» и вставь текст в чат. По нему я найду слабые места и поправлю программу и вопросы.</p>';
    html += '<textarea id="reportText" rows="18" readonly class="report">' + esc(reportText()) + '</textarea>';
    html += '<div class="actions"><button class="btn full" data-act="copyreport">Скопировать</button></div>';
    $('#view').innerHTML = html;
  }

  // =====================================================================
  // События
  // =====================================================================
  document.addEventListener('input', function (e) { if (e.target.id === 'answer' && R) R.ui.text = e.target.value; });

  var COMMON = {
    pin: function (el) { pinInput(el.getAttribute('data-d')); },
    pinback: function () { PIN.v = PIN.v.slice(0, -1); PIN.err = false; renderLock(); },
    start: function () { startRound('plan'); },
    free: function () { startRound('free'); },
    weak: function () { startRound('weak'); },
    dk: function () { startRound('dk'); },
    cases: function () { R = null; startRound('cases'); },
    extra: function (el) { startRound('extra', { topic: el.getAttribute('data-topic') }); },
    dunno: function () { var q = R.items[R.i]; R.ui.text = readText(); R.ui.dk = true; R.ui.revealed = true; finishQ('w'); markDk(q); renderRound(); },
    topic: function (el) { startRound('plan', { topic: el.getAttribute('data-topic') }); },
    tag: function (el) { startRound('tag', { tag: el.getAttribute('data-tag') }); },
    block: function (el) { var b = weekFocus()[+el.getAttribute('data-b')]; if (b) startRound('plan', blockScope(b)); },
    gotoweek: function () { weekIdx = null; setTab('week'); },
    quit: function () { if (R.res.filter(Boolean).length) return endRound(); R = null; document.body.classList.remove('in-round'); render(); },
    again: function () { var m = R.mode, f = R.f; R = null; startRound(m === 'free' ? 'plan' : m, f); },
    home: function () { setTab('home'); },
    next: function () { R.i++; R.ui = {}; if (R.i >= R.items.length) return endRound(); renderRound(); window.scrollTo(0, 0); },
    note: function () { R.ui.text = readText(); R.ui.noteOpen = !R.ui.noteOpen; renderRound(); },
    savenote: function () {
      var q = R.items[R.i], v = ($('#note') || {}).value || '';
      if (v.trim()) { S.notes[q.id] = { d: today(), text: v.trim() }; toast('Заметка сохранена'); } else delete S.notes[q.id];
      save(); R.ui.noteOpen = false; renderRound();
    },
    delnote: function () { delete S.notes[R.items[R.i].id]; save(); R.ui.noteOpen = false; renderRound(); },
    chk: function (el) {
      var w = WEEKS[weekIdx], kind = el.getAttribute('data-kind'), i = +el.getAttribute('data-i');
      var ws = S.week[w.id] || (S.week[w.id] = {}); ws[kind] = ws[kind] || []; ws[kind][i] = !ws[kind][i]; save();
      var got = checkAch(); renderWeek(); if (got.length) toast('Достижение: ' + achName(got[0]));
    },
    wprev: function () { if (weekIdx > 0) { weekIdx--; renderWeek(); } },
    wnext: function () { if (weekIdx < WEEKS.length - 1) { weekIdx++; renderWeek(); } },
    skin: function (el) { S.settings.skin = el.getAttribute('data-k'); save(); applySkin(); renderProgress(); },
    daily: function (el) { S.settings.perTopic = +el.getAttribute('data-n'); save(); renderProgress(); },
    export: function () { exportProgress(); },
    import: function () { $('#importFile').click(); },
    update: function () {
      loadData().then(function () { renderProgress(); toast('Проверено: ' + QS.length + ' ' + plural(QS.length, 'вопрос', 'вопроса', 'вопросов')); })
        .catch(function () { toast('Нет интернета — работаю с сохранённой версией'); });
    },
    report: function () { sub = 'report'; render(); window.scrollTo(0, 0); },
    closereport: function () { sub = null; render(); },
    pushon: function () {
      var key = pushCfg().vapidPublic; if (!key) return toast('Уведомления ещё не настроены');
      Notification.requestPermission().then(function (p) {
        if (p !== 'granted') { pushCardUpdate(); throw new Error('denied'); }
        return navigator.serviceWorker.ready;
      }).then(function (r) {
        return r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(key) });
      }).then(function (sub) { PUSH.sub = sub; pushCardUpdate(); toast('Включено. Теперь скопируй ключ'); })
        .catch(function (e) { if (e && e.message !== 'denied') toast('Не получилось включить. Нужен интернет'); });
    },
    pushcopy: function () { if (PUSH.sub) copyText(JSON.stringify(PUSH.sub), $('#pushKey')); },
    pushtest: function () {
      var ms = pushCfg().messages || [], t = ms[Math.floor(Math.random() * ms.length)] || pushCfg()['default'] || { title: 'Study Planner', body: 'Иди сюда быстро' };
      var tt = pushTerms('term'), te = pushTerms('excel');
      if (/\{term\}/.test(t.body) && !tt.length || /\{excel\}/.test(t.body) && !te.length) t = pushCfg()['default'] || t;
      t = { title: t.title, body: String(t.body).replace('{term}', tt[0] || '').replace('{excel}', te[0] || '') };
      navigator.serviceWorker.ready.then(function (r) {
        return r.showNotification(t.title, { body: t.body, icon: 'icons/icon-192-v2.png', badge: 'icons/badge-96.png', tag: 'study-test' });
      }).catch(function () { toast('Не получилось показать уведомление'); });
    },
    pushoff: function () {
      if (!PUSH.sub) return;
      PUSH.sub.unsubscribe().then(function () { PUSH.sub = null; pushCardUpdate(); toast('Уведомления выключены'); });
    },
    readdone: function (el) { if (!S.read) S.read = {}; S.read[el.getAttribute('data-id')] = today(); save(); renderRead(); },
    readundo: function (el) { if (S.read) delete S.read[el.getAttribute('data-id')]; save(); renderRead(); },
    copyreport: function () {
      var ta = $('#reportText'), txt = ta.value;
      function fallback() { ta.removeAttribute('readonly'); ta.focus(); ta.select(); try { document.execCommand('copy'); toast('Скопировано'); } catch (e) { toast('Выдели текст и скопируй вручную'); } ta.setAttribute('readonly', ''); }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(function () { toast('Скопировано'); }, fallback); else fallback();
    }
  };

  document.addEventListener('click', function (e) {
    if (LOCKED) { var k = e.target.closest('[data-act=pin],[data-act=pinback]'); if (k) COMMON[k.getAttribute('data-act')](k); return; }
    var tb = e.target.closest('.tab'); if (tb) return setTab(tb.getAttribute('data-tab'));
    var el = e.target.closest('[data-act]'); if (!el) return;
    var act = el.getAttribute('data-act');
    if (COMMON[act]) return COMMON[act](el);
    if (R && !R.done) {
      var q = R.items[R.i], T = TYPES[q.type];
      if (T.act[act]) { T.act[act](q, R.ui, el); renderRound(); }
    }
  });

  document.addEventListener('change', function (e) {
    if (e.target.id !== 'importFile' || !e.target.files[0]) return;
    var fr = new FileReader();
    fr.onload = function () {
      try { var d = JSON.parse(fr.result); if (!d || !d.q) throw new Error('bad'); localStorage.setItem(KEY, JSON.stringify(d)); S = load(); toast('Прогресс загружен'); renderProgress(); }
      catch (err) { toast('Не получилось прочитать файл'); }
    };
    fr.readAsText(e.target.files[0]);
  });

  function exportProgress() {
    var blob = new Blob([JSON.stringify(S)], { type: 'application/json' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'progress-' + today() + '.json';
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  // =====================================================================
  // Запуск
  // =====================================================================
  if ('serviceWorker' in navigator) { try { navigator.serviceWorker.register('sw.js').catch(function () {}); } catch (e) { /* превью без офлайна */ } }
  $('#view').innerHTML = '<div class="empty muted">Загрузка…</div>';
  loadData().then(function () { LOCKED = needPin(); if (!LOCKED) checkAch(); render(); }, function () { render(); });
  // в списке открытых приложений содержимое скрыто
  document.addEventListener('visibilitychange', function () {
    document.body.classList.toggle('veil', document.hidden);
    if (!document.hidden && !R && !sub) render();
  });
})();
