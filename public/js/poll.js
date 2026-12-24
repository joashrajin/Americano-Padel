// Poll creation ("Plan & split") and active Poll view (/p/:id).

import {
  computePollState,
  fmtMoney,
  formatWhatsAppInvite,
  generateRounds,
  playerNameError,
} from './logic.js';
import {
  state,
  CURRENCIES,
  POINT_PRESETS,
  ICON_X,
  esc,
  jsArg,
  showToast,
  copyText,
  shareOrCopy,
  render,
  renderAppTabs,
  registerRenderer,
  formatSessionDate,
  getOrCreateVoterToken,
  loadBillPrefs,
  saveBillPrefs,
  loadPollHistory,
  savePollToHistory,
  makeDefaultBill,
  makeDefaultPollForm,
  makeShortId,
  rememberPlayers,
  loadHistory,
  writeHistory,
} from './core.js';
import { renderBillSection, registerBillContext } from './bill.js';

function pollShareUrl(id = state.pollIdCurrent) {
  return window.location.origin + '/p/' + id;
}

function pollAdminUrl() {
  return pollShareUrl() + '#code=' + state.pollAdminCode;
}

function ensureRsvpDraft() {
  const voterToken = getOrCreateVoterToken();
  const existing = state.pollResponses.find(r => r.voterToken === voterToken);
  if (!state.pollRsvpDraft || state.pollRsvpDraft.pollId !== state.pollIdCurrent) {
    const prefs = loadBillPrefs();
    state.pollRsvpDraft = {
      pollId: state.pollIdCurrent,
      name: existing ? existing.name : (prefs.defaultPlayerName || ''),
      status: existing ? existing.status : 'in',
      venueVotes: existing
        ? existing.venueVotes.slice()
        : (state.poll ? state.poll.locations.map(l => l.id) : []),
      error: '',
      existing: !!existing,
    };
  }
  return state.pollRsvpDraft;
}

