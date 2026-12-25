// Pure, DOM-free business logic shared by the browser app and Node tests.

export function isValidPlayerName(p) {
  return typeof p === 'string' && p.length > 0 && p.length <= 30 &&
    !/[<>"'`\x00-\x1f]/.test(p) &&
    !Object.prototype.hasOwnProperty.call(Object.prototype, p);
}

export function playerNameError(name, existingPlayers = []) {
  if (!name) return 'Enter a name.';
  if (name.length > 30) return 'Names can be up to 30 characters.';
  if (/[<>"'`\x00-\x1f]/.test(name)) return 'Names can’t contain < > " \' or `.';
  if (Object.prototype.hasOwnProperty.call(Object.prototype, name)) {
    return '“' + name + '” can’t be used as a name. Try another.';
  }
  if (existingPlayers.some(p => p.toLowerCase() === name.toLowerCase())) {
    return name + ' is already in the list.';
  }
  return '';
}

export function courtsInUse(playerCount, courts) {
  return Math.min(courts, Math.floor(playerCount / 4));
}

export function isMatchScored(s) {
  return !!s && s.team1 !== '' && s.team2 !== '';
}

export function isRoundScored(rs) {
  return Array.isArray(rs) && rs.every(isMatchScored);
}

// Parse WhatsApp / group-chat lists such as:
//   "1. Joash ✅\n2) Sam - paid\n• Alex\nBen, Chris"
export function parsePlayerList(rawText, existingPlayers = []) {
  const added = [];
  const skipped = [];
  const seen = new Set(existingPlayers.map(p => p.toLowerCase()));
  const lines = String(rawText || '').split(/[\n\r]+/);
  const tokens = [];
  for (const line of lines) {
    // Split comma-separated lists only when no numbering/bullet structure is implied per chunk
    if (line.includes(',') && !/^\s*\d+[.)]/.test(line)) {
      tokens.push(...line.split(','));
    } else {
      tokens.push(line);
    }
  }
  for (const raw of tokens) {
    let s = raw.trim();
    if (!s) continue;
    // Strip leading numbering / bullets / checkboxes: "1.", "2)", "03 -", "- ", "• ", "* ", "[x] "
    s = s.replace(/^\s*(?:\d{1,2}\s*[.):\-–—]\s*|[-•*+·]\s+|\[[ xX]?\]\s*)/, '');
    // Strip trailing emojis, checkmarks, parenthetical status like "(paid)" or "(maybe)"
    s = s.replace(/\s*\((?:in|out|maybe|paid|unpaid|tbc|waitlist|confirmed)\)\s*$/i, '');
    s = s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '');
    // Strip trailing dash notes like " - paid" / " - in"
    s = s.replace(/\s+[-–—]\s*(?:in|out|maybe|paid|unpaid|tbc)\s*$/i, '');
    // Clean disallowed markup chars only if trailing whitespace remains
    s = s.replace(/\s+/g, ' ').trim();
    if (!s) continue;
    if (s.length > 30) s = s.slice(0, 30).trim();
    const err = playerNameError(s, []);
    if (err) {
      skipped.push(raw.trim());
      continue;
    }
    const lower = s.toLowerCase();
    if (seen.has(lower)) {
      continue;
    }
    seen.add(lower);
    added.push(s);
  }
  return { added, skipped };
}

