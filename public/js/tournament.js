// Tournament setup, active tournament (with Costs & Split tab, Round Timer,
// patch-based score saves, richer standings, player rename), and Past Games.

import {
  courtsInUse,
  isMatchScored,
  isRoundScored,
  generateRounds,
  addBonusRoundLogic,
  generateMexicanoRoundLogic,
  computeStandings,
  computeBill,
  fmtMoney,
  parsePlayerList,
  playerNameError,
  formatWhatsAppStandings,
  scoreMatchLink,
  parseScoreHash,
  resultFits,
  PADELKINETICS_PACKAGE,
} from './logic.js';
import {
  state,
  POINT_PRESETS,
  ICON_X,
  PADELKINETICS_KEY,
  esc,
  jsArg,
  showToast,
  copyText,
  shareOrCopy,
  render,
  renderAppTabs,
  registerRenderer,
  isUserEditingInput,
  formatHistoryDate,
  formatSessionDate,
  loadHistory,
  writeHistory,
  findHistoryEntry,
  loadPollHistory,
  removePollFromHistory,
  loadRecentPlayers,
  rememberPlayers,
  resetTournamentFields,
} from './core.js';
import { renderBillSection, registerBillContext } from './bill.js';

let billSaveTimer = null;
// What's being typed into a score field. Another save's answer can replace state.scores meanwhile.
let typedScore = null;
let timerInterval = null;

function headerBase(s) {
  return s.players.length + ' players · ' + s.courts + ' court' + (s.courts > 1 ? 's' : '');
}

const FORMATS = {
  americano: {
    name: 'Americano',
    desc: 'Partners rotate on a fixed schedule',
    headerInfo: s => 'Americano · ' + headerBase(s) + ' · ' + s.rounds.length + ' rounds',
    totalRounds: s => s.rounds.length,
    buildInitialRounds: s => generateRounds(s.players, s.courts),
    actionHtml: () => '<button type="button" class="btn btn-secondary" data-key="format-action" onclick="window.tActions.addBonusRound()">Add a bonus round</button>',
  },
  mexicano: {
    name: 'Mexicano',
    desc: 'Each round is paired from the standings',
    headerInfo: s => 'Mexicano · ' + headerBase(s) + ' · round ' + s.rounds.length + ' of ' + s.targetRounds,
    totalRounds: s => s.targetRounds,
    buildInitialRounds: s => [generateRounds(s.players, s.courts)[0]],
    actionHtml: s => {
      if (s.rounds.length >= s.targetRounds) {
        return '<p class="note">All ' + s.targetRounds + ' rounds played. These are the final standings.</p>';
      }
      const last = s.scores[s.scores.length - 1];
      const ready = last && isRoundScored(last);
      let html = '<button type="button" class="btn btn-primary" data-key="format-action"' + (ready ? '' : ' disabled') +
        ' onclick="window.tActions.generateNextRound()">Pair round ' + (s.rounds.length + 1) + ' of ' + s.targetRounds + '</button>';
      if (!ready) html += '<p class="hint">Enter every score in round ' + s.rounds.length + ' to pair the next one.</p>';
      return html;
    },
  },
};

function fmt() {
  return FORMATS[state.format] || FORMATS.americano;
}

function shareLinkUrl() {
  return window.location.origin + '/' + state.tournamentId;
}

function adminLinkUrl() {
  return shareLinkUrl() + '#code=' + state.adminCode;
}

export function saveCurrentToHistory(previousKey) {
  if (!state.rounds.length) return;
  if (!state.tournamentId && !state.localId) {
    state.localId = 'local_' + Date.now();
  }
  const key = state.tournamentId || state.localId;
  const now = new Date().toISOString();
  const existing = findHistoryEntry(key) || (previousKey ? findHistoryEntry(previousKey) : null);
  const entry = {
    key,
    tournamentId: state.tournamentId || null,
    format: state.format || 'americano',
    targetRounds: state.format === 'mexicano' ? state.targetRounds : null,
    players: state.players.slice(),
    courts: state.courts,
    pointsPerMatch: state.pointsPerMatch,
    venue: state.venue || '',
    rounds: JSON.parse(JSON.stringify(state.rounds)),
    scores: JSON.parse(JSON.stringify(state.scores)),
    createdAt: state.createdAt || (existing && existing.createdAt) || now,
    updatedAt: now,
    isViewer: !!state.isViewer,
  };
  const list = loadHistory().filter(item =>
    item.key !== key && (!previousKey || item.key !== previousKey)
  );
  list.unshift(entry);
  list.sort((a, b) =>
    String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
  );
  writeHistory(list);
}

// --- PadelKinetics ---

// "Score this match" is only of use on a phone that has the app. Chrome on Android can tell;
// other browsers find out when the first result comes back.
export async function checkForPadelKinetics() {
  if (!/Android/i.test(navigator.userAgent)) return;
  let isThere = false;
  if (navigator.getInstalledRelatedApps) {
    try {
      const apps = await navigator.getInstalledRelatedApps();
      isThere = apps.some(app => app.id === PADELKINETICS_PACKAGE);
    } catch {}
  } else {
    try { isThere = localStorage.getItem(PADELKINETICS_KEY) === '1'; } catch {}
  }
  if (isThere === state.hasPadelKinetics) return;
  state.hasPadelKinetics = isThere;
  if (state.screen === 'tournament' && state.rounds.length && !isUserEditingInput()) render();
}

function renderScoreMatchLink(match, matchIdx) {
  const canScore = state.hasPadelKinetics && !state.isViewer && !state.isArchived && state.tournamentId;
  if (!canScore || isMatchScored(state.scores[state.activeRound][matchIdx])) return '';
  const link = scoreMatchLink({
    tournamentId: state.tournamentId,
    roundIdx: state.activeRound,
    matchIdx,
    points: state.pointsPerMatch,
    match,
    fallbackUrl: shareLinkUrl(),
  });
  return '<a class="btn btn-text score-match" data-key="score-match-' + matchIdx + '" href="' + esc(link) + '"' +
    ' aria-label="Score the match on court ' + (matchIdx + 1) + ' in PadelKinetics">Score this match</a>';
}

function renderIncomingScore() {
  const result = state.incomingScore;
  if (!result || !resultFits(result, state.rounds, state.pointsPerMatch)) return '';
  const match = state.rounds[result.roundIdx].matches[result.matchIdx];
  const old = state.scores[result.roundIdx][result.matchIdx];
  const isNew = !isMatchScored(old);
  const total = result.team1 + result.team2;
  const line = (team, points) => esc(team[0]) + ' &amp; ' + esc(team[1]) + ' <strong>' + points + '</strong>';
  const notes = [];
  if (total < state.pointsPerMatch) notes.push('Only ' + total + ' of ' + state.pointsPerMatch + ' points were played.');
  if (!isNew) notes.push('This replaces ' + old.team1 + '–' + old.team2 + '.');
  if (state.isViewer) notes.push('Enter the admin code below to save it.');
  return '<section class="status-banner is-court" style="margin:0 0 14px" aria-labelledby="incomingTitle">' +
    '<h2 class="status-banner-title" id="incomingTitle">Result of round ' + (result.roundIdx + 1) + ', court ' + (result.matchIdx + 1) + '</h2>' +
    '<p class="status-banner-body">' + line(match.team1, result.team1) + '<br>' + line(match.team2, result.team2) + '</p>' +
    (notes.length ? '<p class="status-banner-body">' + notes.join(' ') + '</p>' : '') +
    '<div class="status-banner-actions">' +
    (state.isViewer ? '' : '<button type="button" class="btn btn-primary btn-sm" data-key="save-incoming" onclick="window.tActions.saveIncomingScore()">Save score</button>') +
    '<button type="button" class="btn btn-secondary btn-sm" data-key="ignore-incoming" onclick="window.tActions.dismissIncomingScore()">Ignore</button>' +
    '</div></section>';
}