// --- Poll Create Screen ---
function renderPollCreate(app) {
  document.getElementById('headerInfo').textContent = '';
  const f = state.pollForm;
  const savedPolls = loadPollHistory();

  let venueHtml = '';
  if (f.locationMode === 'fixed') {
    venueHtml = '<div class="input-grid-venue" style="grid-template-columns: minmax(0, 1fr) 128px">' +
      '<input class="input" id="pollFixedVenue" placeholder="Club / venue name (required)" maxlength="80" value="' + esc(f.fixedVenue.name) + '" oninput="window.pollActions.setFixedVenue(\'name\',this.value)">' +
      '<input class="input input-cost" id="pollFixedCost" type="number" inputmode="decimal" min="0" step="any" placeholder="Cost / court" aria-label="Estimated cost per court" value="' + esc(f.fixedVenue.courtCost) + '" oninput="window.pollActions.setFixedVenue(\'courtCost\',this.value)">' +
      '</div>' +
      '<p class="hint">Everyone plays at this venue — no venue voting needed.</p>';
  } else {
    venueHtml = '<div style="display:flex;flex-direction:column;gap:8px">' +
      f.pollVenues.map((v, idx) =>
        '<div class="input-grid-venue">' +
        '<input class="input" placeholder="Venue ' + (idx + 1) + ' (required)" maxlength="80" value="' + esc(v.name) + '" oninput="window.pollActions.setPollVenue(' + idx + ',\'name\',this.value)">' +
        '<input class="input input-cost" type="number" inputmode="decimal" min="0" step="any" placeholder="Cost" aria-label="Venue ' + (idx + 1) + ' cost per court" value="' + esc(v.courtCost) + '" oninput="window.pollActions.setPollVenue(' + idx + ',\'courtCost\',this.value)">' +
        '<button type="button" class="icon-btn" aria-label="Remove venue ' + (idx + 1) + '"' + (f.pollVenues.length <= 2 ? ' disabled style="opacity:0.3"' : '') + ' onclick="window.pollActions.removePollVenue(' + idx + ')">' + ICON_X + '</button>' +
        '</div>'
      ).join('') +
      '</div>' +
      (f.pollVenues.length < 8
        ? '<button type="button" class="btn btn-secondary btn-sm" style="margin-top:10px" onclick="window.pollActions.addPollVenue()">+ Add another venue</button>'
        : '') +
      '<p class="hint">Add 2–8 venues so players can vote for their preference.</p>';
  }

  let html = renderAppTabs('pollCreate') +
    '<h1 class="page-title">Plan a session</h1>' +
    '<p class="lede">Share one link to gauge who’s in, pick a club, auto-manage 1 vs 2 courts, and split the bill.</p>' +
    '<div class="form">' +

    '<section class="form-group">' +
    '<h2 class="group-title">Venue <span class="badge badge-court badge-inline">Required</span></h2>' +
    '<div class="choice-row" role="group" aria-label="Venue selection mode" style="margin-bottom:12px">' +
    '<button type="button" class="choice" aria-pressed="' + (f.locationMode === 'fixed') + '" onclick="window.pollActions.setLocationMode(\'fixed\')">' +
    '<span class="choice-name">One fixed venue</span>' +
    '<span class="choice-desc">Location is already decided</span></button>' +
    '<button type="button" class="choice" aria-pressed="' + (f.locationMode === 'poll') + '" onclick="window.pollActions.setLocationMode(\'poll\')">' +
    '<span class="choice-name">Vote on venues</span>' +
    '<span class="choice-desc">Let players pick from 2+ clubs</span></button>' +
    '</div>' +
    venueHtml +
    '</section>' +

    '<section class="form-group">' +
    '<h2 class="group-title">Session details</h2>' +
    '<div class="field-stack">' +
    '<label class="field-label" for="pollTitle">Title</label>' +
    '<input class="input" id="pollTitle" placeholder="e.g. Friday Night Americano" maxlength="80" value="' + esc(f.title) + '" oninput="window.pollActions.setForm(\'title\',this.value)">' +
    '</div>' +
    '<div class="input-grid-2 field-stack">' +
    '<div><label class="field-label" for="pollDate">Date &amp; time</label>' +
    '<input class="input" id="pollDate" type="datetime-local" value="' + esc(f.dateTime) + '" onchange="window.pollActions.setForm(\'dateTime\',this.value)"></div>' +
    '<div><label class="field-label" for="pollDuration">Duration</label>' +
    '<select class="select" id="pollDuration" onchange="window.pollActions.setForm(\'durationMins\',parseInt(this.value,10))">' +
    [60, 90, 120, 150, 180].map(m =>
      '<option value="' + m + '"' + (f.durationMins === m ? ' selected' : '') + '>' + m + ' min</option>'
    ).join('') +
    '</select></div>' +
    '</div>' +
    '<div class="input-grid-2 field-stack">' +
    '<div><span class="field-label">Format</span>' +
    '<div class="segmented">' +
    '<button type="button" class="seg seg-sm" aria-pressed="' + (f.format === 'americano') + '" onclick="window.pollActions.setForm(\'format\',\'americano\',true)">Americano</button>' +
    '<button type="button" class="seg seg-sm" aria-pressed="' + (f.format === 'mexicano') + '" onclick="window.pollActions.setForm(\'format\',\'mexicano\',true)">Mexicano</button>' +
    '</div></div>' +
    '<div><span class="field-label">Currency</span>' +
    '<div class="segmented">' +
    CURRENCIES.map(c =>
      '<button type="button" class="seg seg-sm" aria-pressed="' + (f.currency === c) + '" onclick="window.pollActions.setForm(\'currency\',\'' + esc(c) + '\',true)">' + esc(c) + '</button>'
    ).join('') +
    '</div></div>' +
    '</div>' +
    '<div class="field-stack">' +
    '<span class="field-label">Points per match</span>' +
    '<div class="segmented">' +
    POINT_PRESETS.map(p =>
      '<button type="button" class="seg seg-sm" aria-pressed="' + (f.pointsPerMatch === p) + '" onclick="window.pollActions.setForm(\'pointsPerMatch\',' + p + ',true)">' + p + '</button>'
    ).join('') +
    '</div></div>' +
    '<div class="field-stack">' +
    '<label class="field-label" for="pollNotes">Notes (optional)</label>' +
    '<input class="input" id="pollNotes" placeholder="e.g. Intermediate level, bring balls" maxlength="300" value="' + esc(f.notes) + '" oninput="window.pollActions.setForm(\'notes\',this.value)">' +
    '</div>' +
    '</section>' +

    '<section class="form-group">' +
    '<h2 class="group-title">Your RSVP</h2>' +
    '<div class="input-row">' +
    '<input class="input" id="pollCreatorName" placeholder="Your name" maxlength="30" value="' + esc(f.creatorName) + '" oninput="window.pollActions.setForm(\'creatorName\',this.value)">' +
    '</div>' +
    '<div style="margin-top:10px"><label class="check-row"><input type="checkbox"' + (f.creatorRsvp ? ' checked' : '') + ' onchange="window.pollActions.setForm(\'creatorRsvp\',this.checked)"> Count me in as the first player</label></div>' +
    '<p class="hint">Court rule: 1–6 confirmed defaults to <strong>1 court</strong>. 7+ aims for <strong>2 courts</strong> pending admin approval.</p>' +
    '</section>' +
    '</div>';

  if (f.error) {
    html += '<p class="field-error" role="alert" style="margin-top:16px">' + esc(f.error) + '</p>';
  }

  html += '<div class="start">' +
    '<button type="button" class="btn btn-primary btn-block"' + (f.submitting ? ' disabled' : '') + ' onclick="window.pollActions.createPoll()">' +
    (f.submitting ? 'Creating poll…' : 'Create poll &amp; get link') + '</button>' +
    '</div>';

  if (savedPolls.length > 0) {
    html += '<section class="section"><h2 class="section-title">Recent polls</h2>' +
      '<ul class="history-list">' +
      savedPolls.slice(0, 5).map(p =>
        '<li class="history-card">' +
        '<div class="history-head"><div>' +
        '<p class="history-title">' + esc(p.title) + '</p>' +
        '<p class="history-date">' + esc(p.locationSummary || '') + (p.dateTime ? ' · ' + esc(formatSessionDate(p.dateTime)) : '') + '</p>' +
        '</div>' +
        '<span class="badge badge-court badge-inline">' + (p.inCount || 0) + ' in</span>' +
        '</div>' +
        '<div class="history-actions">' +
        '<button type="button" class="btn btn-primary" onclick="window.pollActions.openPoll(\'' + esc(p.id) + '\')">Open poll</button>' +
        (p.tournamentId ? '<button type="button" class="btn btn-secondary" onclick="window.appActions.openTournament(\'' + esc(p.tournamentId) + '\')">Live scores</button>' : '') +
        '</div></li>'
      ).join('') +
      '</ul></section>';
  }

  app.innerHTML = html;
}