function shuffleArray(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function pairKey(a, b) {
  return a < b ? a + ',' + b : b + ',' + a;
}

// Opponent- and partner-aware Americano round generator with optional index shuffle.
export function generateRounds(players, courts, { shuffle = true } = {}) {
  const n = players.length;
  const matchesPerRound = courtsInUse(n, courts);
  if (matchesPerRound <= 0) return [];
  const playersPerRound = matchesPerRound * 4;
  const ordered = shuffle ? shuffleArray(players) : players.slice();

  const pairs = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      pairs.push([i, j]);
    }
  }

  const rounds = [];
  const usedPairSets = new Set();
  const opponentCounts = new Map();
  const playerRoundCount = new Array(n).fill(0);
  const restCount = new Array(n).fill(0);

  let targetRounds;
  if (playersPerRound >= n) {
    targetRounds = n - 1;
  } else {
    targetRounds = n <= 4 ? 3 : n === 5 ? 5 : n === 6 ? 6 : n === 7 ? 7 : Math.min(n + 2, 12);
  }

  for (let r = 0; r < targetRounds; r++) {
    const matches = [];
    const usedInRound = new Set();
    for (let m = 0; m < matchesPerRound; m++) {
      let bestMatch = null;
      let bestScore = -Infinity;
      for (let a = 0; a < pairs.length; a++) {
        const a1 = pairs[a][0], a2 = pairs[a][1];
        if (usedInRound.has(a1) || usedInRound.has(a2)) continue;
        const pairAKey = pairKey(a1, a2);
        const pairANew = !usedPairSets.has(pairAKey) ? 1 : 0;
        for (let b = a + 1; b < pairs.length; b++) {
          const b1 = pairs[b][0], b2 = pairs[b][1];
          if (usedInRound.has(b1) || usedInRound.has(b2)) continue;
          if (b1 === a1 || b1 === a2 || b2 === a1 || b2 === a2) continue;
          const pairBKey = pairKey(b1, b2);
          const pairBNew = !usedPairSets.has(pairBKey) ? 1 : 0;
          const counts = [
            playerRoundCount[a1], playerRoundCount[a2],
            playerRoundCount[b1], playerRoundCount[b2],
          ];
          const totalPlayed = counts[0] + counts[1] + counts[2] + counts[3];
          const maxCount = Math.max(counts[0], counts[1], counts[2], counts[3]);
          const minAll = Math.min(...playerRoundCount);
          const behindBonus = counts.reduce((s, c) => s + (c === minAll ? 1 : 0), 0);
          const oppPenalty =
            (opponentCounts.get(pairKey(a1, b1)) || 0) +
            (opponentCounts.get(pairKey(a1, b2)) || 0) +
            (opponentCounts.get(pairKey(a2, b1)) || 0) +
            (opponentCounts.get(pairKey(a2, b2)) || 0);
          const score =
            behindBonus * 2000 +
            (pairANew + pairBNew) * 500 -
            maxCount * 800 -
            totalPlayed * 200 -
            oppPenalty * 35;
          if (score > bestScore) {
            bestScore = score;
            bestMatch = { team1: [a1, a2], team2: [b1, b2], pairAKey, pairBKey };
          }
        }
      }
      if (!bestMatch) break;
      const [a1, a2] = bestMatch.team1;
      const [b1, b2] = bestMatch.team2;
      [a1, a2, b1, b2].forEach(p => {
        usedInRound.add(p);
        playerRoundCount[p]++;
      });
      usedPairSets.add(bestMatch.pairAKey);
      usedPairSets.add(bestMatch.pairBKey);
      [pairKey(a1, b1), pairKey(a1, b2), pairKey(a2, b1), pairKey(a2, b2)].forEach(k => {
        opponentCounts.set(k, (opponentCounts.get(k) || 0) + 1);
      });
      matches.push({
        team1: [ordered[a1], ordered[a2]],
        team2: [ordered[b1], ordered[b2]],
      });
    }
    if (matches.length === 0) break;
    const resting = [];
    for (let i = 0; i < n; i++) {
      if (!usedInRound.has(i)) {
        resting.push(ordered[i]);
        restCount[i]++;
      }
    }
    rounds.push({ matches, rest: resting });
  }
  return rounds;
}