// Called once the tournament is there to compare the result with. The address keeps the result
// until it's saved or ignored, so that it isn't lost by reloading or without a connection.
function takeIncomingScore() {
  state.incomingScore = parseScoreHash(window.location.hash);
  if (!state.incomingScore) return;
  if (!resultFits(state.incomingScore, state.rounds, state.pointsPerMatch)) {
    forgetIncomingScore();
    showToast('That result doesn’t fit this tournament', 4000);
    return;
  }
  try { localStorage.setItem(PADELKINETICS_KEY, '1'); } catch {}
  checkForPadelKinetics();
  const { roundIdx, matchIdx, team1, team2 } = state.incomingScore;
  state.activeRound = roundIdx;
  state.tournamentTab = 'matches';
  const old = state.scores[roundIdx][matchIdx];
  if (old.team1 === team1 && old.team2 === team2) {
    forgetIncomingScore();
    showToast('This score is already saved');
  }
}

function forgetIncomingScore() {
  state.incomingScore = null;
  if (window.location.hash.startsWith('#score=')) {
    history.replaceState(null, '', window.location.pathname);
  }
}

// --- Round Timer ---
function formatClock(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
}

function beepTimerDone() {
  try {
    if (navigator.vibrate) navigator.vibrate([250, 120, 250, 120, 350]);
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [0, 0.25, 0.5].forEach(offset => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      gain.gain.value = 0.2;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + offset);
      osc.stop(ctx.currentTime + offset + 0.16);
    });
  } catch {}
}

function updateTimerTick() {
  const t = state.timer;
  if (!t.running || !t.endAt) return;
  const rem = (t.endAt - Date.now()) / 1000;
  if (rem <= 0) {
    t.running = false;
    t.remainingSec = 0;
    t.endAt = null;
    t.done = true;
    clearInterval(timerInterval);
    timerInterval = null;
    beepTimerDone();
    showToast('Time’s up! Switch rounds', 4000);
    render();
    return;
  }
  t.remainingSec = rem;
  const el = document.getElementById('timerDisplay');
  if (el) el.textContent = formatClock(rem);
}

function renderTimerBar() {
  const t = state.timer;
  const clock = formatClock(t.running && t.endAt ? (t.endAt - Date.now()) / 1000 : t.remainingSec);
  let html = '<div class="timer-bar' + (t.done ? ' is-done' : '') + '">' +
    '<div class="timer-top">' +
    '<div style="display:flex;align-items:center;gap:10px">' +
    '<span class="timer-display" id="timerDisplay">' + clock + '</span>' +
    '<span class="muted" style="font-size:13px">' + (t.done ? 'Time’s up!' : (t.running ? 'Running' : 'Round timer')) + '</span>' +
    '</div>' +
    '<div style="display:flex;gap:6px">' +
    '<button type="button" class="btn btn-sm ' + (t.running ? 'btn-secondary' : 'btn-primary') + '" onclick="window.tActions.toggleTimer()">' + (t.running ? 'Pause' : 'Start') + '</button>' +
    '<button type="button" class="btn btn-text" style="height:36px;font-size:13px" onclick="window.tActions.toggleTimerExpand()">' + (t.expanded ? 'Less' : 'Set') + '</button>' +
    '</div></div>';
  if (t.expanded) {
    html += '<div class="timer-controls">' +
      [10, 12, 15, 20].map(m =>
        '<button type="button" class="seg seg-sm" aria-pressed="' + (t.durationMins === m) + '" onclick="window.tActions.setTimerMins(' + m + ')">' + m + 'm</button>'
      ).join('') +
      '<button type="button" class="btn btn-secondary btn-sm" onclick="window.tActions.resetTimer()">Reset</button>' +
      '</div>';
  }
  html += '</div>';
  return html;
}