// --- Poll View Screen (/p/:id) ---
function renderCourtStatusBanner(ps, isAdmin) {
  let cls = 'status-banner';
  let title = '';
  let body = '';
  let actions = '';

  if (ps.courtStatus === 'gathering') {
    const need = Math.max(0, 4 - ps.inCount);
    cls += ' is-court';
    title = 'Gathering players (' + ps.inCount + '/4 min)';
    body = need > 0
      ? 'Need ' + need + ' more confirmed player' + (need > 1 ? 's' : '') + ' for 1 court.'
      : 'Ready for 1 court.';
  } else if (ps.courtStatus === 'confirmed_1') {
    cls += ' is-ok';
    title = '1 court · ' + ps.inCount + ' confirmed';
    body = ps.inCount === 6
      ? 'Court 1 is full (6 players). If a 7th joins, we’ll aim for 2 courts pending admin approval.'
      : '1–6 players default to 1 court for Americano.';
  } else if (ps.courtStatus === 'pending_2') {
    cls += ' is-warn';
    title = '2nd court pending admin approval (' + ps.inCount + ' in)';
    body = ps.needsOneMoreForTwoCourts
      ? '7 players are in — 2 doubles courts need 8 players (4 per court). Approve 2nd court & recruit an 8th, or cap at 1 court.'
      : 'First 6 are confirmed on Court 1. Players 7–' + Math.min(ps.inCount, 12) + ' are waiting on admin booking approval for Court 2.';
    if (isAdmin) {
      actions = '<div class="status-banner-actions">' +
        '<button type="button" class="btn btn-ok btn-sm" onclick="window.pollActions.setCourtDecision(\'approved_2\')">Approve 2nd court</button>' +
        '<button type="button" class="btn btn-secondary btn-sm" onclick="window.pollActions.setCourtDecision(\'capped_1\')">Keep 1 court (cap at 6)</button>' +
        '</div>';
    }
  } else if (ps.courtStatus === 'capped_1') {
    cls += ' is-court';
    title = 'Capped at 1 court (6 confirmed)';
    body = ps.waitlist.length
      ? '2nd court unavailable. ' + ps.waitlist.length + ' player' + (ps.waitlist.length > 1 ? 's' : '') + ' on waitlist and excluded from the bill.'
      : 'Locked at 1 court.';
    if (isAdmin) {
      actions = '<div class="status-banner-actions">' +
        '<button type="button" class="btn btn-secondary btn-sm" onclick="window.pollActions.setCourtDecision(\'approved_2\')">Court available — approve 2nd</button>' +
        '<button type="button" class="btn btn-text" onclick="window.pollActions.setCourtDecision(\'auto\')">Reset to auto</button>' +
        '</div>';
    }
  } else if (ps.courtStatus === 'approved_2') {
    cls += ' is-ok';
    title = '2 courts approved · ' + ps.confirmed.length + ' confirmed';
    body = ps.inCount < 8
      ? 'Note: 2 doubles courts play best with 8+ players (currently ' + ps.inCount + ').'
      : 'Court 1 & Court 2 confirmed. Bill is split across 2 courts.';
    if (isAdmin) {
      actions = '<div class="status-banner-actions">' +
        '<button type="button" class="btn btn-text" onclick="window.pollActions.setCourtDecision(\'capped_1\')">Switch back to 1 court</button>' +
        '</div>';
    }
  } else {
    cls += ' is-ok';
    title = ps.effectiveCourts + ' courts · ' + ps.confirmed.length + ' confirmed';
    body = ps.pending.length ? ps.pending.length + ' pending next court.' : 'All courts confirmed.';
  }

  return '<div class="' + cls + '">' +
    '<p class="status-banner-title">' + esc(title) + '</p>' +
    '<p class="status-banner-body">' + esc(body) + '</p>' +
    actions +
    '</div>';
}

