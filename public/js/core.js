// Shared state, storage helpers, formatting utilities, and render dispatcher.

export const ANDROID_PACKAGE = 'com.htidev.padelamericano';
export const TWA_SESSION_KEY = 'americano_twa_session';
export const TWA_INSTALLED_KEY = 'americano_twa_installed';
export const HISTORY_KEY = 'americano_history_v1';
export const POLL_HISTORY_KEY = 'americano_poll_history_v1';
export const RECENT_PLAYERS_KEY = 'americano_recent_players_v1';
export const BILL_PREFS_KEY = 'americano_bill_prefs_v1';
export const VOTER_TOKEN_KEY = 'americano_voter_token_v1';
export const PADELKINETICS_KEY = 'americano_padelkinetics';
export const MAX_HISTORY = 100;
export const MAX_POLL_HISTORY = 50;
export const MAX_RECENT_PLAYERS = 30;
export const POINT_PRESETS = [16, 21, 24, 32];
export const CURRENCIES = ['R', '$', '€', '£'];

export const ICON_X = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

function detectAndroidApp() {
  try {
    if (document.referrer && document.referrer.indexOf('android-app://' + ANDROID_PACKAGE) === 0) {
      sessionStorage.setItem(TWA_SESSION_KEY, '1');
      localStorage.setItem(TWA_INSTALLED_KEY, '1');
      return true;
    }
    if (sessionStorage.getItem(TWA_SESSION_KEY) === '1') return true;
    const standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
    if (standalone && localStorage.getItem(TWA_INSTALLED_KEY) === '1') return true;
  } catch (e) {}
  return false;
}

export const isAndroidApp = detectAndroidApp();
if (isAndroidApp && navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().catch(() => {});
}

export function loadBillPrefs() {
  try {
    const raw = localStorage.getItem(BILL_PREFS_KEY);
    if (!raw) return { currency: 'R', paymentNote: '', defaultPlayerName: '' };
    const parsed = JSON.parse(raw);
    return {
      currency: typeof parsed.currency === 'string' && parsed.currency ? parsed.currency : 'R',
      paymentNote: typeof parsed.paymentNote === 'string' ? parsed.paymentNote : '',
      defaultPlayerName: typeof parsed.defaultPlayerName === 'string' ? parsed.defaultPlayerName : '',
    };
  } catch {
    return { currency: 'R', paymentNote: '', defaultPlayerName: '' };
  }
}

export function saveBillPrefs(patch) {
  try {
    const current = loadBillPrefs();
    localStorage.setItem(BILL_PREFS_KEY, JSON.stringify({ ...current, ...patch }));
  } catch {}
}

export function getOrCreateVoterToken() {
  try {
    let token = localStorage.getItem(VOTER_TOKEN_KEY);
    if (token && /^[a-zA-Z0-9_-]{8,64}$/.test(token)) return token;
    const arr = new Uint8Array(12);
    crypto.getRandomValues(arr);
    token = 'v_' + Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(VOTER_TOKEN_KEY, token);
    return token;
  } catch {
    return 'v_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
  }
}

export function makeShortId(prefix = 'id') {
  return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
}

export function makeDefaultBill(overrides = {}) {
  const prefs = loadBillPrefs();
  return {
    enabled: true,
    currency: prefs.currency || 'R',
    pricingMode: 'perCourt',
    courtCost: 0,
    totalCost: 0,
    perCourtCosts: [],
    courtsOverride: null,
    rounding: 0,
    paymentNote: prefs.paymentNote || '',
    bookedBy: '',
    extras: [],
    chargedOverrides: {},
    payments: {},
    ...overrides,
  };
}

export function makeDefaultPollForm() {
  const prefs = loadBillPrefs();
  return {
    title: '',
    dateTime: '',
    durationMins: 90,
    format: 'americano',
    pointsPerMatch: 24,
    notes: '',
    locationMode: 'fixed', // 'fixed' | 'poll'
    fixedVenue: { id: 'loc_1', name: '', courtCost: '' },
    pollVenues: [
      { id: 'loc_1', name: '', courtCost: '' },
      { id: 'loc_2', name: '', courtCost: '' },
    ],
    currency: prefs.currency || 'R',
    creatorName: prefs.defaultPlayerName || '',
    creatorRsvp: true,
    error: '',
    submitting: false,
  };
}