// --- Setup Screen ---
function renderSetup(app) {
  document.getElementById('headerInfo').textContent = '';
  const n = state.players.length;
  const minPlayers = n >= 4;
  const maxCourts = Math.floor(n / 4);
  const matchesPerRound = courtsInUse(n, state.courts);
  const playersPerRound = matchesPerRound * 4;
  const resting = n - playersPerRound;
  const customPoints = state.customPoints || POINT_PRESETS.indexOf(state.pointsPerMatch) < 0;
  const recentPlayers = loadRecentPlayers().filter(p =>
    !state.players.some(cur => cur.toLowerCase() === p.toLowerCase())
  );

  app.innerHTML =
    renderAppTabs('setup') +
    '<h1 class="page-title">New tournament</h1>' +
    '<p class="lede">Add your players and courts, then share one link so everyone can follow the scores.</p>' +
    '<div class="form">' +

    '<section class="form-group">' +
    '<h2 class="group-title" id="formatTitle">Format</h2>' +
    '<div class="choice-row" role="group" aria-labelledby="formatTitle">' +
    ['americano', 'mexicano'].map(k =>
      '<button type="button" class="choice" data-key="format-' + k + '" aria-pressed="' + (state.format === k) + '" onclick="window.tActions.setFormat(\'' + k + '\')">' +
      '<span class="choice-name">' + FORMATS[k].name + '</span>' +
      '<span class="choice-desc">' + FORMATS[k].desc + '</span></button>'
    ).join('') +
    '</div></section>' +

    '<section class="form-group">' +
    '<div class="section-head" style="margin-bottom:8px">' +
    '<label class="group-title" style="margin:0" for="newPlayer">Players <span class="count">(' + n + ')</span></label>' +
    '<button type="button" class="btn btn-text" style="height:32px;font-size:14px" onclick="window.tActions.togglePasteDrawer()">' + (state.showPasteDrawer ? 'Hide paste box' : 'Paste list') + '</button>' +
    '</div>' +
    (state.showPasteDrawer
      ? '<div class="paste-drawer" style="margin-bottom:12px;margin-top:0">' +
        '<p class="hint" style="margin-top:0;margin-bottom:8px">Paste a WhatsApp list (numbered, bulleted, or comma-separated).</p>' +
        '<textarea class="textarea" id="pastePlayersBox" placeholder="1. Joash ✅&#10;2. Sam&#10;3. Alex" oninput="state.pasteDraft=this.value">' + esc(state.pasteDraft) + '</textarea>' +
        '<div class="btn-row" style="margin-top:8px">' +
        '<button type="button" class="btn btn-primary btn-sm" onclick="window.tActions.importPastedPlayers()">Add players</button>' +
        '</div></div>'
      : '') +
    '<ul class="player-list">' +
    state.players.map((p, i) =>
      '<li><span>' + esc(p) + '</span>' +
      '<button type="button" class="icon-btn" data-key="remove-' + i + '" aria-label="Remove ' + esc(p) + '" onclick="window.tActions.removePlayer(' + i + ')">' + ICON_X + '</button></li>'
    ).join('') +
    '</ul>' +
    '<div class="input-row">' +
    '<input class="input" id="newPlayer" placeholder="Player name" maxlength="30" autocomplete="off" aria-describedby="newPlayerError" onkeydown="if(event.key===\'Enter\')window.tActions.addPlayer()" oninput="window.tActions.clearPlayerError(this)">' +
    '<button type="button" class="btn btn-secondary" onclick="window.tActions.addPlayer()">Add</button>' +
    '</div>' +
    '<p class="field-error" id="newPlayerError" role="alert"></p>' +
    (recentPlayers.length
      ? '<div class="chip-block"><p class="chip-label">Quick add regulars</p><div class="chip-row">' +
        recentPlayers.slice(0, 12).map(p =>
          '<button type="button" class="chip" onclick="window.tActions.quickAddPlayer(' + jsArg(p) + ')">+ ' + esc(p) + '</button>'
        ).join('') +
        '</div></div>'
      : '') +
    '</section>' +

    '<section class="form-group">' +
    '<h2 class="group-title" id="courtsTitle">Courts</h2>' +
    '<div class="segmented" role="group" aria-labelledby="courtsTitle">' +
    [1, 2, 3, 4].map(c =>
      '<button type="button" class="seg" data-key="courts-' + c + '" aria-pressed="' + (maxCourts > 0 && state.courts === c) + '"' + (c > maxCourts ? ' disabled' : '') +
      ' onclick="state.courts=' + c + ';window.tActions.rerender()">' + c + '</button>'
    ).join('') +
    '</div>' +
    '<p class="hint">' + (minPlayers
      ? matchesPerRound + ' match' + (matchesPerRound > 1 ? 'es' : '') + ' per round, ' + playersPerRound + ' playing, ' +
        (resting > 0 ? resting + ' resting.' : 'nobody resting.')
      : 'Each court needs 4 players.') + '</p>' +
    '</section>' +

    '<section class="form-group">' +
    '<h2 class="group-title" id="pointsTitle">Points per match</h2>' +
    '<div class="segmented" role="group" aria-labelledby="pointsTitle">' +
    POINT_PRESETS.map(p =>
      '<button type="button" class="seg" data-key="points-' + p + '" aria-pressed="' + (state.pointsPerMatch === p && !customPoints) + '" onclick="state.pointsPerMatch=' + p + ';state.customPoints=false;window.tActions.rerender()">' + p + '</button>'
    ).join('') +
    '<button type="button" class="seg" data-key="points-custom" aria-pressed="' + customPoints + '" onclick="state.customPoints=true;window.tActions.rerender()">Custom</button>' +
    '</div>' +
    (customPoints
      ? '<div class="inline-field"><input class="input input-sm" id="customPts" data-key="custom-points" type="number" inputmode="numeric" min="8" max="64" value="' + state.pointsPerMatch + '" aria-label="Custom points per match" onchange="state.pointsPerMatch=Math.max(8,Math.min(64,parseInt(this.value)||24));window.tActions.rerender()"><span>points</span></div>'
      : '') +
    '<p class="hint">The two scores in a match add up to this.</p>' +
    '</section>' +

    (state.format === 'mexicano'
      ? '<section class="form-group">' +
        '<label class="group-title" for="mexRounds">Rounds</label>' +
        '<div class="inline-field"><input class="input input-sm" id="mexRounds" data-key="mex-rounds" type="number" inputmode="numeric" min="2" max="20" value="' + state.targetRounds + '" onchange="state.targetRounds=Math.max(2,Math.min(20,parseInt(this.value)||8));window.tActions.rerender()"><span>rounds</span></div>' +
        '<p class="hint">Round 1 mixes everyone evenly. After that, each round is paired from the standings.</p>' +
        '</section>'
      : '') +

    '<section class="form-group">' +
    '<label class="group-title" for="setupVenue">Venue <span class="muted" style="font-weight:500;font-size:14px">(optional)</span></label>' +
    '<input class="input" id="setupVenue" placeholder="e.g. Virgin Active Padel" maxlength="80" value="' + esc(state.venue) + '" oninput="state.venue=this.value">' +
    '</section>' +
    '</div>' +

    '<div class="start">' +
    '<button type="button" class="btn btn-primary btn-block"' + (minPlayers ? '' : ' disabled') + ' onclick="window.tActions.startTournament()">Start tournament</button>' +
    (minPlayers ? '' : '<p class="hint">Add at least 4 players to start.</p>') +
    '</div>';
}

// --- Past Games & Polls Screen (Web + Android!) ---
function summarizeHistoryEntry(entry) {
  const rounds = entry.rounds || [];
  const scores = entry.scores || [];
  const players = entry.players || [];
  let scoredMatches = 0, totalMatches = 0;
  scores.forEach(rs => {
    (rs || []).forEach(s => {
      totalMatches++;
      if (isMatchScored(s)) scoredMatches++;
    });
  });
  const standings = computeStandings(players, rounds, scores, 'points');
  const isComplete = totalMatches > 0 && scoredMatches === totalMatches &&
    (entry.format !== 'mexicano' || rounds.length >= (entry.targetRounds || rounds.length));
  const topPts = standings.length ? standings[0].points : 0;
  const leaders = topPts > 0 ? standings.filter(r => r.points === topPts).map(r => r.name) : [];
  return { scoredMatches, totalMatches, isComplete, leaders, topPts };
}

function renderHistory(app) {
  document.getElementById('headerInfo').textContent = '';
  const list = loadHistory();
  const polls = loadPollHistory();

  let html = renderAppTabs('history') +
    '<h1 class="page-title">Past games</h1>' +
    '<p class="lede">Saved automatically in this browser or app — even after live links expire.</p>';

  if (!list.length && !polls.length) {
    html += '<div class="history-empty"><p>No games or polls saved yet. Start a tournament or plan a session and it will appear here automatically.</p></div>';
    app.innerHTML = html;
    return;
  }

  if (polls.length) {
    html += '<h2 class="history-section-title">Session polls (' + polls.length + ')</h2><ul class="history-list">';
    polls.forEach(p => {
      const idArg = jsArg(p.id);
      html += '<li class="history-card">' +
        '<div class="history-head"><div>' +
        '<p class="history-title">' + esc(p.title) + '</p>' +
        '<p class="history-date">' + esc(p.locationSummary || '') + (p.dateTime ? ' · ' + esc(formatSessionDate(p.dateTime)) : '') + '</p>' +
        '</div>' +
        '<button type="button" class="icon-btn" aria-label="Remove poll from history" onclick="window.tActions.deletePollHistory(' + idArg + ')">' + ICON_X + '</button>' +
        '</div>' +
        '<p class="history-meta">' + (p.inCount || 0) + ' player' + ((p.inCount || 0) === 1 ? '' : 's') + ' in</p>' +
        '<div class="history-actions">' +
        '<button type="button" class="btn btn-primary" onclick="window.pollActions.openPoll(' + idArg + ')">Open poll</button>' +
        (p.tournamentId ? '<button type="button" class="btn btn-secondary" onclick="window.appActions.openTournament(' + jsArg(p.tournamentId) + ')">Live scores</button>' : '') +
        '</div></li>';
    });
    html += '</ul>';
  }

  if (list.length) {
    html += '<h2 class="history-section-title">Tournaments (' + list.length + ')</h2><ul class="history-list">';
    list.forEach(entry => {
      const info = summarizeHistoryEntry(entry);
      const fmtName = (FORMATS[entry.format] || FORMATS.americano).name;
      const statusText = info.isComplete
        ? 'Finished'
        : (info.scoredMatches > 0 ? info.scoredMatches + '/' + info.totalMatches + ' matches scored' : 'No scores yet');
      const leaderHtml = info.leaders.length
        ? '<p class="history-leader"><span class="pill">' + (info.isComplete ? 'Winner' : 'Leading') + '</span>' +
          esc(info.leaders.join(' & ')) + ' · ' + info.topPts + ' pts</p>'
        : '';
      const keyArg = jsArg(entry.key);
      html += '<li class="history-card">' +
        '<div class="history-head"><div>' +
        '<p class="history-title">' + esc(fmtName) + ' · ' + (entry.players || []).length + ' players' + (entry.venue ? ' · ' + esc(entry.venue) : '') + '</p>' +
        '<p class="history-date">' + esc(formatHistoryDate(entry.updatedAt || entry.createdAt)) + ' · ' + esc(statusText) + '</p>' +
        '</div>' +
        '<button type="button" class="icon-btn" aria-label="Remove game from history" onclick="window.tActions.deleteHistoryEntry(' + keyArg + ')">' + ICON_X + '</button>' +
        '</div>' +
        '<p class="history-meta">' + esc((entry.players || []).join(', ')) + '</p>' +
        leaderHtml +
        '<div class="history-actions">' +
        '<button type="button" class="btn btn-primary" onclick="window.tActions.openHistoryGame(' + keyArg + ')">Open</button>' +
        '<button type="button" class="btn btn-secondary" onclick="window.tActions.playAgainFromHistory(' + keyArg + ')">Play again</button>' +
        '</div></li>';
    });
    html += '</ul>';
  }
  app.innerHTML = html;
}