function renderPollView(app) {
  const poll = state.poll;
  if (!poll) {
    app.innerHTML = '<p class="loading">Loading poll…</p>';
    return;
  }

  const ps = computePollState(poll, state.pollResponses);
  const isAdmin = !state.pollIsViewer;
  const cur = (poll.bill && poll.bill.currency) || 'R';
  const draft = ensureRsvpDraft();
  const venueName = ps.activeLocation ? ps.activeLocation.name : '';
  document.getElementById('headerInfo').textContent = ps.inCount + ' in · ' + ps.effectiveCourts + ' court' + (ps.effectiveCourts > 1 ? 's' : '');

  let html = '';

  // Share bar
  html += '<div class="share-line"><div class="share-text">' +
    (isAdmin ? '<span class="badge badge-court">Admin</span>' : '<span class="badge">Poll</span>') +
    '<p class="share-url">' + esc(pollShareUrl().replace(/^https?:\/\//, '')) + '</p>' +
    '<p class="share-meta">Kept for 30 days after the last update</p>' +
    '</div><div class="share-actions">' +
    '<button type="button" class="btn btn-secondary btn-sm" onclick="window.pollActions.copyLink()">Copy link</button>' +
    '<button type="button" class="btn btn-secondary btn-sm" onclick="window.pollActions.copyInvite()">WhatsApp</button>' +
    '</div></div>';

  // Linked tournament banner
  if (poll.tournamentId) {
    html += '<div class="status-banner is-ok">' +
      '<p class="status-banner-title">Tournament started!</p>' +
      '<p class="status-banner-body">Live scores and standings are running for this session.</p>' +
      '<div class="status-banner-actions">' +
      '<button type="button" class="btn btn-ok btn-sm" onclick="window.appActions.openTournament(\'' + esc(poll.tournamentId) + '\')">Open live tournament</button>' +
      '</div></div>';
  }

  // Title & meta
  html += '<div style="margin-top:20px">' +
    '<h1 class="page-title">' + esc(poll.title || 'Padel Session') + '</h1>' +
    '<p class="poll-meta-line">' +
    [
      poll.dateTime ? formatSessionDate(poll.dateTime) : '',
      poll.durationMins ? poll.durationMins + ' min' : '',
      poll.format === 'mexicano' ? 'Mexicano' : 'Americano',
      poll.pointsPerMatch ? poll.pointsPerMatch + ' pts' : '',
    ].filter(Boolean).map(esc).join(' · ') +
    '</p>' +
    (poll.notes ? '<p class="hint" style="margin-top:6px">' + esc(poll.notes) + '</p>' : '') +
    '</div>';

  // Court Status & Approval Banner
  html += renderCourtStatusBanner(ps, isAdmin);

  // Venue Card
  html += '<div class="card">' +
    '<div class="card-head"><h2 class="card-title">' + (ps.locationMode === 'fixed' ? 'Venue' : 'Where are we playing?') + '</h2>' +
    (ps.locationMode === 'poll' && ps.lockedLocation
      ? '<span class="badge badge-ok badge-inline">Locked</span>'
      : (ps.locationMode === 'fixed' ? '<span class="badge badge-court badge-inline">Fixed</span>' : '')) +
    '</div>';

  if (ps.locationMode === 'fixed') {
    const loc = poll.locations[0];
    html += '<p style="font-size:18px;font-weight:700">' + esc(loc.name) + '</p>' +
      (loc.courtCost != null && loc.courtCost > 0
        ? '<p class="hint" style="margin-top:2px">Estimated court rate: ' + esc(fmtMoney(loc.courtCost, cur)) + ' per court</p>'
        : '');
  } else {
    const maxVotes = Math.max(1, ...ps.voteTallies.map(v => v.inVotes));
    html += '<ul class="venue-list">';
    ps.voteTallies.forEach(v => {
      const isSelected = ps.lockedLocation && ps.lockedLocation.id === v.id;
      const pct = Math.round((v.inVotes / maxVotes) * 100);
      html += '<li class="venue-row' + (isSelected ? ' is-selected' : '') + '">' +
        '<div class="venue-row-head">' +
        '<span class="venue-name">' + esc(v.name) + (isSelected ? ' ✓' : '') + '</span>' +
        '<span class="venue-cost">' + (v.courtCost != null && v.courtCost > 0 ? esc(fmtMoney(v.courtCost, cur)) + '/court · ' : '') +
        '<strong>' + v.inVotes + ' in</strong>' + (v.maybeVotes ? ' · ' + v.maybeVotes + ' maybe' : '') + '</span>' +
        '</div>' +
        '<div class="venue-bar-track"><div class="venue-bar-fill" style="width:' + (v.inVotes ? pct : 0) + '%"></div></div>' +
        '<div class="venue-row-foot">' +
        '<span>' + (v.voters.length ? esc(v.voters.join(', ')) : 'No votes yet') + '</span>' +
        (isAdmin
          ? (isSelected
            ? '<button type="button" class="btn btn-text" style="height:28px;font-size:13px" onclick="window.pollActions.lockVenue(null)">Reopen vote</button>'
            : '<button type="button" class="btn btn-secondary btn-sm" style="height:30px;font-size:13px" onclick="window.pollActions.lockVenue(' + jsArg(v.id) + ')">Lock venue</button>')
          : '') +
        '</div></li>';
    });
    html += '</ul>';
  }
  html += '</div>';

  // RSVP Form Card
  html += '<div class="card">' +
    '<h2 class="card-title">' + (draft.existing ? 'Update your RSVP' : 'Are you in?') + '</h2>' +
    '<div class="field-stack">' +
    '<label class="field-label" for="rsvpName">Your name</label>' +
    '<input class="input" id="rsvpName" placeholder="e.g. Joash" maxlength="30" value="' + esc(draft.name) + '" oninput="window.pollActions.setRsvpField(\'name\',this.value)">' +
    '</div>' +
    '<div class="field-stack">' +
    '<span class="field-label">Availability</span>' +
    '<div class="rsvp-status-grid" role="group" aria-label="RSVP status">' +
    [['in', 'I’m in'], ['maybe', 'Maybe'], ['out', 'Can’t make it']].map(([val, lbl]) =>
      '<button type="button" class="rsvp-btn" data-status="' + val + '" aria-pressed="' + (draft.status === val) + '" onclick="window.pollActions.setRsvpField(\'status\',\'' + val + '\',true)">' + lbl + '</button>'
    ).join('') +
    '</div></div>';

  if (ps.locationMode === 'poll' && !ps.lockedLocation && draft.status !== 'out') {
    html += '<div class="field-stack">' +
      '<span class="field-label">Preferred venue(s)</span>' +
      '<div class="venue-vote-options">' +
      poll.locations.map(loc => {
        const checked = draft.venueVotes.includes(loc.id);
        return '<label class="venue-vote-opt">' +
          '<span style="display:flex;align-items:center;gap:10px">' +
          '<input type="checkbox"' + (checked ? ' checked' : '') + ' onchange="window.pollActions.toggleRsvpVenue(' + jsArg(loc.id) + ',this.checked)">' +
          '<strong>' + esc(loc.name) + '</strong></span>' +
          (loc.courtCost != null && loc.courtCost > 0 ? '<span class="muted" style="font-size:14px">' + esc(fmtMoney(loc.courtCost, cur)) + '/court</span>' : '') +
          '</label>';
      }).join('') +
      '</div></div>';
  }

  if (draft.error) {
    html += '<p class="field-error" role="alert">' + esc(draft.error) + '</p>';
  }
  html += '<div class="start" style="margin-top:14px">' +
    '<button type="button" class="btn btn-primary btn-block" onclick="window.pollActions.submitRsvp()">' + (draft.existing ? 'Update RSVP' : 'Save RSVP') + '</button>' +
    '</div></div>';

  // Roster Card
  function renderRosterGroup(label, badgeHtml, items, startIdx, allowStatusChange = true) {
    if (!items.length) return '';
    return '<div class="roster-group">' +
      '<p class="roster-group-title"><span>' + esc(label) + ' (' + items.length + ')</span>' + badgeHtml + '</p>' +
      '<ul class="roster-list">' +
      items.map((r, i) => {
        const tokenArg = jsArg(r.voterToken);
        const votesLabel = (ps.locationMode === 'poll' && r.venueVotes && r.venueVotes.length)
          ? r.venueVotes.map(vid => (poll.locations.find(l => l.id === vid) || {}).name).filter(Boolean).join(', ')
          : '';
        return '<li class="roster-item">' +
          '<div class="roster-name-wrap">' +
          '<span class="roster-idx">' + (startIdx + i + 1) + '.</span>' +
          '<div><p class="roster-name">' + esc(r.name) + '</p>' +
          (votesLabel ? '<p class="roster-sub">' + esc(votesLabel) + '</p>' : '') +
          '</div></div>' +
          (isAdmin && allowStatusChange
            ? '<div class="roster-actions">' +
              (r.status !== 'in' ? '<button type="button" class="btn btn-secondary btn-sm" style="height:30px;padding:0 8px;font-size:12px" onclick="window.pollActions.moveVoter(' + tokenArg + ',\'in\')">In</button>' : '') +
              (r.status === 'in' ? '<button type="button" class="btn btn-secondary btn-sm" style="height:30px;padding:0 8px;font-size:12px" onclick="window.pollActions.moveVoter(' + tokenArg + ',\'out\')">Out</button>' : '') +
              '<button type="button" class="icon-btn" style="width:30px;height:30px" aria-label="Remove ' + esc(r.name) + '" onclick="window.pollActions.removeVoter(' + tokenArg + ')">' + ICON_X + '</button>' +
              '</div>'
            : '') +
          '</li>';
      }).join('') +
      '</ul></div>';
  }

  html += '<div class="card">' +
    '<h2 class="card-title">Players <span class="count">(' + ps.inCount + ' in)</span></h2>' +
    (state.pollResponses.length === 0 ? '<p class="hint" style="margin-top:4px">Nobody has responded yet. Share the link in your group chat!</p>' : '') +
    renderRosterGroup('Confirmed', '<span class="badge badge-ok badge-inline">' + ps.effectiveCourts + ' court' + (ps.effectiveCourts > 1 ? 's' : '') + '</span>', ps.confirmed, 0) +
    renderRosterGroup('Pending 2nd court', '<span class="badge badge-warn badge-inline">Awaiting approval</span>', ps.pending, ps.confirmed.length) +
    renderRosterGroup('Waitlist', '<span class="badge badge-inline" style="background:var(--line);color:var(--ink)">Not billed</span>', ps.waitlist, ps.confirmed.length + ps.pending.length) +
    renderRosterGroup('Maybe', '', ps.maybeList, 0) +
    renderRosterGroup('Out', '', ps.outList, 0);

  if (isAdmin) {
    html += '<div class="field-stack" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line)">' +
      '<span class="field-label">Add someone manually (e.g. replied on WhatsApp)</span>' +
      '<div class="input-row">' +
      '<input class="input" id="manualPlayerInput" placeholder="Player name" maxlength="30" value="' + esc(state.pollManualName) + '" oninput="state.pollManualName=this.value" onkeydown="if(event.key===\'Enter\')window.pollActions.addManual()">' +
      '<select class="select" style="flex:none;width:92px" onchange="state.pollManualStatus=this.value">' +
      '<option value="in"' + (state.pollManualStatus === 'in' ? ' selected' : '') + '>In</option>' +
      '<option value="maybe"' + (state.pollManualStatus === 'maybe' ? ' selected' : '') + '>Maybe</option>' +
      '<option value="out"' + (state.pollManualStatus === 'out' ? ' selected' : '') + '>Out</option>' +
      '</select>' +
      '<button type="button" class="btn btn-secondary" onclick="window.pollActions.addManual()">Add</button>' +
      '</div></div>';
  }
  html += '</div>';

  // Bill Split Section
  const allKnownPlayers = state.pollResponses.map(r => r.name);
  const pendingPreview = ps.courtStatus === 'pending_2'
    ? { courts: 2, playerCount: ps.inCount, players: ps.inList.slice(0, 12).map(r => r.name) }
    : null;

  html += renderBillSection({
    context: 'poll',
    bill: poll.bill,
    confirmedPlayers: ps.confirmed.map(r => r.name),
    allKnownPlayers,
    effectiveCourts: ps.effectiveCourts,
    isAdmin,
    title: poll.title,
    venue: venueName,
    shareUrl: pollShareUrl(),
    pendingPreview,
  });

  // Hand-off to live tournament
  if (isAdmin && !poll.tournamentId) {
    const canStart = ps.confirmed.length >= 4;
    html += '<section class="section">' +
      '<h2 class="section-title">Ready to play?</h2>' +
      '<p class="hint first">Creates a live tournament pre-filled with the ' + ps.confirmed.length + ' confirmed players, approved courts, and this bill.</p>' +
      '<button type="button" class="btn btn-primary btn-block"' + (canStart ? '' : ' disabled') + ' onclick="window.pollActions.startTournamentFromPoll()">Start tournament from poll</button>' +
      (!canStart ? '<p class="hint">Need at least 4 confirmed players to start.</p>' : '') +
      '</section>';
  }

  // Admin code management
  if (state.pollIsCreator) {
    html += '<section class="section"><h2 class="section-title">Let co-organisers manage</h2>';
    if (state.pollAdminCode) {
      html += '<p class="hint first">Anyone with this code can approve courts, lock the venue, and tick off payments.</p>' +
        '<p class="admin-code">' + esc(state.pollAdminCode) + '</p>' +
        '<div class="btn-row">' +
        '<button type="button" class="btn btn-secondary btn-sm" onclick="window.pollActions.copyAdminCode()">Copy code</button>' +
        '<button type="button" class="btn btn-secondary btn-sm" onclick="window.pollActions.copyAdminLink()">Copy admin link</button>' +
        '<button type="button" class="btn btn-text danger" onclick="window.pollActions.resetAdminCode()">Reset code</button>' +
        '</div>';
    }
    html += '</section>';
  } else if (!isAdmin) {
    html += '<section class="section">' +
      '<label class="section-title" for="pollAdminInput">Organiser?</label>' +
      '<p class="hint first">Enter the admin code to approve courts and manage the bill.</p>' +
      '<div class="input-row">' +
      '<input class="input" id="pollAdminInput" placeholder="Admin code" maxlength="10" autocapitalize="off" autocomplete="off" onkeydown="if(event.key===\'Enter\')window.pollActions.submitAdminCode()">' +
      '<button type="button" class="btn btn-secondary" onclick="window.pollActions.submitAdminCode()">Join</button>' +
      '</div></section>';
  }

  html += '<div class="section btn-row">' +
    '<button type="button" class="btn btn-secondary" onclick="window.appActions.openPollCreate()">Plan another session</button>' +
    '<button type="button" class="btn btn-text" onclick="window.appActions.openSetup()">New tournament</button>' +
    '</div>';

  app.innerHTML = html;
}

registerRenderer('pollCreate', renderPollCreate);
registerRenderer('pollView', renderPollView);

// --- Register bill context for polls ---
let pollBillSaveTimer = null;
let lastPollFingerprint = '';

export function hasPendingPollSave() {
  return !!pollBillSaveTimer;
}

function savePollBillDebounced() {
  if (pollBillSaveTimer) clearTimeout(pollBillSaveTimer);
  pollBillSaveTimer = setTimeout(() => {
    pollBillSaveTimer = null;
    if (state.poll) savePollAdmin({ bill: state.poll.bill });
  }, 400);
}

registerBillContext('poll', {
  getBill: () => state.poll ? state.poll.bill : null,
  setBill: b => { if (state.poll) state.poll.bill = b; },
  getEffectiveCourts: () => state.poll ? computePollState(state.poll, state.pollResponses).effectiveCourts : 1,
  getSuggestedCost: () => {
    if (!state.poll) return 0;
    const ps = computePollState(state.poll, state.pollResponses);
    return (ps.activeLocation && ps.activeLocation.courtCost) || 0;
  },
  save: savePollBillDebounced,
  async claimPaid(playerName) {
    try {
      const res = await fetch('/api/poll/' + state.pollIdCurrent, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'claimPaid', playerName }),
      });
      if (!res.ok) { showToast('Could not update payment'); return; }
      const d = await res.json();
      if (state.poll.bill) state.poll.bill.payments = d.payments;
      lastPollFingerprint = JSON.stringify({ poll: state.poll, responses: state.pollResponses });
      showToast('Marked as paid — organiser will confirm');
      render();
    } catch {
      showToast('Network error — try again');
    }
  },
  getShareInfo: () => {
    const ps = computePollState(state.poll, state.pollResponses);
    return {
      title: state.poll.title || 'Padel Session',
      venue: ps.activeLocation ? ps.activeLocation.name : '',
      bill: state.poll.bill,
      confirmedPlayers: ps.confirmed.map(r => r.name),
      effectiveCourts: ps.effectiveCourts,
      shareUrl: pollShareUrl(),
    };
  },
});