export function addBonusRoundLogic(players, courts, existingRounds) {
  const n = players.length;
  const matchesPerRound = courtsInUse(n, courts);
  if (n < 4 || matchesPerRound <= 0) return null;

  const usedPartners = new Set();
  const opponentCounts = new Map();
  const playCount = Object.create(null);
  players.forEach(p => { playCount[p] = 0; });

  const namePairKey = (x, y) => (x < y ? x + '|' + y : y + '|' + x);

  existingRounds.forEach(r => {
    r.matches.forEach(m => {
      usedPartners.add(namePairKey(m.team1[0], m.team1[1]));
      usedPartners.add(namePairKey(m.team2[0], m.team2[1]));
      m.team1.forEach(p => { playCount[p] = (playCount[p] || 0) + 1; });
      m.team2.forEach(p => { playCount[p] = (playCount[p] || 0) + 1; });
      m.team1.forEach(a => {
        m.team2.forEach(b => {
          const k = namePairKey(a, b);
          opponentCounts.set(k, (opponentCounts.get(k) || 0) + 1);
        });
      });
    });
  });

  const allPairs = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      allPairs.push([players[i], players[j]]);
    }
  }

  const matches = [];
  const usedInRound = new Set();
  for (let m = 0; m < matchesPerRound; m++) {
    let bestMatch = null;
    let bestScore = -Infinity;
    for (let a = 0; a < allPairs.length; a++) {
      const [a1, a2] = allPairs[a];
      if (usedInRound.has(a1) || usedInRound.has(a2)) continue;
      const pairAKey = namePairKey(a1, a2);
      const pairANew = !usedPartners.has(pairAKey) ? 1 : 0;
      for (let b = a + 1; b < allPairs.length; b++) {
        const [b1, b2] = allPairs[b];
        if (usedInRound.has(b1) || usedInRound.has(b2)) continue;
        if (b1 === a1 || b1 === a2 || b2 === a1 || b2 === a2) continue;
        const pairBKey = namePairKey(b1, b2);
        const pairBNew = !usedPartners.has(pairBKey) ? 1 : 0;
        const counts = [playCount[a1], playCount[a2], playCount[b1], playCount[b2]];
        const totalPlayed = counts[0] + counts[1] + counts[2] + counts[3];
        const maxCount = Math.max(counts[0], counts[1], counts[2], counts[3]);
        const minAll = Math.min(...players.map(p => playCount[p]));
        const behindBonus = counts.reduce((s, c) => s + (c === minAll ? 1 : 0), 0);
        const oppPenalty =
          (opponentCounts.get(namePairKey(a1, b1)) || 0) +
          (opponentCounts.get(namePairKey(a1, b2)) || 0) +
          (opponentCounts.get(namePairKey(a2, b1)) || 0) +
          (opponentCounts.get(namePairKey(a2, b2)) || 0);
        const score =
          behindBonus * 1000 +
          (pairANew + pairBNew) * 500 -
          maxCount * 400 -
          totalPlayed * 100 -
          oppPenalty * 35;
        if (score > bestScore) {
          bestScore = score;
          bestMatch = { team1: [a1, a2], team2: [b1, b2] };
        }
      }
    }
    if (!bestMatch) break;
    bestMatch.team1.forEach(p => { usedInRound.add(p); playCount[p]++; });
    bestMatch.team2.forEach(p => { usedInRound.add(p); playCount[p]++; });
    usedPartners.add(namePairKey(bestMatch.team1[0], bestMatch.team1[1]));
    usedPartners.add(namePairKey(bestMatch.team2[0], bestMatch.team2[1]));
    matches.push(bestMatch);
  }
  if (!matches.length) return null;
  const rest = players.filter(p => !usedInRound.has(p));
  return { matches, rest };
}

// --- PadelKinetics (Android) scores a match point by point ---
// Its AmericanoPadel.kt has the other half of both links, so they have to change together.

export const PADELKINETICS_PACKAGE = 'com.htidev.padelkinetics';

// Opens the app with one match. Chrome goes to fallbackUrl if the app is gone.
export function scoreMatchLink({ tournamentId, roundIdx, matchIdx, points, match, fallbackUrl }) {
  const names = [...match.team1, ...match.team2];
  const query = [
    ['t', tournamentId], ['r', roundIdx], ['m', matchIdx], ['p', points],
    ['a', names[0]], ['b', names[1]], ['c', names[2]], ['d', names[3]],
  ].map(([key, value]) => key + '=' + encodeURIComponent(value)).join('&');
  return 'intent://score?' + query + '#Intent;scheme=padelkinetics;package=' + PADELKINETICS_PACKAGE +
    ';S.browser_fallback_url=' + encodeURIComponent(fallbackUrl) + ';end';
}