// --- Active Tournament Screen ---
function renderTournament(app) {
  const { rounds, scores, activeRound, pointsPerMatch, isViewer } = state;
  const totalMatches = scores.reduce((sum, rs) => sum + rs.filter(isMatchScored).length, 0);
  const totalPossible = scores.reduce((sum, rs) => sum + rs.length, 0);
  document.getElementById('headerInfo').textContent = fmt().headerInfo(state) + (state.venue ? ' · ' + state.venue : '');

  const billActive = state.bill && state.bill.enabled;
  const billSummary = billActive ? computeBill(state.bill, state.players, state.courts) : null;

  let html = renderIncomingScore();

  if (state.isArchived) {
    html += '<div class="share-line"><div class="share-text">' +
      '<span class="badge">Archived</span>' +
      '<p class="share-url">Saved on this device</p>' +
      '<p class="share-meta">The 7-day live link expired or you’re offline.</p>' +
      '</div>' +
      (state.tournamentId ? '<button type="button" class="btn btn-secondary btn-sm" onclick="window.appActions.reloadRoute()">Retry</button>' : '') +
      '</div>';
  } else if (state.tournamentId) {
    html += '<div class="share-line"><div class="share-text">' +
      (isViewer ? '<span class="badge">View only</span>' : '') +
      '<p class="share-url">' + esc(shareLinkUrl().replace(/^https?:\/\//, '')) + '</p>' +
      '<p class="share-meta">' + (state.venue ? esc(state.venue) + ' · ' : '') + 'Live scores link, kept for 7 days</p>' +
      '</div><div class="share-actions">' +
      '<button type="button" class="btn btn-secondary btn-sm" onclick="window.tActions.copyShareLink()">Copy link</button>' +
      '<button type="button" class="btn btn-secondary btn-sm" onclick="window.tActions.shareTournament()">Share</button>' +
      '</div></div>';
  }

  if (state.pollId) {
    html += '<p class="hint" style="margin-top:8px"><button type="button" class="btn btn-text" style="height:28px;font-size:14px" onclick="window.pollActions.openPoll(\'' + esc(state.pollId) + '\')">← View linked poll &amp; RSVPs</button></p>';
  }

  // Sub-tabs: Matches & Standings | Costs & Split
  const costPill = billActive && billSummary && billSummary.grandTotal > 0
    ? '<span class="sub-tab-pill">' + esc(fmtMoney(billSummary.perPersonBase, billSummary.currency)) + '</span>'
    : '';
  html += '<div class="sub-tabs" role="group" aria-label="Tournament views">' +
    '<button type="button" class="sub-tab" aria-pressed="' + (state.tournamentTab === 'matches') + '" onclick="state.tournamentTab=\'matches\';window.tActions.rerender()">Matches &amp; standings</button>' +
    '<button type="button" class="sub-tab" aria-pressed="' + (state.tournamentTab === 'costs') + '" onclick="state.tournamentTab=\'costs\';window.tActions.rerender()">Costs &amp; split ' + costPill + '</button>' +
    '</div>';

  if (state.tournamentTab === 'costs') {
    html += renderBillSection({
      context: 'tournament',
      bill: state.bill,
      confirmedPlayers: state.players,
      allKnownPlayers: state.players,
      effectiveCourts: state.courts,
      isAdmin: !isViewer && !state.isArchived,
      title: state.venue ? state.venue + ' Padel' : (fmt().name + ' Padel'),
      venue: state.venue || '',
      shareUrl: state.tournamentId ? shareLinkUrl() : '',
    });
  } else {
    // Round timer bar
    html += renderTimerBar();

    const standings = computeStandings(state.players, rounds, scores, state.standingsSort);
    const r = rounds[activeRound];
    const rs = scores[activeRound];

    const teamRow = (team, value, key, mi, won) => {
      const label = 'Score for ' + team[0] + ' and ' + team[1];
      const score = isViewer
        ? '<span class="score score-static">' +
          (value !== '' ? value : '<span aria-hidden="true">–</span><span class="visually-hidden">no score yet</span>') + '</span>'
        : '<input class="score" data-key="score-' + activeRound + '-' + mi + '-' + key + '" type="number" inputmode="numeric" min="0" max="' + pointsPerMatch + '" value="' + value + '" placeholder="–" aria-label="' + esc(label) + '"' +
          ' oninput="window.tActions.onScoreInput(' + activeRound + ',' + mi + ',\'' + key + '\',this.value)" onblur="window.tActions.onScoreBlur(' + activeRound + ',' + mi + ',\'' + key + '\',event)">';
      return '<div class="team-row' + (won ? ' is-winner' : '') + '">' +
        '<span class="team-names">' + esc(team[0]) + ' <span class="amp">&amp;</span> ' + esc(team[1]) + '</span>' +
        (won ? '<span class="visually-hidden">Won</span>' : '') + score + '</div>';
    };

    html += '<nav class="round-nav" aria-label="Rounds">';
    for (let i = 0; i < rounds.length; i++) {
      const d = isRoundScored(scores[i]);
      html += '<button type="button" class="round-tab' + (d ? ' is-done' : '') + '" data-key="round-' + i + '"' + (i === activeRound ? ' aria-current="true"' : '') +
        ' aria-label="Round ' + (i + 1) + (d ? ', all scores in' : '') + '" onclick="state.activeRound=' + i + ';window.tActions.rerender()">' + (i + 1) + '</button>';
    }
    html += '</nav>';

    html += '<div class="round-head"><h1 class="round-title">Round ' + (activeRound + 1) + ' <span class="of">of ' + fmt().totalRounds(state) + '</span></h1>' +
      '<p class="resting">' + (r.rest.length ? 'Resting: ' + r.rest.map(esc).join(', ') : 'Everyone plays') + '</p></div>';

    for (let mi = 0; mi < r.matches.length; mi++) {
      const m = r.matches[mi];
      const s = rs[mi];
      const scored = isMatchScored(s);
      html += '<div class="match" role="group" aria-label="Court ' + (mi + 1) + '">' +
        '<div class="match-head"><p class="court-name">Court ' + (mi + 1) + '</p>' + renderScoreMatchLink(m, mi) + '</div>' +
        teamRow(m.team1, s.team1, 'team1', mi, scored && s.team1 > s.team2) +
        teamRow(m.team2, s.team2, 'team2', mi, scored && s.team2 > s.team1) +
        '</div>';
    }

    let roundActions = '';
    if (!isViewer) roundActions += '<button type="button" class="btn btn-text danger" data-key="clear-round" onclick="window.tActions.clearRound(' + activeRound + ')">Clear scores</button>';
    if (activeRound < rounds.length - 1) {
      roundActions += '<button type="button" class="btn btn-text btn-next" data-key="next-round" onclick="state.activeRound=' + (activeRound + 1) + ';window.tActions.rerender()">Next round</button>';
    }
    if (roundActions) html += '<div class="round-actions">' + roundActions + '</div>';
    if (!isViewer) html += '<div class="format-action">' + fmt().actionHtml(state) + '</div>';

    // Standings with Total / Avg toggle, W, Diff (+/-), and Share Standings
    const sortBy = state.standingsSort;
    html += '<section class="section" aria-labelledby="standingsTitle">' +
      '<div class="section-head"><h2 class="section-title" id="standingsTitle">Standings</h2>' +
      '<div class="segmented">' +
      '<button type="button" class="seg seg-sm" aria-pressed="' + (sortBy === 'points') + '" onclick="state.standingsSort=\'points\';window.tActions.rerender()">Total pts</button>' +
      '<button type="button" class="seg seg-sm" aria-pressed="' + (sortBy === 'avg') + '" onclick="state.standingsSort=\'avg\';window.tActions.rerender()">Avg / match</button>' +
      '</div></div>' +
      '<p class="muted" style="font-size:13px;margin-bottom:8px">' + totalMatches + ' of ' + totalPossible + ' matches played' +
      (isViewer && !state.isArchived ? ' · Auto-refreshing live' : '') + '</p>' +
      '<div class="standings-wrap"><table class="standings"><thead><tr>' +
      '<th scope="col" class="rank">#</th>' +
      '<th scope="col">Player</th>' +
      '<th scope="col" class="num">P</th>' +
      '<th scope="col" class="num">W</th>' +
      '<th scope="col" class="num">+/-</th>' +
      '<th scope="col" class="num">' + (sortBy === 'avg' ? 'Avg' : 'Pts') + '</th>' +
      '</tr></thead><tbody>';

    const topVal = standings.length ? (sortBy === 'avg' ? standings[0].avg : standings[0].points) : 0;
    standings.forEach((st, i) => {
      const val = sortBy === 'avg' ? st.avg : st.points;
      const leader = topVal > 0 && Math.abs(val - topVal) < 0.001;
      const diffClass = st.diff > 0 ? 'diff-pos' : (st.diff < 0 ? 'diff-neg' : '');
      const diffStr = st.diff > 0 ? '+' + st.diff : String(st.diff);
      const displayVal = sortBy === 'avg' ? (st.played ? st.avg.toFixed(1) : '0.0') : String(st.points);
      html += '<tr' + (leader ? ' class="is-leader"' : '') + '>' +
        '<td class="rank">' + (i + 1) + '</td>' +
        '<td class="name">' + esc(st.name) + '</td>' +
        '<td class="num">' + st.played + '</td>' +
        '<td class="num">' + st.wins + '</td>' +
        '<td class="num ' + diffClass + '">' + diffStr + '</td>' +
        '<td class="num pts' + (val === 0 ? ' is-zero' : '') + '">' + displayVal + '</td></tr>';
    });
    html += '</tbody></table></div>' +
      '<div class="btn-row refresh">' +
      '<button type="button" class="btn btn-secondary btn-sm" onclick="window.tActions.shareStandings()">Share standings</button>' +
      (isViewer && !state.isArchived
        ? '<button type="button" class="btn btn-text" style="height:36px;font-size:14px" onclick="window.tActions.refreshLive()">Refresh now</button>'
        : '') +
      '</div></section>';

    // Mid-tournament player rename / substitute (admin)
    if (!isViewer && !state.isArchived) {
      const selPlayer = state.renameOld || state.players[0] || '';
      html += '<section class="section" style="margin-top:20px;border-top:1px solid var(--line);border-bottom:1px solid var(--line)">' +
        '<details class="fold"><summary>Rename or substitute a player</summary>' +
        '<p class="hint" style="margin-top:0;margin-bottom:10px">Fix a typo or sub someone in across all rounds, standings, and the bill.</p>' +
        '<div class="input-grid-2">' +
        '<select class="select" aria-label="Player to rename" onchange="state.renameOld=this.value">' +
        state.players.map(p => '<option value="' + esc(p) + '"' + (p === selPlayer ? ' selected' : '') + '>' + esc(p) + '</option>').join('') +
        '</select>' +
        '<input class="input" id="renameNewInput" placeholder="New name" maxlength="30" value="' + esc(state.renameNew) + '" oninput="state.renameNew=this.value" onkeydown="if(event.key===\'Enter\')window.tActions.renamePlayer()">' +
        '</div>' +
        '<div style="margin:10px 0 12px"><button type="button" class="btn btn-secondary btn-sm" onclick="window.tActions.renamePlayer()">Update player</button></div>' +
        '</details></section>';
    }
  }

  // Admin code management
  if (state.tournamentId && state.isCreator && !state.isArchived) {
    html += '<section class="section" aria-labelledby="adminTitle"><h2 class="section-title" id="adminTitle">Let others keep score</h2>';
    if (state.adminCode) {
      html += '<p class="hint first">Anyone with this code can enter scores. Reset it to take that access away.</p>' +
        '<p class="admin-code">' + esc(state.adminCode) + '</p>' +
        '<div class="btn-row">' +
        '<button type="button" class="btn btn-secondary btn-sm" onclick="window.tActions.copyAdminCode()">Copy code</button>' +
        '<button type="button" class="btn btn-secondary btn-sm" onclick="window.tActions.copyAdminLink()">Copy admin link</button>' +
        '<button type="button" class="btn btn-text danger" onclick="window.tActions.resetAdminCode()">Reset code</button>' +
        '</div>';
    } else {
      html += '<p class="hint first">Create a code so co-organisers can enter scores too.</p>' +
        '<div class="btn-row"><button type="button" class="btn btn-secondary btn-sm" onclick="window.tActions.resetAdminCode()">Create admin code</button></div>';
    }
    html += '</section>';
  }

  if (state.tournamentId && isViewer && !state.isArchived) {
    html += '<section class="section">' +
      '<label class="section-title" for="adminCodeInput">Keeping score?</label>' +
      '<p class="hint first">Enter the admin code from the organiser.</p>' +
      '<div class="input-row">' +
      '<input class="input" id="adminCodeInput" placeholder="Admin code" maxlength="10" autocapitalize="off" autocomplete="off" spellcheck="false" onkeydown="if(event.key===\'Enter\')window.tActions.submitAdminCode()">' +
      '<button type="button" class="btn btn-secondary" onclick="window.tActions.submitAdminCode()">Join</button>' +
      '</div></section>';
  }

  html += '<div class="section btn-row">' +
    '<button type="button" class="btn btn-secondary" onclick="window.appActions.openPastGames()">Past games</button>' +
    (!isViewer
      ? '<button type="button" class="btn btn-text danger" onclick="window.tActions.confirmReset()">New tournament</button>'
      : '<button type="button" class="btn btn-text" onclick="window.appActions.openSetup()">New tournament</button>') +
    '</div>';

  app.innerHTML = html;
}

registerRenderer('setup', renderSetup);
registerRenderer('history', renderHistory);
registerRenderer('tournament', renderTournament);

// --- Server sync helpers ---
async function isRevoked(res) {
  if (res.status !== 403 || state.isCreator) return false;
  try {
    const body = await res.clone().json();
    return body.error === 'Unauthorized';
  } catch {
    return false;
  }
}

function revokeLocalAdmin() {
  localStorage.removeItem('americano_token_' + state.tournamentId);
  localStorage.removeItem('americano_admin_' + state.tournamentId);
  localStorage.removeItem('americano_role_' + state.tournamentId);
  state.editToken = null;
  state.adminCode = null;
  state.isCreator = false;
  state.isViewer = true;
  saveCurrentToHistory();
}

// Returns what the server has now, false if it refused, or null if it couldn't be reached
async function putTournament(payload, { mergeServer = false, timeoutMs = 0, quiet = false } = {}) {
  const id = state.tournamentId;
  if (!id || !state.editToken) return false;
  try {
    const res = await fetch('/api/tournament/' + id, {
      method: 'PUT',
      signal: timeoutMs && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ editToken: state.editToken, ...payload }),
    });
    if (await isRevoked(res)) {
      revokeLocalAdmin();
      showToast('Admin access ended — view only');
      render();
      return false;
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const isRefused = res.status < 500;
      if (isRefused || !quiet) showToast(err.error || 'Save failed — check connection');
      return isRefused ? false : null;
    }
    const data = await res.json();
    if (mergeServer && state.tournamentId === id) {
      if (Array.isArray(data.scores)) state.scores = data.scores;
      if (Array.isArray(data.rounds)) state.rounds = data.rounds;
      if (Array.isArray(data.players)) state.players = data.players;
      if (payload.scorePatch) {
        const { roundIdx, matchIdx } = payload.scorePatch;
        const key = roundIdx + '.' + matchIdx;
        if (state.unsavedScores.get(key) === payload.scorePatch) state.unsavedScores.delete(key);
      }
      showUnsavedScores();
      saveCurrentToHistory();
    }
    return data;
  } catch {
    if (!quiet) showToast('Save failed — check connection');
    return null;
  }
}