async function savePollAdmin(patch) {
  if (!state.pollIdCurrent || !state.pollEditToken) return false;
  try {
    const res = await fetch('/api/poll/' + state.pollIdCurrent, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ editToken: state.pollEditToken, ...patch }),
    });
    if (res.status === 403 && !state.pollIsCreator) {
      localStorage.removeItem('americano_poll_token_' + state.pollIdCurrent);
      state.pollEditToken = null;
      state.pollIsViewer = true;
      showToast('Admin access ended — view only');
      render();
      return false;
    }
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Save failed');
      return false;
    }
    if (data.poll) state.poll = data.poll;
    if (Array.isArray(data.responses)) state.pollResponses = data.responses;
    if (data.adminCode) {
      state.pollAdminCode = data.adminCode;
      localStorage.setItem('americano_poll_admin_' + state.pollIdCurrent, data.adminCode);
    }
    lastPollFingerprint = JSON.stringify({ poll: state.poll, responses: state.pollResponses });
    savePollToHistory(state.poll, state.pollResponses);
    render();
    return true;
  } catch {
    showToast('Save failed — check connection');
    return false;
  }
}

export async function loadPollFromServer(id, linkCode = null, silent = false) {
  if (silent && hasPendingPollSave()) return;
  if (!silent) {
    state.screen = 'pollView';
    state.pollIdCurrent = id;
    const app = document.getElementById('app');
    if (app) app.innerHTML = '<p class="loading">Loading poll…</p>';
  }
  try {
    const res = await fetch('/api/poll/' + id);
    if (!res.ok) throw new Error('not found');
    const data = await res.json();
    if (silent && hasPendingPollSave()) return;
    const { responses, ...poll } = data;
    const cleanResponses = Array.isArray(responses) ? responses : [];
    const fp = JSON.stringify({ poll, responses: cleanResponses });
    if (silent && state.pollIdCurrent === id && fp === lastPollFingerprint) return;
    lastPollFingerprint = fp;
    state.poll = poll;
    state.pollResponses = cleanResponses;
    state.pollIdCurrent = id;
    state.screen = 'pollView';
    const storedToken = localStorage.getItem('americano_poll_token_' + id);
    state.pollEditToken = storedToken || null;
    state.pollIsViewer = !storedToken;
    state.pollAdminCode = localStorage.getItem('americano_poll_admin_' + id);
    state.pollIsCreator = localStorage.getItem('americano_poll_role_' + id) === 'creator';
    savePollToHistory(poll, state.pollResponses);
    render();

    if (!silent) {
      if (linkCode && state.pollIsViewer) {
        await pollActions.joinAsAdmin(linkCode);
      } else if (!state.pollIsViewer) {
        verifyPollAdminOnLoad();
      }
    }
  } catch {
    if (!silent) {
      document.getElementById('headerInfo').textContent = '';
      document.getElementById('app').innerHTML =
        '<h1 class="page-title">Poll not found</h1>' +
        '<p class="lede">It may have expired. Polls are kept for 30 days after the last update.</p>' +
        '<div class="start btn-row"><button type="button" class="btn btn-primary" onclick="window.appActions.openPollCreate()">Plan a new session</button>' +
        '<button type="button" class="btn btn-secondary" onclick="window.appActions.openSetup()">New tournament</button></div>';
    }
  }
}

