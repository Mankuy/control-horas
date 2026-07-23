/**
 * Control de Horas — PWA offline-first
 * Persistencia: localStorage | Estado "trabajando" por timestamp de entrada
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'control_horas_v1';
  const DAY_LABELS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const DAY_FULL = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const CIRC = 2 * Math.PI * 42; // progress ring circumference

  const DEFAULT_STATE = () => ({
    config: {
      weeklyGoalHours: 27.5,
      workDays: [1, 2, 3, 4], // Lun–Jue
      initialBankHours: 0,
      name: ''
    },
    activeSession: null, // { clockIn: ISO string }
    sessions: [], // { id, clockIn, clockOut, note, manual, edited, createdAt, updatedAt }
    bankTx: [], // { id, type, hours, note, weekKey, createdAt }
    settledWeeks: [], // weekKeys already credited
    auditLog: [] // { id, action, detail, at, meta }
  });

  let state = load();
  let timerInterval = null;
  let histFilter = 'sessions';

  // ─── Persistence ───────────────────────────────────────────
  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return DEFAULT_STATE();
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_STATE(),
        ...parsed,
        config: { ...DEFAULT_STATE().config, ...(parsed.config || {}) }
      };
    } catch {
      return DEFAULT_STATE();
    }
  }

  function save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function uid() {
    return crypto.randomUUID ? crypto.randomUUID() :
      'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  function audit(action, detail, meta = {}) {
    state.auditLog.unshift({
      id: uid(),
      action,
      detail,
      at: new Date().toISOString(),
      meta
    });
    // cap log size
    if (state.auditLog.length > 500) state.auditLog = state.auditLog.slice(0, 500);
  }

  // ─── Time helpers ──────────────────────────────────────────
  function toDate(v) {
    return v instanceof Date ? v : new Date(v);
  }

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  function formatDuration(ms) {
    if (ms < 0) ms = 0;
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return `${pad(h)}:${pad(m)}:${pad(sec)}`;
  }

  function msToHours(ms) {
    return ms / 3600000;
  }

  function hoursToMs(h) {
    return h * 3600000;
  }

  function formatHours(h) {
    if (!Number.isFinite(h)) return '0:00';
    const sign = h < 0 ? '−' : '';
    const totalMin = Math.round(Math.abs(h) * 60);
    return `${sign}${Math.floor(totalMin / 60)}:${pad(totalMin % 60)}`;
  }

  /** Acepta "1:30" (h:mm) o "1.5" (decimal legacy) → horas decimales */
  function parseHoursInput(v) {
    const s = String(v ?? '').trim().replace(',', '.');
    if (!s) return NaN;
    if (s.includes(':')) {
      const neg = s.startsWith('-') || s.startsWith('−');
      const [hh, mm] = s.replace(/^[-−]/, '').split(':');
      const m = Number(mm);
      if (!/^\d*$/.test(hh) || !Number.isFinite(m) || m < 0 || m > 59) return NaN;
      const val = (Number(hh) || 0) + m / 60;
      return neg ? -val : val;
    }
    return Number(s);
  }

  function formatDateTime(iso) {
    const d = toDate(iso);
    return d.toLocaleString('es-UY', {
      weekday: 'short', day: '2-digit', month: 'short',
      hour: '2-digit', minute: '2-digit'
    });
  }

  function formatTime(iso) {
    const d = toDate(iso);
    return d.toLocaleTimeString('es-UY', { hour: '2-digit', minute: '2-digit' });
  }

  function formatDate(iso) {
    const d = toDate(iso);
    return d.toLocaleDateString('es-UY', { weekday: 'short', day: '2-digit', month: 'short' });
  }

  function startOfDay(d) {
    const x = new Date(d);
    x.setHours(0, 0, 0, 0);
    return x;
  }

  function endOfDay(d) {
    const x = new Date(d);
    x.setHours(23, 59, 59, 999);
    return x;
  }

  /** ISO week key: YYYY-Www */
  function weekKey(date = new Date()) {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
    const week1 = new Date(d.getFullYear(), 0, 4);
    const weekNo = 1 + Math.round(((d - week1) / 86400000 - 3 + ((week1.getDay() + 6) % 7)) / 7);
    return `${d.getFullYear()}-W${pad(weekNo)}`;
  }

  function weekBounds(key) {
    // key: YYYY-Www → Mon 00:00 – Sun 23:59:59
    const [yStr, wStr] = key.split('-W');
    const year = Number(yStr);
    const week = Number(wStr);
    const simple = new Date(year, 0, 1 + (week - 1) * 7);
    const dow = simple.getDay();
    const mon = new Date(simple);
    const diff = dow <= 4 ? dow - 1 : dow - 8;
    mon.setDate(simple.getDate() - (dow === 0 ? 6 : dow - 1));
    mon.setHours(0, 0, 0, 0);
    // recompute properly from Thursday rule
    const jan4 = new Date(year, 0, 4);
    const jan4Day = (jan4.getDay() + 6) % 7; // 0=Mon
    const week1Mon = new Date(jan4);
    week1Mon.setDate(jan4.getDate() - jan4Day);
    week1Mon.setHours(0, 0, 0, 0);
    const start = new Date(week1Mon);
    start.setDate(week1Mon.getDate() + (week - 1) * 7);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    end.setHours(23, 59, 59, 999);
    return { start, end };
  }

  function formatWeekRange(key) {
    const { start, end } = weekBounds(key);
    const opts = { day: '2-digit', month: 'short' };
    return `${start.toLocaleDateString('es-UY', opts)} – ${end.toLocaleDateString('es-UY', opts)} · ${key}`;
  }

  function sessionMs(session, now = Date.now()) {
    const a = toDate(session.clockIn).getTime();
    const b = session.clockOut ? toDate(session.clockOut).getTime() : now;
    return Math.max(0, b - a);
  }

  function sessionHours(session, now = Date.now()) {
    return msToHours(sessionMs(session, now));
  }

  /** Hours worked in a date range (includes open session portion) */
  function hoursInRange(from, to, now = Date.now()) {
    let total = 0;
    for (const s of state.sessions) {
      const a = toDate(s.clockIn).getTime();
      const b = toDate(s.clockOut).getTime();
      const start = Math.max(a, from.getTime());
      const end = Math.min(b, to.getTime());
      if (end > start) total += end - start;
    }
    if (state.activeSession) {
      const a = toDate(state.activeSession.clockIn).getTime();
      const b = now;
      const start = Math.max(a, from.getTime());
      const end = Math.min(b, to.getTime());
      if (end > start) total += end - start;
    }
    return msToHours(total);
  }

  function currentWeekHours(now = Date.now()) {
    const key = weekKey(new Date(now));
    const { start, end } = weekBounds(key);
    return hoursInRange(start, end, now);
  }

  function todayHours(now = Date.now()) {
    const d = new Date(now);
    return hoursInRange(startOfDay(d), endOfDay(d), now);
  }

  function bankBalance() {
    let bal = Number(state.config.initialBankHours) || 0;
    for (const tx of state.bankTx) {
      bal += Number(tx.hours) || 0;
    }
    return bal;
  }

  // ─── Week settlement (overtime → bank) ─────────────────────
  function settlePastWeeks(silent = false) {
    const current = weekKey();
    const weekSet = new Set();

    for (const s of state.sessions) {
      weekSet.add(weekKey(s.clockIn));
      if (s.clockOut) weekSet.add(weekKey(s.clockOut));
    }

    const goal = Number(state.config.weeklyGoalHours) || 0;
    let credited = 0;
    let count = 0;

    const sorted = [...weekSet].filter((k) => k < current).sort();
    for (const key of sorted) {
      if (state.settledWeeks.includes(key)) continue;
      const { start, end } = weekBounds(key);
      const worked = hoursInRange(start, end);
      const surplus = Math.max(0, worked - goal);
      if (surplus > 0.001) {
        state.bankTx.unshift({
          id: uid(),
          type: 'overtime_credit',
          hours: Math.round(surplus * 100) / 100,
          note: `Excedente semana ${key} (${formatHours(worked)}h / meta ${formatHours(goal)}h)`,
          weekKey: key,
          createdAt: new Date().toISOString()
        });
        credited += surplus;
        audit('week_settle', `Semana ${key}: +${formatHours(surplus)}h al banco`, {
          weekKey: key, worked, surplus, goal
        });
      } else {
        audit('week_settle', `Semana ${key}: sin excedente (${formatHours(worked)}h)`, {
          weekKey: key, worked, surplus: 0, goal
        });
      }
      state.settledWeeks.push(key);
      count++;
    }

    if (count > 0) {
      save();
      if (!silent) {
        toast(credited > 0
          ? `Semanas cerradas: +${formatHours(credited)}h al banco`
          : `${count} semana(s) cerrada(s) sin excedente`);
      }
    }
    return count;
  }

  // ─── Clock in / out ────────────────────────────────────────
  function clockIn() {
    if (state.activeSession) return;
    const now = new Date().toISOString();
    state.activeSession = { clockIn: now };
    audit('clock_in', `Entrada a trabajar · ${formatDateTime(now)}`);
    save();
    render();
    toast('¡Entrada registrada!');
    if (navigator.vibrate) navigator.vibrate(30);
  }

  function clockOut() {
    if (!state.activeSession) return;
    const clockIn = state.activeSession.clockIn;
    const clockOut = new Date().toISOString();
    const session = {
      id: uid(),
      clockIn,
      clockOut,
      note: '',
      manual: false,
      edited: false,
      createdAt: clockOut,
      updatedAt: clockOut
    };
    state.sessions.unshift(session);
    state.activeSession = null;
    const h = sessionHours(session);
    audit('clock_out', `Salida · ${formatHours(h)} h · ${formatDateTime(clockIn)} → ${formatDateTime(clockOut)}`, {
      sessionId: session.id, hours: h
    });
    settlePastWeeks(true);
    save();
    render();
    toast(`Salida: ${formatHours(h)} h trabajadas`);
    if (navigator.vibrate) navigator.vibrate([20, 40, 20]);
  }

  function toggleClock() {
    if (state.activeSession) clockOut();
    else clockIn();
  }

  // ─── Sessions CRUD ─────────────────────────────────────────
  function upsertSession(data, existingId = null) {
    const clockIn = new Date(data.clockIn).toISOString();
    const clockOut = new Date(data.clockOut).toISOString();
    if (toDate(clockOut) <= toDate(clockIn)) {
      toast('La salida debe ser posterior a la entrada');
      return false;
    }
    const now = new Date().toISOString();
    if (existingId) {
      const idx = state.sessions.findIndex((s) => s.id === existingId);
      if (idx === -1) return false;
      const prev = { ...state.sessions[idx] };
      state.sessions[idx] = {
        ...state.sessions[idx],
        clockIn,
        clockOut,
        note: data.note || '',
        edited: true,
        updatedAt: now
      };
      audit('edit_session', `Editó fichaje ${formatDateTime(clockIn)} → ${formatDateTime(clockOut)}`, {
        sessionId: existingId,
        before: { clockIn: prev.clockIn, clockOut: prev.clockOut, note: prev.note },
        after: { clockIn, clockOut, note: data.note || '' }
      });
      // Unsettle week so it can re-credit if needed? Safer: leave settled; user can use manual bank.
    } else {
      const session = {
        id: uid(),
        clockIn,
        clockOut,
        note: data.note || '',
        manual: true,
        edited: false,
        createdAt: now,
        updatedAt: now
      };
      state.sessions.unshift(session);
      audit('add_session', `Fichaje manual · ${formatDateTime(clockIn)} → ${formatDateTime(clockOut)}`, {
        sessionId: session.id
      });
    }
    state.sessions.sort((a, b) => toDate(b.clockIn) - toDate(a.clockIn));
    save();
    render();
    toast(existingId ? 'Fichaje actualizado' : 'Fichaje agregado');
    return true;
  }

  function deleteSession(id) {
    const s = state.sessions.find((x) => x.id === id);
    if (!s) return;
    if (!confirm('¿Borrar este fichaje? Quedará en el log de auditoría.')) return;
    state.sessions = state.sessions.filter((x) => x.id !== id);
    audit('delete_session', `Borró fichaje ${formatDateTime(s.clockIn)} → ${formatDateTime(s.clockOut)}`, {
      sessionId: id, snapshot: s
    });
    save();
    render();
    toast('Fichaje eliminado');
  }

  // ─── Bank redeem ───────────────────────────────────────────
  function redeemHours(hours, note) {
    const h = Number(hours);
    if (!Number.isFinite(h) || h <= 0) {
      toast('Ingresá un número de horas válido');
      return false;
    }
    const bal = bankBalance();
    if (h > bal + 0.001) {
      toast(`Solo tenés ${formatHours(bal)} h en el banco`);
      return false;
    }
    state.bankTx.unshift({
      id: uid(),
      type: 'redeem',
      hours: -Math.round(h * 100) / 100,
      note: note || 'Tiempo libre',
      weekKey: null,
      createdAt: new Date().toISOString()
    });
    audit('redeem', `Canjeó ${formatHours(h)} h · ${note || 'Tiempo libre'}`, { hours: h, note });
    save();
    render();
    toast(`Canjeado: −${formatHours(h)} h`);
    return true;
  }

  // ─── Config ────────────────────────────────────────────────
  function saveConfig(cfg) {
    const before = { ...state.config };
    state.config = {
      weeklyGoalHours: Math.max(0, parseHoursInput(cfg.weeklyGoalHours) || 0),
      workDays: Array.isArray(cfg.workDays) ? cfg.workDays.map(Number).sort() : [1, 2, 3, 4],
      initialBankHours: parseHoursInput(cfg.initialBankHours) || 0,
      name: String(cfg.name || '').slice(0, 40)
    };
    audit('config_change', 'Actualizó configuración', { before, after: { ...state.config } });
    save();
    render();
    toast('Configuración guardada');
  }

  // ─── UI: Toast / Modal ─────────────────────────────────────
  let toastTimer = null;
  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('opacity-0');
    el.classList.add('opacity-100');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.add('opacity-0');
      el.classList.remove('opacity-100');
    }, 2600);
  }

  function openModal(title, bodyHtml) {
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = bodyHtml;
    const root = document.getElementById('modal-root');
    root.classList.remove('hidden');
    root.classList.add('flex');
    lucide.createIcons({ nodes: [document.getElementById('modal-panel')] });
  }

  function closeModal() {
    const root = document.getElementById('modal-root');
    root.classList.add('hidden');
    root.classList.remove('flex');
    document.getElementById('modal-body').innerHTML = '';
  }

  function toLocalInputValue(isoOrDate) {
    const d = toDate(isoOrDate || new Date());
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 16);
  }

  function sessionFormHtml(session = null) {
    const cin = session ? toLocalInputValue(session.clockIn) : toLocalInputValue(new Date());
    const cout = session ? toLocalInputValue(session.clockOut) : toLocalInputValue(new Date());
    const note = session ? (session.note || '') : '';
    return `
      <form id="session-form" class="space-y-4">
        <div>
          <label class="block text-xs text-white/50 mb-1">Entrada</label>
          <input name="clockIn" type="datetime-local" required value="${cin}"
            class="w-full bg-void/60 border border-violet/30 rounded-xl px-3 py-3 text-sm focus:outline-none focus:border-violet-light" />
        </div>
        <div>
          <label class="block text-xs text-white/50 mb-1">Salida</label>
          <input name="clockOut" type="datetime-local" required value="${cout}"
            class="w-full bg-void/60 border border-violet/30 rounded-xl px-3 py-3 text-sm focus:outline-none focus:border-violet-light" />
        </div>
        <div>
          <label class="block text-xs text-white/50 mb-1">Nota (opcional)</label>
          <input name="note" type="text" maxlength="120" value="${escapeAttr(note)}" placeholder="Ej. reunión externa"
            class="w-full bg-void/60 border border-violet/30 rounded-xl px-3 py-3 text-sm focus:outline-none focus:border-violet-light" />
        </div>
        <button type="submit" class="w-full py-3 rounded-2xl bg-gradient-to-r from-violet to-violet-soft font-semibold text-sm">
          ${session ? 'Guardar cambios' : 'Agregar fichaje'}
        </button>
        ${session ? `<button type="button" id="btn-delete-session" data-id="${session.id}" class="w-full py-3 rounded-2xl border border-red-500/40 text-red-400 text-sm">Eliminar fichaje</button>` : ''}
      </form>
    `;
  }

  function escapeAttr(s) {
    return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function openSessionModal(session = null) {
    openModal(session ? 'Editar fichaje' : 'Fichaje manual', sessionFormHtml(session));
    const form = document.getElementById('session-form');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const ok = upsertSession({
        clockIn: fd.get('clockIn'),
        clockOut: fd.get('clockOut'),
        note: fd.get('note')
      }, session ? session.id : null);
      if (ok) closeModal();
    });
    const del = document.getElementById('btn-delete-session');
    if (del) {
      del.addEventListener('click', () => {
        deleteSession(del.dataset.id);
        closeModal();
      });
    }
  }

  function openRedeemModal() {
    const bal = bankBalance();
    openModal('Canjear horas libres', `
      <p class="text-sm text-white/50 mb-4">Saldo disponible: <span class="text-violet-light font-semibold tabular-nums">${formatHours(bal)} h</span></p>
      <form id="redeem-form" class="space-y-4">
        <div>
          <label class="block text-xs text-white/50 mb-1">Horas a canjear (h:mm, ej. 1:30)</label>
          <input name="hours" type="text" placeholder="1:30" pattern="[0-9]+([:.,][0-9]+)?" required inputmode="numeric"
            class="w-full bg-void/60 border border-violet/30 rounded-xl px-3 py-3 text-lg tabular-nums focus:outline-none focus:border-violet-light" />
        </div>
        <div>
          <label class="block text-xs text-white/50 mb-1">Nota / motivo</label>
          <input name="note" type="text" maxlength="160" required placeholder="Ej. Salida médica el martes"
            class="w-full bg-void/60 border border-violet/30 rounded-xl px-3 py-3 text-sm focus:outline-none focus:border-violet-light" />
        </div>
        <button type="submit" class="w-full py-3 rounded-2xl bg-gradient-to-r from-violet to-violet-soft font-semibold text-sm">
          Confirmar canje
        </button>
      </form>
    `);
    document.getElementById('redeem-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      if (redeemHours(parseHoursInput(fd.get('hours')), fd.get('note'))) closeModal();
    });
  }

  // ─── Render ────────────────────────────────────────────────
  function render() {
    settlePastWeeks(true);
    renderHome();
    renderBank();
    renderHistory();
    renderConfig();
    lucide.createIcons();
  }

  function renderHome() {
    const now = Date.now();
    const key = weekKey();
    const goal = Number(state.config.weeklyGoalHours) || 0;
    const worked = currentWeekHours(now);
    const remaining = Math.max(0, goal - worked);
    const overtime = Math.max(0, worked - goal);
    const pct = goal > 0 ? Math.min(100, (worked / goal) * 100) : 0;

    document.getElementById('week-range').textContent = formatWeekRange(key);
    document.getElementById('week-worked').textContent = formatHours(worked);
    document.getElementById('week-goal').textContent = formatHours(goal);
    document.getElementById('week-remaining').textContent = formatHours(remaining) + ' h';

    const otHint = document.getElementById('week-overtime-hint');
    if (overtime > 0.01) {
      otHint.classList.remove('hidden');
      document.getElementById('week-overtime').textContent = formatHours(overtime);
    } else {
      otHint.classList.add('hidden');
    }

    document.getElementById('progress-pct').textContent = Math.round(pct) + '%';
    document.getElementById('progress-bar').style.width = pct + '%';
    const circle = document.getElementById('progress-circle');
    circle.style.strokeDasharray = String(CIRC);
    circle.style.strokeDashoffset = String(CIRC * (1 - pct / 100));
    circle.setAttribute('stroke', overtime > 0 ? '#34D399' : '#A855F7');

    // Clock button
    const btn = document.getElementById('btn-clock');
    const label = document.getElementById('btn-clock-label');
    const status = document.getElementById('clock-status-label');
    const timer = document.getElementById('session-timer');
    const since = document.getElementById('session-since');

    if (state.activeSession) {
      btn.classList.remove('btn-idle');
      btn.classList.add('btn-working');
      label.innerHTML = 'SALIR DEL<br/>TRABAJO';
      status.textContent = 'Trabajando ahora';
      status.classList.add('text-neon');
      timer.classList.remove('hidden');
      since.classList.remove('hidden');
      since.textContent = 'Desde ' + formatDateTime(state.activeSession.clockIn);
      updateTimer();
      startTimer();
      btn.querySelector('[data-lucide]')?.setAttribute('data-lucide', 'log-out');
    } else {
      btn.classList.add('btn-idle');
      btn.classList.remove('btn-working');
      label.innerHTML = 'ENTRAR A<br/>TRABAJAR';
      status.textContent = 'Fuera del trabajo';
      status.classList.remove('text-neon');
      timer.classList.add('hidden');
      since.classList.add('hidden');
      stopTimer();
      btn.querySelector('[data-lucide]')?.setAttribute('data-lucide', 'log-in');
    }

    document.getElementById('today-hours').textContent = formatHours(todayHours(now));
    document.getElementById('home-bank').textContent = formatHours(bankBalance()) + ' h';

    // Today sessions
    const dayStart = startOfDay(new Date());
    const dayEnd = endOfDay(new Date());
    const todayList = state.sessions.filter((s) => {
      const t = toDate(s.clockIn).getTime();
      return t >= dayStart.getTime() && t <= dayEnd.getTime();
    });
    const ul = document.getElementById('today-sessions');
    const empty = document.getElementById('today-empty');
    if (todayList.length === 0 && !state.activeSession) {
      ul.innerHTML = '';
      empty.classList.remove('hidden');
    } else {
      empty.classList.add('hidden');
      let html = '';
      if (state.activeSession && toDate(state.activeSession.clockIn) >= dayStart) {
        html += sessionRowHtml({
          id: 'active',
          clockIn: state.activeSession.clockIn,
          clockOut: null,
          note: 'En curso',
          open: true
        }, true);
      }
      html += todayList.map((s) => sessionRowHtml(s)).join('');
      ul.innerHTML = html;
    }
  }

  function sessionRowHtml(s, noEdit = false) {
    const h = s.open ? sessionHours({ clockIn: s.clockIn, clockOut: null }) : sessionHours(s);
    const out = s.clockOut ? formatTime(s.clockOut) : '…';
    const badges = [];
    if (s.manual) badges.push('<span class="text-[10px] text-violet-light">manual</span>');
    if (s.edited) badges.push('<span class="text-[10px] text-amber-300">editado</span>');
    if (s.open) badges.push('<span class="text-[10px] text-neon">activo</span>');
    return `
      <li class="flex items-center justify-between gap-2 rounded-xl bg-void/40 px-3 py-2.5 border border-white/5">
        <div class="min-w-0">
          <p class="text-sm tabular-nums">${formatTime(s.clockIn)} → ${out}
            <span class="text-white/40 ml-1">${formatHours(h)} h</span>
          </p>
          <p class="text-[11px] text-white/40 truncate">${escapeHtml(s.note || '')} ${badges.join(' ')}</p>
        </div>
        ${noEdit ? '' : `<button type="button" data-edit-session="${s.id}" class="p-2 text-violet-light shrink-0" aria-label="Editar">
          <i data-lucide="pencil" class="w-4 h-4"></i>
        </button>`}
      </li>
    `;
  }

  function updateTimer() {
    if (!state.activeSession) return;
    const ms = Date.now() - toDate(state.activeSession.clockIn).getTime();
    document.getElementById('session-timer').textContent = formatDuration(ms);
  }

  function startTimer() {
    stopTimer();
    timerInterval = setInterval(() => {
      updateTimer();
      // light refresh of week numbers every 30s via full render would be heavy; patch key numbers
      const now = Date.now();
      const goal = Number(state.config.weeklyGoalHours) || 0;
      const worked = currentWeekHours(now);
      document.getElementById('week-worked').textContent = formatHours(worked);
      document.getElementById('week-remaining').textContent = formatHours(Math.max(0, goal - worked)) + ' h';
      document.getElementById('today-hours').textContent = formatHours(todayHours(now));
      const pct = goal > 0 ? Math.min(100, (worked / goal) * 100) : 0;
      document.getElementById('progress-pct').textContent = Math.round(pct) + '%';
      document.getElementById('progress-bar').style.width = pct + '%';
      const circle = document.getElementById('progress-circle');
      circle.style.strokeDashoffset = String(CIRC * (1 - pct / 100));
    }, 1000);
  }

  function stopTimer() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
  }

  function renderBank() {
    const bal = bankBalance();
    document.getElementById('bank-balance').textContent = formatHours(bal);
    const list = document.getElementById('bank-tx-list');
    const empty = document.getElementById('bank-tx-empty');
    if (state.bankTx.length === 0 && !(Number(state.config.initialBankHours) > 0)) {
      list.innerHTML = '';
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');
    const items = [];
    if (Number(state.config.initialBankHours) !== 0) {
      items.push({
        type: 'initial',
        hours: Number(state.config.initialBankHours),
        note: 'Saldo inicial (configuración)',
        createdAt: null
      });
    }
    items.push(...state.bankTx);
    list.innerHTML = items.map((tx) => {
      const positive = tx.hours >= 0;
      const color = positive ? 'text-neon' : 'text-amber-300';
      const sign = positive ? '+' : '';
      const typeLabel = {
        overtime_credit: 'Excedente semanal',
        redeem: 'Canje / tiempo libre',
        initial: 'Saldo inicial',
        manual_adjust: 'Ajuste manual'
      }[tx.type] || tx.type;
      return `
        <li class="rounded-xl bg-void/40 px-3 py-3 border border-white/5">
          <div class="flex justify-between items-start gap-2">
            <div class="min-w-0">
              <p class="text-sm font-medium">${escapeHtml(typeLabel)}</p>
              <p class="text-[11px] text-white/40 truncate">${escapeHtml(tx.note || '')}</p>
              ${tx.createdAt ? `<p class="text-[10px] text-white/30 mt-0.5">${formatDateTime(tx.createdAt)}</p>` : ''}
            </div>
            <span class="tabular-nums font-semibold ${color} shrink-0">${sign}${formatHours(tx.hours)} h</span>
          </div>
        </li>
      `;
    }).join('');
  }

  function renderHistory() {
    // filters visibility
    document.getElementById('hist-sessions').classList.toggle('hidden', histFilter !== 'sessions');
    document.getElementById('hist-weeks').classList.toggle('hidden', histFilter !== 'weeks');
    document.getElementById('hist-audit').classList.toggle('hidden', histFilter !== 'audit');
    document.querySelectorAll('.hist-filter').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.histFilter === histFilter);
    });

    // all sessions
    const all = document.getElementById('all-sessions-list');
    const emptyS = document.getElementById('all-sessions-empty');
    if (state.sessions.length === 0) {
      all.innerHTML = '';
      emptyS.classList.remove('hidden');
    } else {
      emptyS.classList.add('hidden');
      // group by day
      const groups = {};
      for (const s of state.sessions) {
        const k = startOfDay(toDate(s.clockIn)).toISOString();
        if (!groups[k]) groups[k] = [];
        groups[k].push(s);
      }
      all.innerHTML = Object.keys(groups).map((k) => {
        const daySessions = groups[k];
        const dayH = daySessions.reduce((a, s) => a + sessionHours(s), 0);
        return `
          <li class="glass rounded-2xl p-3 space-y-2">
            <div class="flex justify-between text-xs text-white/50 px-1">
              <span>${formatDate(k)}</span>
              <span class="tabular-nums">${formatHours(dayH)} h</span>
            </div>
            <ul class="space-y-2">
              ${daySessions.map((s) => sessionRowHtml(s)).join('')}
            </ul>
          </li>
        `;
      }).join('');
    }

    // weeks
    const weekMap = {};
    for (const s of state.sessions) {
      const wk = weekKey(s.clockIn);
      if (!weekMap[wk]) weekMap[wk] = 0;
      weekMap[wk] += sessionHours(s);
    }
    const cur = weekKey();
    if (!weekMap[cur]) weekMap[cur] = currentWeekHours();
    else weekMap[cur] = currentWeekHours();

    const goal = Number(state.config.weeklyGoalHours) || 0;
    const weeksList = document.getElementById('weeks-list');
    const keys = Object.keys(weekMap).sort().reverse();
    weeksList.innerHTML = keys.map((k) => {
      const w = weekMap[k];
      const rem = Math.max(0, goal - w);
      const ot = Math.max(0, w - goal);
      const settled = state.settledWeeks.includes(k);
      return `
        <li class="glass rounded-2xl p-4">
          <div class="flex justify-between items-start">
            <div>
              <p class="text-sm font-medium">${formatWeekRange(k)}</p>
              <p class="text-xs text-white/40 mt-1">${k === cur ? 'Semana actual' : (settled ? 'Cerrada' : 'Pendiente de cierre')}</p>
            </div>
            <span class="text-lg font-bold tabular-nums text-violet-light">${formatHours(w)} h</span>
          </div>
          <div class="mt-2 flex gap-3 text-[11px] text-white/45">
            <span>Meta ${formatHours(goal)} h</span>
            <span>Rest. ${formatHours(rem)} h</span>
            ${ot > 0 ? `<span class="text-neon">+${formatHours(ot)} extra</span>` : ''}
          </div>
        </li>
      `;
    }).join('') || '<p class="text-xs text-white/40 text-center py-4">Sin datos semanales.</p>';

    // audit
    const auditUl = document.getElementById('audit-list');
    const auditEmpty = document.getElementById('audit-empty');
    if (state.auditLog.length === 0) {
      auditUl.innerHTML = '';
      auditEmpty.classList.remove('hidden');
    } else {
      auditEmpty.classList.add('hidden');
      auditUl.innerHTML = state.auditLog.slice(0, 100).map((a) => `
        <li class="rounded-xl bg-void/40 px-3 py-2.5 border border-white/5">
          <div class="flex justify-between gap-2">
            <span class="text-[10px] uppercase tracking-wide text-violet-light/80">${escapeHtml(a.action)}</span>
            <span class="text-[10px] text-white/30 tabular-nums shrink-0">${formatDateTime(a.at)}</span>
          </div>
          <p class="text-sm text-white/80 mt-0.5">${escapeHtml(a.detail)}</p>
        </li>
      `).join('');
    }
  }

  function renderConfig() {
    document.getElementById('cfg-goal').value = formatHours(state.config.weeklyGoalHours);
    document.getElementById('cfg-initial-bank').value = formatHours(state.config.initialBankHours);
    document.getElementById('cfg-name').value = state.config.name || '';

    const days = document.getElementById('cfg-days');
    days.innerHTML = [1, 2, 3, 4, 5, 6, 0].map((d) => {
      // display Mon–Sun order: 1..6,0
      const active = state.config.workDays.includes(d);
      return `<button type="button" data-day="${d}" class="day-chip chip ${active ? 'active' : ''} rounded-xl py-2 text-[11px] font-medium">${DAY_LABELS[d]}</button>`;
    }).join('');
  }

  // ─── Tabs ──────────────────────────────────────────────────
  const TAB_TITLES = {
    home: 'Inicio',
    bank: 'Banco de horas',
    history: 'Historial',
    config: 'Configuración'
  };

  function switchTab(tab) {
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    document.getElementById('tab-' + tab)?.classList.add('active');
    document.querySelectorAll('.nav-item').forEach((n) => {
      n.classList.toggle('active', n.dataset.tab === tab);
    });
    document.getElementById('header-title').textContent = TAB_TITLES[tab] || '';
    if (tab === 'home') renderHome();
    if (tab === 'bank') renderBank();
    if (tab === 'history') renderHistory();
    if (tab === 'config') renderConfig();
    lucide.createIcons();
    window.scrollTo(0, 0);
  }

  // ─── Export / Import / Reset ───────────────────────────────
  function exportData() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `control-horas-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    audit('export', 'Exportó backup JSON');
    save();
    toast('Backup exportado');
  }

  function importData(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (!data || typeof data !== 'object' || !data.config) {
          toast('Archivo inválido');
          return;
        }
        if (!confirm('Esto reemplaza todos los datos actuales. ¿Continuar?')) return;
        state = {
          ...DEFAULT_STATE(),
          ...data,
          config: { ...DEFAULT_STATE().config, ...(data.config || {}) }
        };
        audit('import', 'Importó backup JSON', { file: file.name });
        save();
        render();
        toast('Backup importado');
      } catch {
        toast('No se pudo leer el JSON');
      }
    };
    reader.readAsText(file);
  }

  function resetAll() {
    if (!confirm('¿Borrar TODOS los datos? Esta acción no se puede deshacer (exportá un backup antes).')) return;
    if (!confirm('Confirmá una vez más: se borrarán fichajes, banco y logs.')) return;
    state = DEFAULT_STATE();
    save();
    render();
    toast('Datos borrados');
  }

  // ─── Events ────────────────────────────────────────────────
  function bindEvents() {
    document.getElementById('btn-clock').addEventListener('click', toggleClock);

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    document.getElementById('btn-go-bank').addEventListener('click', () => switchTab('bank'));
    document.getElementById('btn-redeem').addEventListener('click', openRedeemModal);
    document.getElementById('btn-add-session').addEventListener('click', () => openSessionModal());
    document.getElementById('btn-add-session-hist').addEventListener('click', () => openSessionModal());

    document.getElementById('modal-close').addEventListener('click', closeModal);
    document.getElementById('modal-root').addEventListener('click', (e) => {
      if (e.target.id === 'modal-root') closeModal();
    });

    document.addEventListener('click', (e) => {
      const editBtn = e.target.closest('[data-edit-session]');
      if (editBtn) {
        const s = state.sessions.find((x) => x.id === editBtn.dataset.editSession);
        if (s) openSessionModal(s);
      }
    });

    document.querySelectorAll('.hist-filter').forEach((btn) => {
      btn.addEventListener('click', () => {
        histFilter = btn.dataset.histFilter;
        renderHistory();
        lucide.createIcons();
      });
    });

    document.getElementById('cfg-days').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-day]');
      if (!chip) return;
      const day = Number(chip.dataset.day);
      const set = new Set(state.config.workDays);
      if (set.has(day)) set.delete(day);
      else set.add(day);
      // visual only until save
      chip.classList.toggle('active');
      chip.dataset.pending = '1';
    });

    document.getElementById('btn-save-config').addEventListener('click', () => {
      const days = [...document.querySelectorAll('#cfg-days [data-day].active')].map((el) => Number(el.dataset.day));
      saveConfig({
        weeklyGoalHours: document.getElementById('cfg-goal').value,
        workDays: days.length ? days : [1, 2, 3, 4],
        initialBankHours: document.getElementById('cfg-initial-bank').value,
        name: document.getElementById('cfg-name').value
      });
    });

    document.getElementById('btn-export').addEventListener('click', exportData);
    document.getElementById('input-import').addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) importData(f);
      e.target.value = '';
    });
    document.getElementById('btn-settle-week').addEventListener('click', () => {
      const n = settlePastWeeks(false);
      if (n === 0) toast('No hay semanas pendientes de cerrar');
      render();
    });
    document.getElementById('btn-reset').addEventListener('click', resetAll);

    // Online badge
    const badge = document.getElementById('online-badge');
    const syncBadge = () => {
      badge.textContent = navigator.onLine ? 'Listo · offline OK' : 'Modo offline';
    };
    window.addEventListener('online', syncBadge);
    window.addEventListener('offline', syncBadge);
    syncBadge();

    // Visibility: resync timer when returning
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        state = load(); // re-read in case multi-tab
        render();
      }
    });
  }

  // ─── Service Worker + install hint ─────────────────────────
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').then((reg) => {
        // Forzar update del SW offline-first
        reg.update().catch(() => {});
        if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      }).catch((err) => {
        console.warn('SW registration failed', err);
      });
    });
  }

  /** Banner: instalá la app (una sola vez con internet). Después funciona sin red. */
  function setupInstallHint() {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;

    if (isStandalone) return;

    // No mostrar si ya lo cerró
    if (localStorage.getItem('ch_hide_install_hint') === '1') return;

    const bar = document.createElement('div');
    bar.id = 'install-hint';
    bar.className =
      'mx-4 mt-2 mb-1 rounded-2xl px-3 py-2.5 text-xs leading-snug border border-violet/40 bg-violet/15 text-violet-light flex gap-2 items-start';
    bar.innerHTML = `
      <span class="flex-1">
        <strong class="text-white">Para usarla en el trabajo sin Wi‑Fi de casa:</strong>
        instalá la app en la pantalla de inicio (Chrome: menú → Instalar app · iPhone: Compartir → Agregar a inicio).
        Después funciona 100% offline.
      </span>
      <button type="button" id="install-hint-close" class="shrink-0 text-white/50 text-lg leading-none px-1" aria-label="Cerrar">×</button>
    `;
    const header = document.querySelector('header');
    if (header && header.parentNode) {
      header.insertAdjacentElement('afterend', bar);
      document.getElementById('install-hint-close').addEventListener('click', () => {
        localStorage.setItem('ch_hide_install_hint', '1');
        bar.remove();
      });
    }
  }

  // ─── Boot ──────────────────────────────────────────────────
  function boot() {
    bindEvents();
    settlePastWeeks(true);
    render();
    registerSW();
    setupInstallHint();

    // Personalize header if name set
    if (state.config.name) {
      document.getElementById('header-title').textContent =
        'Hola, ' + state.config.name;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