let lastTournamentFingerprint = '';

export function hasPendingTournamentSave() {
  return !!billSaveTimer;
}

// Saves one match, along with the ones that didn't get through before
async function saveScore(patch) {
  const unsaved = state.unsavedScores;
  unsaved.set(patch.roundIdx + '.' + patch.matchIdx, patch);
  for (const [key, waiting] of unsaved) {
    const saved = await putTournament({ scorePatch: waiting }, { mergeServer: true });
    if (saved === null) return; // no connection
    if (unsaved.get(key) === waiting) unsaved.delete(key); // refused, so there's no use in trying again
  }
}

function showUnsavedScores() {
  for (const { roundIdx, matchIdx, team1, team2 } of state.unsavedScores.values()) {
    if (state.scores[roundIdx] && state.scores[roundIdx][matchIdx]) {
      state.scores[roundIdx][matchIdx] = { team1, team2 };
    }
  }
}

let isAddingRound = false;

// makeRound() returns the new round, or nothing if there can't be one
async function addRound(makeRound) {
  if (isAddingRound) return;
  isAddingRound = true;
  const send = options => putTournament(
    { scores: state.scores, rounds: state.rounds, merge: true },
    { mergeServer: true, ...options }
  );
  const canSave = state.tournamentId && state.editToken;
  try {
    // Someone else may have saved scores, or added this round already. Without a connection
    // it goes on with what's here.
    const count = state.rounds.length;
    if (canSave && await send({ timeoutMs: 4000, quiet: true }) === false) return;
    if (state.rounds.length > count) {
      state.activeRound = state.rounds.length - 1;
      render();
      showToast('Round ' + state.rounds.length + ' was already added');
      return;
    }
    const round = makeRound();
    if (!round) { render(); return; }
    state.rounds.push(round);
    state.scores.push(round.matches.map(() => ({ team1: '', team2: '' })));
    state.activeRound = state.rounds.length - 1;
    render();
    saveCurrentToHistory();
    if (canSave && await send()) {
      state.activeRound = Math.min(state.activeRound, state.rounds.length - 1);
      if (!isUserEditingInput()) render();
    }
  } finally {
    isAddingRound = false;
  }
}