async function verifyPollAdminOnLoad() {
  if (!state.pollIdCurrent || !state.pollEditToken) return;
  try {
    const res = await fetch('/api/poll/' + state.pollIdCurrent, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ editToken: state.pollEditToken, verifyOnly: true }),
    });
    if (res.status === 403 && !state.pollIsCreator) {
      localStorage.removeItem('americano_poll_token_' + state.pollIdCurrent);
      state.pollEditToken = null;
      state.pollIsViewer = true;
      render();
      return;
    }
    if (!res.ok) return;
    const d = await res.json();
    let changed = false;
    if (typeof d.isCreator === 'boolean' && d.isCreator !== state.pollIsCreator) {
      state.pollIsCreator = d.isCreator;
      if (d.isCreator) localStorage.setItem('americano_poll_role_' + state.pollIdCurrent, 'creator');
      changed = true;
    }
    if (d.isCreator && d.adminCode !== state.pollAdminCode) {
      state.pollAdminCode = d.adminCode || null;
      if (state.pollAdminCode) localStorage.setItem('americano_poll_admin_' + state.pollIdCurrent, state.pollAdminCode);
      changed = true;
    }
    if (changed) render();
  } catch {}
}

export const pollActions = {
  setLocationMode(mode) {
    state.pollForm.locationMode = mode;
    state.pollForm.error = '';
    render();
  },
  setFixedVenue(field, val) {
    state.pollForm.fixedVenue[field] = val;
    state.pollForm.error = '';
  },
  setPollVenue(idx, field, val) {
    if (state.pollForm.pollVenues[idx]) {
      state.pollForm.pollVenues[idx][field] = val;
      state.pollForm.error = '';
    }
  },
  addPollVenue() {
    if (state.pollForm.pollVenues.length >= 8) return;
    state.pollForm.pollVenues.push({ id: makeShortId('loc'), name: '', courtCost: '' });
    render();
  },
  removePollVenue(idx) {
    if (state.pollForm.pollVenues.length <= 2) return;
    state.pollForm.pollVenues.splice(idx, 1);
    render();
  },
  setForm(field, val, rerender = false) {
    state.pollForm[field] = val;
    state.pollForm.error = '';
    if (field === 'currency') saveBillPrefs({ currency: val });
    if (rerender) render();
  },
  async createPoll() {
    const f = state.pollForm;
    let locations = [];
    if (f.locationMode === 'fixed') {
      const name = (f.fixedVenue.name || '').trim();
      if (!name) {
        f.error = 'Please enter a venue name.';
        render();
        return;
      }
      const costNum = f.fixedVenue.courtCost === '' ? null : parseFloat(f.fixedVenue.courtCost);
      locations = [{
        id: 'loc_1',
        name: name.slice(0, 80),
        courtCost: (costNum != null && Number.isFinite(costNum) && costNum >= 0) ? costNum : null,
      }];
    } else {
      const filled = f.pollVenues.filter(v => (v.name || '').trim());
      if (filled.length < 2) {
        f.error = 'Enter at least 2 venues to vote on, or switch to “One fixed venue”.';
        render();
        return;
      }
      locations = filled.slice(0, 8).map((v, i) => {
        const costNum = v.courtCost === '' ? null : parseFloat(v.courtCost);
        return {
          id: v.id || ('loc_' + (i + 1)),
          name: v.name.trim().slice(0, 80),
          courtCost: (costNum != null && Number.isFinite(costNum) && costNum >= 0) ? costNum : null,
        };
      });
    }

    const creatorName = (f.creatorName || '').trim();
    if (f.creatorRsvp && creatorName) {
      const err = playerNameError(creatorName, []);
      if (err) {
        f.error = err;
        render();
        return;
      }
      saveBillPrefs({ defaultPlayerName: creatorName });
    }

    f.submitting = true;
    f.error = '';
    render();

    const voterToken = getOrCreateVoterToken();
    const initialCost = locations[0].courtCost != null ? locations[0].courtCost : 0;
    const bill = makeDefaultBill({
      currency: f.currency || 'R',
      courtCost: initialCost,
      totalCost: initialCost,
      bookedBy: (f.creatorRsvp && creatorName) ? creatorName : '',
    });

    try {
      const res = await fetch('/api/poll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: (f.title || '').trim() || 'Padel Session',
          dateTime: f.dateTime || '',
          durationMins: Number(f.durationMins) || 90,
          format: f.format,
          pointsPerMatch: f.pointsPerMatch,
          notes: (f.notes || '').trim(),
          locations,
          currency: f.currency || 'R',
          bill,
          creatorName: creatorName || '',
          creatorRsvp: !!(f.creatorRsvp && creatorName),
          creatorVoterToken: voterToken,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        f.error = data.error || 'Could not create poll.';
        f.submitting = false;
        render();
        return;
      }
      localStorage.setItem('americano_poll_token_' + data.id, data.editToken);
      localStorage.setItem('americano_poll_admin_' + data.id, data.adminCode);
      localStorage.setItem('americano_poll_role_' + data.id, 'creator');
      if (creatorName) rememberPlayers([creatorName]);
      state.pollForm = makeDefaultPollForm();
      history.pushState(null, '', '/p/' + data.id);
      await loadPollFromServer(data.id);
      showToast('Poll created — share the link!');
    } catch {
      f.error = 'Could not reach server. Check your connection and retry.';
      f.submitting = false;
      render();
    }
  },
  openPoll(id) {
    history.pushState(null, '', '/p/' + id);
    loadPollFromServer(id);
  },
  setRsvpField(field, val, rerender = false) {
    const draft = ensureRsvpDraft();
    draft[field] = val;
    draft.error = '';
    if (rerender) render();
  },
  toggleRsvpVenue(locId, checked) {
    const draft = ensureRsvpDraft();
    const s = new Set(draft.venueVotes);
    if (checked) s.add(locId);
    else s.delete(locId);
    draft.venueVotes = Array.from(s);
  },
  async submitRsvp() {
    const draft = ensureRsvpDraft();
    const name = (draft.name || '').trim();
    const err = playerNameError(name, []);
    if (err) {
      draft.error = err;
      render();
      return;
    }
    saveBillPrefs({ defaultPlayerName: name });
    const voterToken = getOrCreateVoterToken();
    const venueVotes = state.poll.locations.length === 1
      ? [state.poll.locations[0].id]
      : draft.venueVotes;
    try {
      const res = await fetch('/api/poll/' + state.pollIdCurrent, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'respond',
          voterToken,
          name,
          status: draft.status,
          venueVotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        draft.error = data.error || 'Could not save RSVP';
        render();
        return;
      }
      state.pollResponses = data.responses || [];
      draft.existing = true;
      draft.error = '';
      rememberPlayers([name]);
      savePollToHistory(state.poll, state.pollResponses);
      showToast(draft.status === 'in' ? 'You’re on the list!' : 'RSVP updated');
      render();
    } catch {
      draft.error = 'Network error — check connection';
      render();
    }
  },
  async setCourtDecision(decision) {
    const ok = await savePollAdmin({ courtDecision: decision });
    if (ok) {
      const msg = decision === 'approved_2'
        ? '2nd court approved!'
        : (decision === 'capped_1' ? 'Capped at 1 court — extras waitlisted' : 'Reset to auto');
      showToast(msg);
    }
  },
  async lockVenue(locId) {
    const patch = { selectedLocationId: locId };
    // Auto-fill courtCost from the locked venue if current cost is still 0
    if (locId && state.poll && state.poll.bill && !state.poll.bill.courtCost) {
      const loc = state.poll.locations.find(l => l.id === locId);
      if (loc && loc.courtCost != null && loc.courtCost > 0) {
        patch.bill = { ...state.poll.bill, courtCost: loc.courtCost, totalCost: loc.courtCost };
      }
    }
    const ok = await savePollAdmin(patch);
    if (ok) showToast(locId ? 'Venue locked!' : 'Venue voting reopened');
  },
  async addManual() {
    const name = (state.pollManualName || '').trim();
    const err = playerNameError(name, state.pollResponses.map(r => r.name));
    if (err) { showToast(err); return; }
    const prevName = state.pollManualName;
    state.pollManualName = '';
    const ok = await savePollAdmin({
      addManualResponse: { name, status: state.pollManualStatus || 'in' },
    });
    if (ok) {
      rememberPlayers([name]);
      showToast(name + ' added');
      const input = document.getElementById('manualPlayerInput');
      if (input) input.focus();
    } else {
      state.pollManualName = prevName;
      render();
    }
  },
  async moveVoter(voterToken, status) {
    await savePollAdmin({ updateVoter: { voterToken, status } });
  },
  async removeVoter(voterToken) {
    if (!confirm('Remove this player from the poll?')) return;
    await savePollAdmin({ removeVoterToken: voterToken });
  },
  async startTournamentFromPoll() {
    const poll = state.poll;
    if (!poll) return;
    const ps = computePollState(poll, state.pollResponses);
    const players = ps.confirmed.map(r => r.name);
    if (players.length < 4) { showToast('Need at least 4 confirmed players'); return; }
    const courts = Math.max(1, Math.min(4, Math.min(ps.effectiveCourts, Math.floor(players.length / 4))));
    const fmt = poll.format === 'mexicano' ? 'mexicano' : 'americano';
    const targetRounds = fmt === 'mexicano' ? 8 : null;
    const rounds = fmt === 'mexicano'
      ? [generateRounds(players, courts)[0]]
      : generateRounds(players, courts);
    const scores = rounds.map(r => r.matches.map(() => ({ team1: '', team2: '' })));
    const venue = ps.activeLocation ? ps.activeLocation.name : '';
    const handoffBill = poll.bill
      ? (poll.bill.enabled && poll.bill.courtsOverride == null && ps.effectiveCourts !== courts
        ? { ...poll.bill, courtsOverride: ps.effectiveCourts }
        : poll.bill)
      : null;

    try {
      const res = await fetch('/api/tournament', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          players,
          courts,
          pointsPerMatch: poll.pointsPerMatch || 24,
          rounds,
          scores,
          format: fmt,
          targetRounds,
          pollId: poll.id,
          venue,
          bill: handoffBill,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'Could not start tournament');
        return;
      }
      localStorage.setItem('americano_token_' + data.id, data.editToken);
      localStorage.setItem('americano_admin_' + data.id, data.adminCode);
      localStorage.setItem('americano_role_' + data.id, 'creator');
      rememberPlayers(players);

      // Save snapshot to tournament history immediately
      const list = loadHistory().filter(item => item.key !== data.id);
      list.unshift({
        key: data.id,
        tournamentId: data.id,
        format: fmt,
        targetRounds,
        players,
        courts,
        pointsPerMatch: poll.pointsPerMatch || 24,
        venue,
        rounds,
        scores,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        isViewer: false,
      });
      writeHistory(list);

      await savePollAdmin({ tournamentId: data.id });
      showToast('Tournament started!');
      window.appActions.openTournament(data.id);
    } catch {
      showToast('Network error — could not start tournament');
    }
  },
  copyLink() {
    copyText(pollShareUrl(), 'Poll link copied!');
  },
  copyInvite() {
    if (!state.poll) return;
    const ps = computePollState(state.poll, state.pollResponses);
    const text = formatWhatsAppInvite({ poll: state.poll, pollState: ps, shareUrl: pollShareUrl() });
    shareOrCopy({ title: state.poll.title, text, doneMsg: 'WhatsApp invite copied!' });
  },
  copyAdminCode() { copyText(state.pollAdminCode, 'Admin code copied!'); },
  copyAdminLink() { copyText(pollAdminUrl(), 'Admin link copied!'); },
  submitAdminCode() {
    const el = document.getElementById('pollAdminInput');
    if (el) this.joinAsAdmin(el.value);
  },
  async joinAsAdmin(code) {
    code = (code || '').trim().toLowerCase();
    if (!code) return;
    try {
      const res = await fetch('/api/poll/' + state.pollIdCurrent, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ editToken: code, verifyOnly: true }),
      });
      if (res.ok) {
        localStorage.setItem('americano_poll_token_' + state.pollIdCurrent, code);
        state.pollEditToken = code;
        state.pollIsViewer = false;
        state.pollIsCreator = false;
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
    if (!confirm('Reset the admin code? Anyone using the old code or link will lose access.')) return;
    const ok = await savePollAdmin({ rotateAdminCode: true });
    if (ok) showToast('New admin code generated');
  },
};