export const state = {
  screen: 'setup', // 'setup' | 'tournament' | 'history' | 'pollCreate' | 'pollView'
  // Tournament setup / active tournament
  players: [],
  courts: 2,
  pointsPerMatch: 24,
  customPoints: false,
  format: 'americano',
  targetRounds: 8,
  venue: '',
  rounds: [],
  scores: [],
  activeRound: 0,
  tournamentId: null,
  pollId: null,
  bill: null,
  localId: null,
  isArchived: false,
  editToken: null,
  adminCode: null,
  isCreator: false,
  isViewer: false,
  createdAt: null,
  // Set once it's known that PadelKinetics is on this phone
  hasPadelKinetics: false,
  // A result from PadelKinetics that nobody has saved yet
  incomingScore: null,
  // Scores that didn't reach the server, by "<round>.<match>". They go along with the next one.
  unsavedScores: new Map(),
  tournamentTab: 'matches', // 'matches' | 'costs'
  standingsSort: 'points', // 'points' | 'avg'
  showPasteDrawer: false,
  pasteDraft: '',
  renameOld: '',
  renameNew: '',
  // Round timer
  timer: {
    durationMins: 15,
    remainingSec: 15 * 60,
    running: false,
    endAt: null,
    done: false,
    expanded: false,
  },
  // Poll create form
  pollForm: makeDefaultPollForm(),
  // Active poll view
  poll: null,
  pollResponses: [],
  pollIdCurrent: null,
  pollEditToken: null,
  pollAdminCode: null,
  pollIsCreator: false,
  pollIsViewer: true,
  pollRsvpDraft: null,
  pollManualName: '',
  pollManualStatus: 'in',
  pollShowDecisionEdit: false,
  // Bill UI ephemeral draft state
  extraDraft: {
    label: '',
    amount: '',
    split: 'shared',
    players: [],
    paidBy: '',
  },
  showAddExtra: false,
};

export function resetTournamentFields() {
  state.players = [];
  state.courts = 2;
  state.pointsPerMatch = 24;
  state.customPoints = false;
  state.format = 'americano';
  state.targetRounds = 8;
  state.venue = '';
  state.rounds = [];
  state.scores = [];
  state.activeRound = 0;
  state.tournamentId = null;
  state.pollId = null;
  state.bill = null;
  state.localId = null;
  state.isArchived = false;
  state.editToken = null;
  state.adminCode = null;
  state.isCreator = false;
  state.isViewer = false;
  state.createdAt = null;
  state.incomingScore = null;
  state.unsavedScores.clear();
  state.tournamentTab = 'matches';
  state.standingsSort = 'points';
  state.showPasteDrawer = false;
  state.pasteDraft = '';
  state.renameOld = '';
  state.renameNew = '';
}

// --- Local storage helpers (enabled on BOTH web and Android!) ---

export function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function writeHistory(list) {
  const trimmed = list.slice(0, MAX_HISTORY);
  while (trimmed.length > 0) {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(trimmed));
      return;
    } catch {
      trimmed.pop();
    }
  }
  try { localStorage.removeItem(HISTORY_KEY); } catch {}
}

export function findHistoryEntry(key) {
  if (!key) return null;
  const list = loadHistory();
  return list.find(item => item.key === key || item.tournamentId === key) || null;
}