// The app comes back to /<tournament>#score=<round>.<match>.<team1>-<team2>, counted from 0.
export function parseScoreHash(hash) {
  const m = /^#score=(\d{1,2})\.(\d)\.(\d{1,2})-(\d{1,2})$/.exec(hash || '');
  return m ? { roundIdx: +m[1], matchIdx: +m[2], team1: +m[3], team2: +m[4] } : null;
}

// Anyone can write such a link, so a result has to fit the tournament. A match that
// was stopped early has fewer points than the others, but it can't have more.
export function resultFits(result, rounds, pointsPerMatch) {
  const total = result.team1 + result.team2;
  return !!rounds[result.roundIdx] && !!rounds[result.roundIdx].matches[result.matchIdx] &&
    total > 0 && total <= pointsPerMatch;
}

export function computeStandings(players, rounds, scores, sortBy = 'points') {
  const map = Object.create(null);
  players.forEach(p => {
    map[p] = {
      name: p,
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      points: 0,
      pointsAgainst: 0,
      diff: 0,
      avg: 0,
    };
  });

  (scores || []).forEach((rs, ri) => {
    (rs || []).forEach((s, mi) => {
      if (!isMatchScored(s) || !rounds[ri] || !rounds[ri].matches[mi]) return;
      const m = rounds[ri].matches[mi];
      const s1 = Number(s.team1);
      const s2 = Number(s.team2);
      m.team1.forEach(p => {
        const st = map[p];
        if (!st) return;
        st.played++;
        st.points += s1;
        st.pointsAgainst += s2;
        if (s1 > s2) st.wins++;
        else if (s1 < s2) st.losses++;
        else st.draws++;
      });
      m.team2.forEach(p => {
        const st = map[p];
        if (!st) return;
        st.played++;
        st.points += s2;
        st.pointsAgainst += s1;
        if (s2 > s1) st.wins++;
        else if (s2 < s1) st.losses++;
        else st.draws++;
      });
    });
  });

  const list = players.map(p => {
    const st = map[p];
    st.diff = st.points - st.pointsAgainst;
    st.avg = st.played > 0 ? st.points / st.played : 0;
    return st;
  });

  if (sortBy === 'avg') {
    list.sort((a, b) =>
      b.avg - a.avg ||
      b.diff - a.diff ||
      b.points - a.points ||
      b.played - a.played
    );
  } else {
    list.sort((a, b) =>
      b.points - a.points ||
      b.diff - a.diff ||
      b.wins - a.wins ||
      a.played - b.played
    );
  }
  return list;
}

export function generateMexicanoRoundLogic(players, courts, rounds, scores) {
  const n = players.length;
  const matchesPerRound = courtsInUse(n, courts);
  const playersPerRound = matchesPerRound * 4;
  const numResting = n - playersPerRound;

  const restCount = Object.create(null);
  players.forEach(p => { restCount[p] = 0; });
  rounds.forEach(r => {
    r.rest.forEach(p => { if (p in restCount) restCount[p]++; });
  });

  const standings = computeStandings(players, rounds, scores, 'points');
  const rankOf = Object.create(null);
  standings.forEach((s, i) => { rankOf[s.name] = i; });

  const resters = players.slice().sort((a, b) =>
    restCount[a] - restCount[b] || rankOf[b] - rankOf[a]
  ).slice(0, numResting);
  const restSet = new Set(resters);

  const playing = standings.map(s => s.name).filter(p => !restSet.has(p));
  const matches = [];
  for (let c = 0; c < matchesPerRound; c++) {
    const g = playing.slice(c * 4, c * 4 + 4);
    matches.push({ team1: [g[0], g[3]], team2: [g[1], g[2]] });
  }
  return { matches, rest: resters };
}