function saveBillDebounced() {
  if (billSaveTimer) clearTimeout(billSaveTimer);
  billSaveTimer = setTimeout(() => {
    billSaveTimer = null;
    putTournament({ bill: state.bill });
  }, 400);
}

registerBillContext('tournament', {
  getBill: () => state.bill,
  setBill: b => { state.bill = b; },
  getEffectiveCourts: () => state.courts,
  getSuggestedCost: () => 0,
  save: saveBillDebounced,
  async claimPaid(playerName) {
    if (!state.tournamentId) return;
    try {
      const res = await fetch('/api/tournament/' + state.tournamentId, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'claimPaid', playerName }),
      });
      if (!res.ok) { showToast('Could not update payment'); return; }
      const d = await res.json();
      if (state.bill) state.bill.payments = d.payments;
      showToast('Marked as paid — organiser will confirm');
      render();
    } catch {
      showToast('Network error — try again');
    }
  },
  getShareInfo: () => ({
    title: state.venue ? state.venue + ' Padel' : (fmt().name + ' Padel'),
    venue: state.venue || '',
    bill: state.bill,
    confirmedPlayers: state.players,
    effectiveCourts: state.courts,
    shareUrl: state.tournamentId ? shareLinkUrl() : '',
  }),
});

export async function loadTournamentFromServer(id, linkCode = null, silent = false) {
  if (silent && hasPendingTournamentSave()) return;
  if (!silent) {
    if (state.tournamentId !== id) state.unsavedScores.clear();
    state.incomingScore = null;
    state.screen = 'tournament';
    state.tournamentId = id;
    const app = document.getElementById('app');
    if (app) app.innerHTML = '<p class="loading">Loading tournament…</p>';
  }
  try {
    const res = await fetch('/api/tournament?id=' + id);
    if (!res.ok) throw new Error('not found');
    const data = await res.json();
    if (silent && hasPendingTournamentSave()) return;
    const fp = JSON.stringify(data);
    if (silent && state.tournamentId === id && fp === lastTournamentFingerprint) return;
    lastTournamentFingerprint = fp;
    const prevActiveRound = state.tournamentId === id ? state.activeRound : 0;
    state.players = data.players;
    state.courts = data.courts;
    state.pointsPerMatch = data.pointsPerMatch;
    state.rounds = data.rounds;
    state.scores = data.scores;
    showUnsavedScores();
    state.createdAt = data.createdAt;
    state.format = data.format || 'americano';
    state.targetRounds = state.format === 'mexicano' ? data.targetRounds : 8;
    state.pollId = data.pollId || null;
    state.venue = data.venue || '';
    state.bill = data.bill || null;
    state.tournamentId = id;
    state.localId = null;
    state.isArchived = false;
    state.activeRound = Math.min(prevActiveRound, Math.max(0, data.rounds.length - 1));
    state.screen = 'tournament';
    const storedToken = localStorage.getItem('americano_token_' + id);
    if (storedToken) {
      state.editToken = storedToken;
      state.isViewer = false;
    } else {
      state.editToken = null;
      state.isViewer = true;
    }
    state.adminCode = localStorage.getItem('americano_admin_' + id);
    state.isCreator = localStorage.getItem('americano_role_' + id) === 'creator';
    rememberPlayers(data.players);
    saveCurrentToHistory();
    if (!silent) takeIncomingScore();
    render();

    if (!silent) {
      if (linkCode && state.isViewer) {
        await tActions.joinAsAdmin(linkCode);
      } else if (!state.isViewer) {
        validateOnLoad();
      }
    }
  } catch {
    if (silent) return;
    const archived = findHistoryEntry(id);
    if (archived) {
      loadArchivedEntry(archived, true);
    } else {
      document.getElementById('headerInfo').textContent = '';
      document.getElementById('app').innerHTML =
        '<h1 class="page-title">Tournament not found</h1>' +
        '<p class="lede">It may have expired. Tournaments are kept for 7 days after the last score.</p>' +
        '<div class="start btn-row"><button type="button" class="btn btn-primary" onclick="window.appActions.openSetup()">Start a new tournament</button>' +
        '<button type="button" class="btn btn-secondary" onclick="window.appActions.openPastGames()">Past games</button></div>';
    }
  }
}