export function loadPollHistory() {
  try {
    const raw = localStorage.getItem(POLL_HISTORY_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function writePollHistory(list) {
  const trimmed = list.slice(0, MAX_POLL_HISTORY);
  try {
    localStorage.setItem(POLL_HISTORY_KEY, JSON.stringify(trimmed));
  } catch {}
}

export function savePollToHistory(poll, responses = []) {
  if (!poll || !poll.id) return;
  const inCount = responses.filter(r => r.status === 'in').length;
  const entry = {
    id: poll.id,
    title: poll.title || 'Padel Session',
    dateTime: poll.dateTime || '',
    locationSummary: poll.locations ? poll.locations.map(l => l.name).join(', ') : '',
    inCount,
    tournamentId: poll.tournamentId || null,
    updatedAt: new Date().toISOString(),
  };
  const list = loadPollHistory().filter(item => item.id !== poll.id);
  list.unshift(entry);
  writePollHistory(list);
}

export function removePollFromHistory(id) {
  const list = loadPollHistory().filter(item => item.id !== id);
  writePollHistory(list);
}

export function loadRecentPlayers() {
  try {
    const raw = localStorage.getItem(RECENT_PLAYERS_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter(p => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

export function rememberPlayers(names = []) {
  if (!names.length) return;
  const existing = loadRecentPlayers();
  const seen = new Set();
  const merged = [];
  for (const name of [...names, ...existing]) {
    if (typeof name !== 'string') continue;
    const trimmed = name.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(trimmed);
  }
  try {
    localStorage.setItem(RECENT_PLAYERS_KEY, JSON.stringify(merged.slice(0, MAX_RECENT_PLAYERS)));
  } catch {}
}

// --- Escaping, clipboard, share, toast, dates ---

export function esc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function escAttr(str) {
  return esc(str);
}

// Produces an HTML-escaped double-quoted JS string literal safe for inline handlers
// even when input contains backslashes, apostrophes, quotes, or newlines.
export function jsArg(str) {
  return esc(JSON.stringify(String(str == null ? '' : str)));
}

let toastTimer = null;
export function showToast(msg, ms = 2200) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.remove('show'); }, ms);
}

export function copyText(text, doneMsg = 'Copied!') {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      showToast(doneMsg);
    }).catch(() => { showToast(text, 8000); });
  } else {
    showToast(text, 8000);
  }
}

export function shareOrCopy({ title, text, url, doneMsg = 'Copied!' }) {
  if (navigator.share) {
    const payload = {};
    if (title) payload.title = title;
    if (text) payload.text = text;
    if (url) payload.url = url;
    navigator.share(payload).catch(err => {
      if (err && err.name === 'AbortError') return;
      copyText(text || url || '', doneMsg);
    });
    return;
  }
  copyText(text || url || '', doneMsg);
}

export function formatHistoryDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return 'Today, ' + time;
  const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (d.getFullYear() === yest.getFullYear() &&
    d.getMonth() === yest.getMonth() &&
    d.getDate() === yest.getDate()) {
    return 'Yesterday, ' + time;
  }
  return d.toLocaleDateString([], {
    day: 'numeric',
    month: 'short',
    year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  }) + ', ' + time;
}

export function formatSessionDate(dateTime) {
  if (!dateTime) return '';
  const d = new Date(dateTime);
  if (isNaN(d.getTime())) return dateTime;
  return d.toLocaleString([], {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// --- Render registry so modules avoid circular imports ---
const renderers = {};
export function registerRenderer(screen, fn) {
  renderers[screen] = fn;
}

export function render(focusKey) {
  const active = document.activeElement;
  const key = focusKey || (active && active.getAttribute && active.getAttribute('data-key'));
  const app = document.getElementById('app');
  if (!app) return;
  const fn = renderers[state.screen] || renderers.setup;
  if (fn) fn(app);
  if (!key) return;
  const target = app.querySelector('[data-key="' + CSS.escape(key) + '"]');
  if (target && !target.disabled) {
    target.focus();
  } else if (key.indexOf('remove-') === 0) {
    const newPlayer = document.getElementById('newPlayer');
    if (newPlayer) newPlayer.focus();
  }
}

export function renderAppTabs(activeScreen) {
  const totalSaved = loadHistory().length + loadPollHistory().length;
  return '<div class="app-tabs app-tabs-3" role="group" aria-label="App sections">' +
    '<button type="button" class="app-tab" data-key="tab-setup" aria-pressed="' + (activeScreen === 'setup') + '" onclick="window.appActions.openSetup()">New game</button>' +
    '<button type="button" class="app-tab" data-key="tab-poll" aria-pressed="' + (activeScreen === 'pollCreate') + '" onclick="window.appActions.openPollCreate()">Plan &amp; split</button>' +
    '<button type="button" class="app-tab" data-key="tab-history" aria-pressed="' + (activeScreen === 'history') + '" onclick="window.appActions.openPastGames()">Past games' + (totalSaved ? ' (' + totalSaved + ')' : '') + '</button>' +
    '</div>';
}

export function isUserEditingInput() {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}
