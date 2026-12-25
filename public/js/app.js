// App entry point: routing (/p/:id, /:id, /), background live refresh, and action bindings.

import { state, render, resetTournamentFields, isUserEditingInput } from './core.js';
import { parseScoreHash } from './logic.js';
import { billActions } from './bill.js';
import { pollActions, loadPollFromServer, hasPendingPollSave } from './poll.js';
import { tActions, loadTournamentFromServer, hasPendingTournamentSave, checkForPadelKinetics } from './tournament.js';

function parseRoute() {
  const path = window.location.pathname.replace(/^\/+|\/+$/g, '');
  const pollMatch = path.match(/^p\/([a-z0-9]{4,10})$/);
  if (pollMatch) return { type: 'poll', id: pollMatch[1] };
  if (path && /^[a-z0-9]{4,10}$/.test(path)) return { type: 'tournament', id: path };
  return { type: 'home', id: null };
}

function captureAndStripCode() {
  const hashMatch = window.location.hash.match(/code=([a-z0-9]{4,10})/i);
  const linkCode = hashMatch ? hashMatch[1] : null;
  if (hashMatch) {
    const route = parseRoute();
    const target = route.type === 'poll'
      ? '/p/' + route.id
      : (route.type === 'tournament' ? '/' + route.id : '/');
    history.replaceState(null, '', target);
  }
  return linkCode;
}

async function init() {
  const linkCode = captureAndStripCode();
  const route = parseRoute();
  if (route.type === 'poll') {
    await loadPollFromServer(route.id, linkCode);
  } else if (route.type === 'tournament') {
    await loadTournamentFromServer(route.id, linkCode);
  } else {
    if (state.screen === 'tournament' || state.screen === 'pollView') {
      state.screen = 'setup';
      resetTournamentFields();
    }
    render();
  }
}

export const appActions = {
  openSetup() {
    if (window.location.pathname !== '/') history.pushState(null, '', '/');
    resetTournamentFields();
    state.screen = 'setup';
    render();
  },
  openPollCreate() {
    if (window.location.pathname !== '/') history.pushState(null, '', '/');
    state.screen = 'pollCreate';
    render();
  },
  openPastGames() {
    if (window.location.pathname !== '/') history.pushState(null, '', '/');
    state.screen = 'history';
    state.isArchived = false;
    render();
  },
  openTournament(id) {
    history.pushState(null, '', '/' + id);
    loadTournamentFromServer(id);
  },
  reloadRoute() {
    init();
  },
};

// Expose cleanly for inline event handlers
window.state = state;
window.appActions = appActions;
window.billActions = billActions;
window.pollActions = pollActions;
window.tActions = tActions;

// Background live auto-refresh (paused when tab is hidden, typing, editing extras, or saving)
setInterval(() => {
  if (document.hidden || isUserEditingInput() || state.showAddExtra) return;
  if (state.screen === 'tournament' && state.tournamentId && state.isViewer && !state.isArchived && !hasPendingTournamentSave()) {
    loadTournamentFromServer(state.tournamentId, null, true);
  } else if (state.screen === 'pollView' && state.pollIdCurrent && !hasPendingPollSave()) {
    loadPollFromServer(state.pollIdCurrent, null, true);
  }
}, 12000);

// Handle browser back/forward navigation without dropping fragment-only jumps
let lastPath = window.location.pathname;
window.addEventListener('popstate', () => {
  if (window.location.pathname === lastPath) return;
  lastPath = window.location.pathname;
  const route = parseRoute();
  if (route.type === 'home') {
    if (state.screen === 'tournament' || state.screen === 'pollView') {
      state.screen = 'history';
      render();
      return;
    }
    render();
    return;
  }
  init();
});

// A result from PadelKinetics can arrive in a tab that already has the tournament open
window.addEventListener('hashchange', () => {
  if (parseScoreHash(window.location.hash)) init();
});

// Keep lastPath updated whenever pushState runs
const origPushState = history.pushState.bind(history);
history.pushState = function(...args) {
  origPushState(...args);
  lastPath = window.location.pathname;
};

checkForPadelKinetics();
init();