function loadArchivedEntry(entry, archived) {
  if (state.tournamentId !== (entry.tournamentId || null)) state.unsavedScores.clear();
  state.players = (entry.players || []).slice();
  state.courts = entry.courts || 2;
  state.pointsPerMatch = entry.pointsPerMatch || 24;
  state.venue = entry.venue || '';
  state.rounds = JSON.parse(JSON.stringify(entry.rounds || []));
  state.scores = JSON.parse(JSON.stringify(entry.scores || []));
  state.createdAt = entry.createdAt || null;
  state.format = entry.format || 'americano';
  state.targetRounds = state.format === 'mexicano' ? (entry.targetRounds || 8) : 8;
  state.tournamentId = entry.tournamentId || null;
  state.localId = entry.tournamentId ? null : entry.key;
  state.pollId = null;
  state.bill = null;
  state.isArchived = !!archived;
  state.activeRound = 0;
  state.tournamentTab = 'matches';
  state.screen = 'tournament';
  if (archived) {
    state.editToken = null;
    state.adminCode = null;
    state.isCreator = false;
    state.isViewer = true;
  } else {
    state.editToken = null;
    state.adminCode = null;
    state.isCreator = true;
    state.isViewer = false;
  }
  render();
}

async function validateOnLoad() {
  if (!state.tournamentId || !state.editToken) return;
  try {
    const res = await fetch('/api/tournament/' + state.tournamentId, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ editToken: state.editToken, verifyOnly: true }),
    });
    if (await isRevoked(res)) {
      revokeLocalAdmin();
      showToast('Admin access ended — view only');
      render();
      return;
    }
    if (!res.ok) return;
    const d = await res.json();
    let changed = false;
    if (typeof d.isCreator === 'boolean' && d.isCreator !== state.isCreator) {
      state.isCreator = d.isCreator;
      if (d.isCreator) localStorage.setItem('americano_role_' + state.tournamentId, 'creator');
      changed = true;
    }
    if (d.isCreator) {
      const code = d.adminCode || null;
      if (code !== state.adminCode) {
        state.adminCode = code;
        if (code) localStorage.setItem('americano_admin_' + state.tournamentId, code);
        else localStorage.removeItem('americano_admin_' + state.tournamentId);
        changed = true;
      }
    }
    if (changed) render();
  } catch {}
}