// Compute court scaling, approval status, roster buckets, and venue tallies for a poll.
export function computePollState(poll, responses = []) {
  const locations = Array.isArray(poll?.locations) ? poll.locations : [];
  const locationMode = poll?.locationMode || (locations.length === 1 ? 'fixed' : 'poll');
  const decision = poll?.courtDecision || 'auto';

  const inList = [];
  const maybeList = [];
  const outList = [];
  responses.forEach(r => {
    if (r.status === 'in') inList.push(r);
    else if (r.status === 'maybe') maybeList.push(r);
    else outList.push(r);
  });

  const inCount = inList.length;
  let effectiveCourts = 1;
  let targetCourts = 1;
  let needsAdminApproval = false;
  let courtStatus = 'gathering'; // gathering | confirmed_1 | pending_2 | approved_2 | capped_1 | pending_3 | approved_3 | approved_4
  let confirmed = [];
  let pending = [];
  let waitlist = [];

  if (decision === 'capped_1') {
    effectiveCourts = 1;
    targetCourts = 1;
    confirmed = inList.slice(0, 6);
    waitlist = inList.slice(6);
    courtStatus = inCount < 4 ? 'gathering' : 'capped_1';
  } else if (decision === 'approved_2') {
    effectiveCourts = 2;
    if (inCount > 12) {
      needsAdminApproval = true;
      targetCourts = 3;
      confirmed = inList.slice(0, 12);
      pending = inList.slice(12, 18);
      waitlist = inList.slice(18);
      courtStatus = 'pending_3';
    } else {
      targetCourts = 2;
      confirmed = inList.slice(0, 12);
      courtStatus = 'approved_2';
    }
  } else if (decision === 'approved_3') {
    effectiveCourts = 3;
    targetCourts = inCount > 18 ? 4 : 3;
    needsAdminApproval = inCount > 18;
    confirmed = inList.slice(0, 18);
    pending = inList.slice(18, 24);
    waitlist = inList.slice(24);
    courtStatus = 'approved_3';
  } else if (decision === 'approved_4') {
    effectiveCourts = 4;
    targetCourts = 4;
    confirmed = inList.slice(0, 24);
    waitlist = inList.slice(24);
    courtStatus = 'approved_4';
  } else {
    // 'auto'
    if (inCount <= 3) {
      effectiveCourts = 1;
      targetCourts = 1;
      confirmed = inList;
      courtStatus = 'gathering';
    } else if (inCount <= 6) {
      effectiveCourts = 1;
      targetCourts = 1;
      confirmed = inList;
      courtStatus = 'confirmed_1';
    } else {
      effectiveCourts = 1;
      targetCourts = 2;
      needsAdminApproval = true;
      confirmed = inList.slice(0, 6);
      pending = inList.slice(6, 12);
      waitlist = inList.slice(12);
      courtStatus = 'pending_2';
    }
  }

  const needsOneMoreForTwoCourts = (courtStatus === 'pending_2' && inCount === 7);

  // Venue vote tallies
  const voteTallies = locations.map(loc => {
    let inVotes = 0;
    let maybeVotes = 0;
    const voters = [];
    responses.forEach(r => {
      if (Array.isArray(r.venueVotes) && r.venueVotes.includes(loc.id)) {
        if (r.status === 'in') {
          inVotes++;
          voters.push(r.name);
        } else if (r.status === 'maybe') {
          maybeVotes++;
          voters.push(r.name + ' (maybe)');
        }
      }
    });
    return {
      ...loc,
      inVotes,
      maybeVotes,
      totalVotes: inVotes + maybeVotes,
      voters,
    };
  });

  let leadingLocation = null;
  if (voteTallies.length > 0) {
    leadingLocation = voteTallies.slice().sort((a, b) =>
      b.inVotes - a.inVotes || b.totalVotes - a.totalVotes
    )[0];
  }

  const lockedLocation = poll?.selectedLocationId
    ? (locations.find(l => l.id === poll.selectedLocationId) || null)
    : (locations.length === 1 ? locations[0] : null);

  const activeLocation = lockedLocation || leadingLocation || null;

  return {
    locationMode,
    inList,
    maybeList,
    outList,
    inCount,
    effectiveCourts,
    targetCourts,
    needsAdminApproval,
    needsOneMoreForTwoCourts,
    courtStatus,
    confirmed,
    pending,
    waitlist,
    voteTallies,
    leadingLocation,
    lockedLocation,
    activeLocation,
  };
}

function roundUpTo(amount, step) {
  if (!step || step <= 0) return Math.round(amount * 100) / 100;
  return Math.ceil((amount - 1e-9) / step) * step;
}

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// Compute bill breakdown, per-player owes, payment progress, and minimal transfers.
export function computeBill(bill, confirmedPlayers = [], effectiveCourts = 1) {
  const safeBill = bill || {
    enabled: false,
    currency: 'R',
    pricingMode: 'perCourt',
    courtCost: 0,
    totalCost: 0,
    perCourtCosts: [],
    courtsOverride: null,
    rounding: 0,
    paymentNote: '',
    bookedBy: '',
    extras: [],
    chargedOverrides: {},
    payments: {},
  };

  const currency = safeBill.currency || 'R';
  const courtsCount = safeBill.courtsOverride || Math.max(1, effectiveCourts || 1);
  const overrides = safeBill.chargedOverrides || {};
  const payments = safeBill.payments || {};

  // Determine billable players (confirmed + explicit true overrides - explicit false overrides)
  const billableSet = new Set(confirmedPlayers);
  Object.keys(overrides).forEach(name => {
    if (overrides[name] === true) billableSet.add(name);
    else if (overrides[name] === false) billableSet.delete(name);
  });

  // Preserve confirmed order, then append extra charged overrides (e.g. late dropouts)
  const billablePlayers = [];
  const addedSeen = new Set();
  confirmedPlayers.forEach(p => {
    if (billableSet.has(p) && !addedSeen.has(p)) {
      billablePlayers.push(p);
      addedSeen.add(p);
    }
  });
  Object.keys(overrides).forEach(p => {
    if (overrides[p] === true && !addedSeen.has(p)) {
      billablePlayers.push(p);
      addedSeen.add(p);
    }
  });

  // Exempt confirmed players (so UI can show them struck-through with re-include button)
  const exemptPlayers = confirmedPlayers.filter(p => overrides[p] === false);

  // Court cost
  let courtTotal = 0;
  if (safeBill.pricingMode === 'total') {
    courtTotal = Number(safeBill.totalCost) || 0;
  } else if (safeBill.pricingMode === 'customCourts') {
    const arr = Array.isArray(safeBill.perCourtCosts) ? safeBill.perCourtCosts : [];
    for (let i = 0; i < courtsCount; i++) {
      courtTotal += Number(arr[i] !== undefined ? arr[i] : safeBill.courtCost) || 0;
    }
  } else {
    courtTotal = (Number(safeBill.courtCost) || 0) * courtsCount;
  }

  // Extras
  const extras = Array.isArray(safeBill.extras) ? safeBill.extras : [];
  let sharedExtrasTotal = 0;
  let individualExtrasTotal = 0;
  const individualByPlayer = Object.create(null);
  const paidByPlayer = Object.create(null);

  if (safeBill.bookedBy) {
    paidByPlayer[safeBill.bookedBy] = (paidByPlayer[safeBill.bookedBy] || 0) + courtTotal;
  }

  extras.forEach(ex => {
    const amt = Number(ex.amount) || 0;
    if (ex.paidBy) {
      paidByPlayer[ex.paidBy] = (paidByPlayer[ex.paidBy] || 0) + amt;
    }
    if (ex.split === 'individual') {
      const targets = (Array.isArray(ex.players) ? ex.players : []).filter(p => p);
      if (targets.length > 0) {
        individualExtrasTotal += amt;
        const share = amt / targets.length;
        targets.forEach(p => {
          individualByPlayer[p] = (individualByPlayer[p] || 0) + share;
        });
      } else {
        // Fallback if no player selected: treat as shared so money isn't silently dropped
        sharedExtrasTotal += amt;
      }
    } else {
      sharedExtrasTotal += amt;
    }
  });

  const sharedPool = courtTotal + sharedExtrasTotal;
  const grandTotal = round2(courtTotal + sharedExtrasTotal + individualExtrasTotal);
  const billableCount = billablePlayers.length;
  const courtPerPerson = billableCount > 0 ? courtTotal / billableCount : 0;
  const sharedExtrasPerPerson = billableCount > 0 ? sharedExtrasTotal / billableCount : 0;

  // Include anyone who has an individual extra even if not in confirmed list
  const allAccountedPlayers = billablePlayers.slice();
  Object.keys(individualByPlayer).forEach(p => {
    if (!allAccountedPlayers.includes(p)) allAccountedPlayers.push(p);
  });

  const playerRows = allAccountedPlayers.map(name => {
    const isBillable = billableSet.has(name);
    const courtShare = isBillable ? courtPerPerson : 0;
    const sharedExtraShare = isBillable ? sharedExtrasPerPerson : 0;
    const indivExtraShare = individualByPlayer[name] || 0;
    const rawOwed = courtShare + sharedExtraShare + indivExtraShare;
    const owed = rawOwed > 0 ? roundUpTo(rawOwed, safeBill.rounding || 0) : 0;
    const paidAmount = round2(paidByPlayer[name] || 0);
    const status = payments[name] || 'unpaid';
    return {
      name,
      isBillable,
      isDropoutCharge: !confirmedPlayers.includes(name) && overrides[name] === true,
      courtShare: round2(courtShare),
      sharedExtraShare: round2(sharedExtraShare),
      individualExtraShare: round2(indivExtraShare),
      rawOwed: round2(rawOwed),
      owed: round2(owed),
      paidAmount,
      net: round2(paidAmount - owed),
      status,
    };
  });

  const roundedTotal = round2(playerRows.reduce((s, r) => s + r.owed, 0));
  const roundingSurplus = round2(roundedTotal - grandTotal);

  let collectedTotal = 0;
  let paidCount = 0;
  let claimedCount = 0;
  playerRows.forEach(r => {
    if (r.status === 'paid') {
      collectedTotal += r.owed;
      paidCount++;
    } else if (r.status === 'claimed') {
      claimedCount++;
    }
  });
  collectedTotal = round2(collectedTotal);
  const outstandingTotal = round2(Math.max(0, roundedTotal - collectedTotal));

  // Minimal transfers when payers exist
  const payerNames = Object.keys(paidByPlayer).filter(p => paidByPlayer[p] > 0);
  const transfers = [];
  if (payerNames.length > 0 && playerRows.length > 0) {
    // Build net balances across everyone who owes or paid
    const balanceMap = Object.create(null);
    playerRows.forEach(r => {
      balanceMap[r.name] = r.paidAmount - r.rawOwed;
    });
    payerNames.forEach(p => {
      if (!(p in balanceMap)) {
        balanceMap[p] = paidByPlayer[p];
      }
    });

    const debtors = [];
    const creditors = [];
    Object.keys(balanceMap).forEach(name => {
      const val = round2(balanceMap[name]);
      if (val < -0.01) debtors.push({ name, amt: -val });
      else if (val > 0.01) creditors.push({ name, amt: val });
    });
    debtors.sort((a, b) => b.amt - a.amt);
    creditors.sort((a, b) => b.amt - a.amt);

    let di = 0;
    let ci = 0;
    while (di < debtors.length && ci < creditors.length) {
      const pay = round2(Math.min(debtors[di].amt, creditors[ci].amt));
      if (pay > 0.01) {
        transfers.push({
          from: debtors[di].name,
          to: creditors[ci].name,
          amount: pay,
        });
      }
      debtors[di].amt = round2(debtors[di].amt - pay);
      creditors[ci].amt = round2(creditors[ci].amt - pay);
      if (debtors[di].amt <= 0.01) di++;
      if (creditors[ci].amt <= 0.01) ci++;
    }
  }

  return {
    currency,
    courtsCount,
    courtTotal: round2(courtTotal),
    sharedExtrasTotal: round2(sharedExtrasTotal),
    individualExtrasTotal: round2(individualExtrasTotal),
    sharedPool: round2(sharedPool),
    grandTotal,
    roundedTotal,
    roundingSurplus,
    perPersonBase: billableCount > 0 ? roundUpTo(sharedPool / billableCount, safeBill.rounding || 0) : 0,
    billablePlayers,
    exemptPlayers,
    billableCount,
    playerRows,
    paidCount,
    claimedCount,
    collectedTotal,
    outstandingTotal,
    payerNames,
    transfers,
  };
}