export const tActions = {
  rerender: () => render(),
  setFormat(f) { state.format = f; render(); },
  clearPlayerError(input) {
    input.removeAttribute('aria-invalid');
    const err = document.getElementById('newPlayerError');
    if (err) err.textContent = '';
  },
  addPlayer() {
    const input = document.getElementById('newPlayer');
    if (!input) return;
    const name = input.value.trim();
    if (!name) return;
    const error = playerNameError(name, state.players);
    if (error) {
      input.setAttribute('aria-invalid', 'true');
      document.getElementById('newPlayerError').textContent = error;
      input.focus();
      return;
    }
    state.players.push(name);
    const maxCourts = Math.floor(state.players.length / 4);
    if (state.players.length % 4 === 0 && maxCourts >= 1 && maxCourts <= 4) {
      state.courts = maxCourts;
    }
    render();
    const next = document.getElementById('newPlayer');
    if (next) next.focus();
  },
  quickAddPlayer(name) {
    if (state.players.length >= 20) { showToast('Max 20 players'); return; }
    if (playerNameError(name, state.players)) return;
    state.players.push(name);
    const maxCourts = Math.floor(state.players.length / 4);
    if (state.players.length % 4 === 0 && maxCourts >= 1 && maxCourts <= 4) {
      state.courts = maxCourts;
    }
    render();
  },
  togglePasteDrawer() {
    state.showPasteDrawer = !state.showPasteDrawer;
    render();
  },
  importPastedPlayers() {
    const { added, skipped } = parsePlayerList(state.pasteDraft, state.players);
    if (!added.length) {
      showToast(skipped.length ? 'No valid names found' : 'All names already added');
      return;
    }
    const room = Math.max(0, 20 - state.players.length);
    const toAdd = added.slice(0, room);
    state.players.push(...toAdd);
    const maxCourts = Math.max(1, Math.min(4, Math.floor(state.players.length / 4)));
    state.courts = maxCourts;
    state.pasteDraft = '';
    state.showPasteDrawer = false;
    showToast('Added ' + toAdd.length + ' player' + (toAdd.length === 1 ? '' : 's'));
    render();
  },
  removePlayer(idx) {
    state.players.splice(idx, 1);
    const maxCourts = Math.max(1, Math.floor(state.players.length / 4));
    if (state.courts > maxCourts) state.courts = maxCourts;
    render();
  },
  async startTournament() {
    const prevLocalId = state.localId;
    state.rounds = fmt().buildInitialRounds(state);
    state.scores = state.rounds.map(r => r.matches.map(() => ({ team1: '', team2: '' })));
    state.activeRound = 0;
    state.tournamentTab = 'matches';
    state.localId = 'local_' + Date.now();
    state.isArchived = false;
    state.createdAt = new Date().toISOString();
    state.screen = 'tournament';
    rememberPlayers(state.players);
    saveCurrentToHistory();
    render();

    try {
      const res = await fetch('/api/tournament', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          players: state.players,
          courts: state.courts,
          pointsPerMatch: state.pointsPerMatch,
          rounds: state.rounds,
          scores: state.scores,
          format: state.format,
          targetRounds: state.targetRounds,
          venue: (state.venue || '').trim(),
        }),
      });
      if (!res.ok) throw new Error('API error');
      const data = await res.json();
      state.tournamentId = data.id;
      state.localId = null;
      state.editToken = data.editToken;
      state.adminCode = data.adminCode;
      state.isCreator = true;
      state.isViewer = false;
      localStorage.setItem('americano_token_' + data.id, data.editToken);
      localStorage.setItem('americano_admin_' + data.id, data.adminCode);
      localStorage.setItem('americano_role_' + data.id, 'creator');
      history.pushState(null, '', '/' + data.id);
      saveCurrentToHistory(prevLocalId || undefined);
    } catch {
      showToast('Offline mode — no sharing');
    }
    render();
  },
  onScoreInput(roundIdx, matchIdx, team, value) {
    const num = value === '' ? '' : Math.max(0, parseInt(value, 10) || 0);
    state.scores[roundIdx][matchIdx][team] = num;
    typedScore = { roundIdx, matchIdx, team, num };
  },
  async onScoreBlur(roundIdx, matchIdx, team, event) {
    // Leaving a field without typing saves nothing: someone else may have changed that score since
    const typed = typedScore;
    typedScore = null;
    if (!typed || typed.roundIdx !== roundIdx || typed.matchIdx !== matchIdx || typed.team !== team) return;
    const s = state.scores[roundIdx][matchIdx];
    let val = typed.num;
    if (val === '') return;
    val = Math.max(0, Math.min(state.pointsPerMatch, val));
    s[team] = val;
    const other = team === 'team1' ? 'team2' : 'team1';
    s[other] = state.pointsPerMatch - val;
    const next = event && event.relatedTarget;
    render(next && next.getAttribute && next.getAttribute('data-key'));
    saveCurrentToHistory();

    // Send atomic single-match patch so concurrent admins on other courts never overwrite us!
    if (state.tournamentId && state.editToken) {
      await saveScore({ roundIdx, matchIdx, team1: s.team1, team2: s.team2 });
      const activeEl = document.activeElement;
      const typingScore = activeEl && activeEl.classList && activeEl.classList.contains('score');
      if (!typingScore) {
        render(activeEl && activeEl.getAttribute && activeEl.getAttribute('data-key'));
      }
    }
  },
  async saveIncomingScore() {
    const result = state.incomingScore;
    if (!result) return;
    // Until it's really saved the result stays on the screen, for another try
    const saved = await putTournament({ scorePatch: result }, { mergeServer: true });
    if (!saved) return;
    state.unsavedScores.delete(result.roundIdx + '.' + result.matchIdx);
    showUnsavedScores();
    forgetIncomingScore();
    showToast('Score saved');
    render();
  },
  dismissIncomingScore() {
    forgetIncomingScore();
    render();
  },
  async clearRound(idx) {
    state.rounds[idx].matches.forEach((_, matchIdx) => state.unsavedScores.delete(idx + '.' + matchIdx));
    state.scores[idx] = state.rounds[idx].matches.map(() => ({ team1: '', team2: '' }));
    render();
    saveCurrentToHistory();
    if (state.tournamentId && state.editToken) {
      await putTournament({ clearRoundIdx: idx }, { mergeServer: true });
      render();
    }
  },
  addBonusRound() {
    return addRound(() => {
      const round = addBonusRoundLogic(state.players, state.courts, state.rounds);
      if (!round) showToast('No more pairings available!');
      return round;
    });
  },
  generateNextRound() {
    return addRound(() => {
      if (state.rounds.length >= state.targetRounds) return null;
      if (!isRoundScored(state.scores[state.scores.length - 1])) { showToast('Enter all scores first'); return null; }
      return generateMexicanoRoundLogic(state.players, state.courts, state.rounds, state.scores);
    });
  },
  async renamePlayer() {
    const oldName = state.renameOld || state.players[0];
    const newName = (state.renameNew || '').trim();
    if (!oldName || !newName) { showToast('Enter a new name'); return; }
    if (newName === oldName) return;
    const err = playerNameError(newName, state.players.filter(p => p !== oldName));
    if (err) { showToast(err); return; }
    const data = await putTournament({ playerRename: { oldName, newName } }, { mergeServer: true });
    if (data && data.bill !== undefined) state.bill = data.bill;
    if (data) {
      state.renameOld = newName;
      state.renameNew = '';
      rememberPlayers([newName]);
      showToast('Updated ' + oldName + ' → ' + newName);
      render();
    }
  },
  toggleTimer() {
    const t = state.timer;
    if (t.running) {
      t.remainingSec = Math.max(0, (t.endAt - Date.now()) / 1000);
      t.running = false;
      t.endAt = null;
      clearInterval(timerInterval);
      timerInterval = null;
    } else {
      if (t.remainingSec <= 0) t.remainingSec = t.durationMins * 60;
      t.done = false;
      t.running = true;
      t.endAt = Date.now() + t.remainingSec * 1000;
      clearInterval(timerInterval);
      timerInterval = setInterval(updateTimerTick, 500);
    }
    render();
  },
  toggleTimerExpand() {
    state.timer.expanded = !state.timer.expanded;
    render();
  },
  setTimerMins(mins) {
    const t = state.timer;
    t.durationMins = mins;
    t.remainingSec = mins * 60;
    t.running = false;
    t.endAt = null;
    t.done = false;
    clearInterval(timerInterval);
    timerInterval = null;
    render();
  },
  resetTimer() {
    this.setTimerMins(state.timer.durationMins);
  },
  copyShareLink() { copyText(shareLinkUrl(), 'Link copied!'); },
  shareTournament() {
    shareOrCopy({
      title: (state.venue ? state.venue + ' · ' : '') + fmt().name + ' Padel',
      text: 'Follow live padel scores: ' + shareLinkUrl(),
      url: shareLinkUrl(),
      doneMsg: 'Link copied!',
    });
  },
  shareStandings() {
    const standings = computeStandings(state.players, state.rounds, state.scores, state.standingsSort);
    const text = formatWhatsAppStandings({
      formatName: fmt().name,
      venue: state.venue || '',
      players: state.players,
      standings,
      sortBy: state.standingsSort,
      shareUrl: state.tournamentId ? shareLinkUrl() : '',
    });
    shareOrCopy({ title: 'Padel Standings', text, doneMsg: 'Standings copied for WhatsApp!' });
  },
  refreshLive() {
    if (state.tournamentId) loadTournamentFromServer(state.tournamentId, null, true);
  },
  copyAdminCode() { copyText(state.adminCode, 'Admin code copied!'); },
  copyAdminLink() { copyText(adminLinkUrl(), 'Admin link copied!'); },
  submitAdminCode() {
    const el = document.getElementById('adminCodeInput');
    if (el) this.joinAsAdmin(el.value);
  },
  async joinAsAdmin(code) {
    code = (code || '').trim().toLowerCase();
    if (!code) return;
    try {
      const res = await fetch('/api/tournament/' + state.tournamentId, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ editToken: code, verifyOnly: true }),
      });
      if (res.ok) {
        localStorage.setItem('americano_token_' + state.tournamentId, code);
        state.editToken = code;
        state.isViewer = false;
        state.isCreator = false;
        saveCurrentToHistory();
        showToast('Admin access granted');
        render();
      } else {
        showToast('Invalid admin code');
      }
    } catch {
      showToast('Could not verify code');
    }
  },
  async resetAdminCode() {
    const wasReset = !!state.adminCode;
    if (wasReset && !confirm('Reset the admin code? Anyone using the old code or link will lose access.')) return;
    const data = await putTournament({ rotateAdminCode: true });
    if (data && data.adminCode) {
      state.adminCode = data.adminCode;
      localStorage.setItem('americano_admin_' + state.tournamentId, data.adminCode);
      showToast(wasReset ? 'New admin code generated' : 'Admin code created');
      render();
    }
  },
  confirmReset() {
    if (confirm('Start a new tournament? Current scores remain saved in Past games.')) {
      window.appActions.openSetup();
    }
  },
  openHistoryGame(key) {
    const entry = findHistoryEntry(key);
    if (!entry) return;
    if (entry.tournamentId) {
      history.pushState({ fromHistory: true }, '', '/' + entry.tournamentId);
      loadTournamentFromServer(entry.tournamentId);
    } else {
      history.pushState({ fromHistory: true, localKey: entry.key }, '', '/');
      loadArchivedEntry(entry, false);
    }
  },
  playAgainFromHistory(key) {
    const entry = findHistoryEntry(key);
    if (!entry) return;
    history.pushState(null, '', '/');
    resetTournamentFields();
    state.screen = 'setup';
    state.players = (entry.players || []).slice();
    state.courts = entry.courts || 2;
    state.pointsPerMatch = entry.pointsPerMatch || 24;
    state.customPoints = POINT_PRESETS.indexOf(state.pointsPerMatch) < 0;
    state.format = entry.format || 'americano';
    state.targetRounds = state.format === 'mexicano' ? (entry.targetRounds || 8) : 8;
    state.venue = entry.venue || '';
    render();
    showToast('Players loaded — tap Start when ready');
  },
  deleteHistoryEntry(key) {
    if (!confirm('Remove this game from your history?')) return;
    writeHistory(loadHistory().filter(item => item.key !== key));
    render();
    showToast('Removed from past games');
  },
  deletePollHistory(id) {
    if (!confirm('Remove this poll from your saved list?')) return;
    removePollFromHistory(id);
    render();
    showToast('Removed from saved polls');
  },
};