export function fmtMoney(amount, currency = 'R') {
  const n = Number(amount) || 0;
  const isWhole = Math.abs(n - Math.round(n)) < 0.005;
  const formatted = isWhole ? String(Math.round(n)) : n.toFixed(2);
  return currency + formatted;
}

export function formatWhatsAppInvite({ poll, pollState, shareUrl }) {
  const lines = [];
  lines.push('🎾 *' + (poll.title || 'Padel Session') + '*');
  if (poll.dateTime) {
    const d = new Date(poll.dateTime);
    if (!isNaN(d.getTime())) {
      lines.push('📅 ' + d.toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) +
        (poll.durationMins ? ' (' + poll.durationMins + ' min)' : ''));
    } else {
      lines.push('📅 ' + poll.dateTime);
    }
  }
  if (pollState.lockedLocation) {
    lines.push('📍 ' + pollState.lockedLocation.name);
  } else if (poll.locations.length > 1) {
    lines.push('📍 Vote venue: ' + poll.locations.map(l => l.name).join(' / '));
  }
  lines.push('👥 ' + pollState.inCount + ' in' + (pollState.maybeList.length ? ', ' + pollState.maybeList.length + ' maybe' : '') +
    (pollState.needsAdminApproval ? ' (2nd court pending approval)' : ''));
  if (poll.notes) lines.push('📝 ' + poll.notes);
  lines.push('');
  lines.push('RSVP here: ' + shareUrl);
  return lines.join('\n');
}

export function formatWhatsAppBill({ title, venue, bill, summary, shareUrl }) {
  const cur = summary.currency;
  const lines = [];
  lines.push('💸 *' + (title || 'Padel Session') + ' — Bill Split*');
  if (venue) lines.push('📍 ' + venue);
  lines.push('🏟️ ' + summary.courtsCount + ' court' + (summary.courtsCount > 1 ? 's' : '') + ' · Total: *' + fmtMoney(summary.grandTotal, cur) + '*');
  if (bill.extras && bill.extras.length) {
    const extrasDesc = bill.extras.map(e => e.label + ' ' + fmtMoney(e.amount, cur)).join(', ');
    lines.push('➕ Extras: ' + extrasDesc);
  }
  lines.push('');
  summary.playerRows.forEach(r => {
    const icon = r.status === 'paid' ? '✅' : (r.status === 'claimed' ? '🕒' : '⬜');
    const note = r.status === 'paid' ? ' (Paid)' : (r.status === 'claimed' ? ' (Marked paid)' : '');
    lines.push(icon + ' ' + r.name + ': ' + fmtMoney(r.owed, cur) + note);
  });
  if (summary.transfers.length > 1 || (summary.payerNames.length > 1 && summary.transfers.length > 0)) {
    lines.push('');
    lines.push('*Settle up:*');
    summary.transfers.forEach(t => {
      lines.push('• ' + t.from + ' → ' + t.to + ': ' + fmtMoney(t.amount, cur));
    });
  }
  if (bill.paymentNote) {
    lines.push('');
    lines.push('🏦 *Pay to:* ' + bill.paymentNote);
  }
  if (shareUrl) {
    lines.push('');
    lines.push('View & mark paid: ' + shareUrl);
  }
  return lines.join('\n');
}

export function formatWhatsAppStandings({ formatName, venue, players, standings, sortBy = 'points', shareUrl }) {
  const medals = ['🥇', '🥈', '🥉'];
  const lines = [];
  lines.push('🏆 *' + formatName + ' Padel Standings*' + (venue ? ' · ' + venue : ''));
  lines.push(players.length + ' players' + (sortBy === 'avg' ? ' (sorted by avg)' : ''));
  lines.push('');
  standings.forEach((st, i) => {
    const prefix = i < 3 ? medals[i] : (i + 1) + '.';
    const scoreStr = sortBy === 'avg'
      ? st.avg.toFixed(1) + ' avg (' + st.points + ' pts)'
      : st.points + ' pts';
    const diffStr = st.diff > 0 ? '+' + st.diff : String(st.diff);
    lines.push(prefix + ' ' + st.name + ' — *' + scoreStr + '* · ' + st.wins + 'W · ' + diffStr);
  });
  if (shareUrl) {
    lines.push('');
    lines.push('Live scores: ' + shareUrl);
  }
  return lines.join('\n');
}
