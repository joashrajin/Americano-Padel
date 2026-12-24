// Automated test suite using Node's built-in test runner.
// Tests pure logic (public/js/logic.js) and Spacefast API functions with an
// in-memory MySQL/D1-compatible mock DB.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parsePlayerList,
  generateRounds,
  addBonusRoundLogic,
  computeStandings,
  computePollState,
  computeBill,
  formatWhatsAppBill,
  formatWhatsAppStandings,
} from '../public/js/logic.js';

import * as pollRoute from '../spacefast/functions/api/poll.js';
import * as pollIdRoute from '../spacefast/functions/api/poll/[id].js';
import * as tournamentRoute from '../spacefast/functions/api/tournament.js';
import * as tournamentIdRoute from '../spacefast/functions/api/tournament/[id].js';
import * as cleanupRoute from '../spacefast/functions/api/cleanup.js';

// --- Faithful in-memory mock for Spacefast env.DB (MySQL-over-D1 API) ---
function createMockDb() {
  const tournaments = new Map();
  const polls = new Map();
  const pollResponses = new Map(); // key: `${pollId}\0${voterToken}`

  function exec(sql, args = []) {
    const q = sql.trim();

    if (q.startsWith('CREATE TABLE IF NOT EXISTS')) {
      return { results: [] };
    }

    // Tournaments
    if (q.startsWith('SELECT payload FROM tournaments WHERE id = ? AND expires_at > ?')) {
      const [id, now] = args;
      const row = tournaments.get(id);
      return { results: row && row.expires_at > now ? [{ payload: row.payload }] : [] };
    }
    if (q.startsWith('SELECT id FROM tournaments WHERE id = ?')) {
      const [id] = args;
      return { results: tournaments.has(id) ? [{ id }] : [] };
    }
    if (q.startsWith('INSERT INTO tournaments')) {
      const [id, payload, expires_at] = args;
      tournaments.set(id, { id, payload, expires_at });
      return { results: [] };
    }
    if (q.startsWith('UPDATE tournaments SET payload = ?, expires_at = ? WHERE id = ?')) {
      const [payload, expires_at, id] = args;
      if (tournaments.has(id)) {
        tournaments.set(id, { id, payload, expires_at });
      }
      return { results: [] };
    }
    if (q.startsWith('DELETE FROM tournaments WHERE expires_at <= ?')) {
      const [now] = args;
      for (const [id, row] of tournaments.entries()) {
        if (row.expires_at <= now) tournaments.delete(id);
      }
      return { results: [] };
    }

    // Polls
    if (q.startsWith('SELECT payload FROM polls WHERE id = ? AND expires_at > ?')) {
      const [id, now] = args;
      const row = polls.get(id);
      return { results: row && row.expires_at > now ? [{ payload: row.payload }] : [] };
    }
    if (q.startsWith('SELECT id FROM polls WHERE id = ?')) {
      const [id] = args;
      return { results: polls.has(id) ? [{ id }] : [] };
    }
    if (q.startsWith('INSERT INTO polls')) {
      const [id, payload, expires_at] = args;
      polls.set(id, { id, payload, expires_at });
      return { results: [] };
    }
    if (q.startsWith('UPDATE polls SET payload = ?, expires_at = ? WHERE id = ?')) {
      const [payload, expires_at, id] = args;
      if (polls.has(id)) {
        polls.set(id, { id, payload, expires_at });
      }
      return { results: [] };
    }
    if (q.startsWith('UPDATE polls SET expires_at = ? WHERE id = ?')) {
      const [expires_at, id] = args;
      const row = polls.get(id);
      if (row) row.expires_at = expires_at;
      return { results: [] };
    }
    if (q.startsWith('DELETE FROM polls WHERE expires_at <= ?')) {
      const [now] = args;
      for (const [id, row] of polls.entries()) {
        if (row.expires_at <= now) polls.delete(id);
      }
      return { results: [] };
    }

    // Poll responses
    if (q.startsWith('SELECT voter_token, name, status, venue_votes, created_at, in_at, updated_at FROM poll_responses WHERE poll_id = ?')) {
      const [pollId] = args;
      const rows = Array.from(pollResponses.values())
        .filter(r => r.poll_id === pollId)
        .sort((a, b) => {
          const an = a.in_at == null ? 1 : 0;
          const bn = b.in_at == null ? 1 : 0;
          if (an !== bn) return an - bn;
          if (a.in_at != null && b.in_at != null && a.in_at !== b.in_at) return a.in_at - b.in_at;
          return a.created_at - b.created_at;
        });
      return { results: rows };
    }
    if (q.startsWith('INSERT INTO poll_responses')) {
      const [poll_id, voter_token, name, status, venue_votes, created_at, in_at, updated_at] = args;
      const key = poll_id + '\0' + voter_token;
      const existing = pollResponses.get(key);
      if (!existing) {
        pollResponses.set(key, {
          poll_id, voter_token, name, status, venue_votes, created_at, in_at, updated_at,
        });
      } else {
        pollResponses.set(key, {
          ...existing,
          name,
          status,
          venue_votes,
          in_at: status === 'in' ? (existing.in_at != null ? existing.in_at : in_at) : null,
          updated_at,
        });
      }
      return { results: [] };
    }
    if (q.startsWith('DELETE FROM poll_responses WHERE poll_id = ? AND voter_token = ?')) {
      const [poll_id, voter_token] = args;
      pollResponses.delete(poll_id + '\0' + voter_token);
      return { results: [] };
    }
    if (q.startsWith('DELETE FROM poll_responses WHERE poll_id NOT IN (SELECT id FROM polls)')) {
      for (const [key, row] of pollResponses.entries()) {
        if (!polls.has(row.poll_id)) pollResponses.delete(key);
      }
      return { results: [] };
    }

    throw new Error('Unsupported mock SQL: ' + q);
  }

  return {
    _tables: { tournaments, polls, pollResponses },
    prepare(sql) {
      let bound = [];
      return {
        bind(...args) {
          bound = args;
          return this;
        },
        async run() {
          return exec(sql, bound);
        },
        async all() {
          return exec(sql, bound);
        },
      };
    },
  };
}

function makeReq(url, method = 'GET', body = undefined) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  return new Request(url, init);
}

// ============================================================
// 1. PURE LOGIC TESTS (public/js/logic.js)
// ============================================================

test('parsePlayerList handles WhatsApp lists, bullets, commas, emojis, and duplicates', () => {
  const raw = [
    '1. Joash ✅',
    '2) Sam - paid',
    '• Alex (in)',
    '- Ben',
    'Chris, Dana',
    'joash', // duplicate (case-insensitive)
    'Eve', // already existing
    '<script>bad</script>', // invalid
  ].join('\n');
  const { added, skipped } = parsePlayerList(raw, ['Eve']);
  assert.deepEqual(added, ['Joash', 'Sam', 'Alex', 'Ben', 'Chris', 'Dana']);
  assert.equal(skipped.length, 1);
});

test('generateRounds produces valid disjoint matches and balanced rests for 4..12 players', () => {
  for (const n of [4, 5, 6, 7, 8, 9, 12]) {
    const players = Array.from({ length: n }, (_, i) => 'P' + (i + 1));
    const courts = Math.min(4, Math.floor(n / 4));
    const rounds = generateRounds(players, courts, { shuffle: false });
    assert.ok(rounds.length >= 3, `Expected >= 3 rounds for ${n} players`);

    const restCounts = Object.fromEntries(players.map(p => [p, 0]));
    for (const r of rounds) {
      const seen = new Set();
      for (const m of r.matches) {
        assert.equal(m.team1.length, 2);
        assert.equal(m.team2.length, 2);
        for (const p of [...m.team1, ...m.team2]) {
          assert.ok(!seen.has(p), `Duplicate player ${p} in round`);
          seen.add(p);
        }
      }
      for (const p of r.rest) {
        assert.ok(!seen.has(p), `Resting player ${p} also playing`);
        seen.add(p);
        restCounts[p]++;
      }
      assert.equal(seen.size, n);
    }
    const restVals = Object.values(restCounts);
    assert.ok(Math.max(...restVals) - Math.min(...restVals) <= 1, `Unbalanced rests for ${n}: ${JSON.stringify(restCounts)}`);

    const bonus = addBonusRoundLogic(players, courts, rounds);
    assert.ok(bonus && bonus.matches.length === courts);
  }
});

test('computeStandings tracks wins, diff, avg and sorts correctly', () => {
  const players = ['A', 'B', 'C', 'D', 'E'];
  const rounds = [
    { matches: [{ team1: ['A', 'B'], team2: ['C', 'D'] }], rest: ['E'] },
    { matches: [{ team1: ['A', 'E'], team2: ['B', 'C'] }], rest: ['D'] },
  ];
  const scores = [
    [{ team1: 16, team2: 8 }],
    [{ team1: 14, team2: 10 }],
  ];
  const byPts = computeStandings(players, rounds, scores, 'points');
  assert.equal(byPts[0].name, 'A');
  assert.equal(byPts[0].points, 30);
  assert.equal(byPts[0].wins, 2);
  assert.equal(byPts[0].diff, 12);
  assert.equal(byPts[0].avg, 15);

  const byAvg = computeStandings(players, rounds, scores, 'avg');
  assert.equal(byAvg[0].name, 'A');
  assert.equal(byAvg[1].name, 'E'); // 14 avg (1 match) beats B 13 avg (2 matches)
  assert.equal(byAvg[1].avg, 14);
});

test('computePollState implements 1-6 default, 7+ pending approval, capped_1, approved_2, and fixed venue', () => {
  const fixedPoll = {
    locationMode: 'fixed',
    locations: [{ id: 'loc_1', name: 'Club A', courtCost: 480 }],
    selectedLocationId: 'loc_1',
    courtDecision: 'auto',
  };
  const makeResp = count => Array.from({ length: count }, (_, i) => ({
    voterToken: 'v' + i, name: 'P' + (i + 1), status: 'in', venueVotes: ['loc_1'],
  }));

  const s3 = computePollState(fixedPoll, makeResp(3));
  assert.equal(s3.courtStatus, 'gathering');
  assert.equal(s3.effectiveCourts, 1);
  assert.equal(s3.needsAdminApproval, false);

  const s6 = computePollState(fixedPoll, makeResp(6));
  assert.equal(s6.courtStatus, 'confirmed_1');
  assert.equal(s6.effectiveCourts, 1);
  assert.equal(s6.confirmed.length, 6);
  assert.equal(s6.pending.length, 0);

  const s7 = computePollState(fixedPoll, makeResp(7));
  assert.equal(s7.courtStatus, 'pending_2');
  assert.equal(s7.needsAdminApproval, true);
  assert.equal(s7.needsOneMoreForTwoCourts, true);
  assert.equal(s7.confirmed.length, 6);
  assert.equal(s7.pending.length, 1);

  const s9 = computePollState(fixedPoll, makeResp(9));
  assert.equal(s9.courtStatus, 'pending_2');
  assert.equal(s9.needsOneMoreForTwoCourts, false);
  assert.equal(s9.confirmed.length, 6);
  assert.equal(s9.pending.length, 3);

  const sCapped = computePollState({ ...fixedPoll, courtDecision: 'capped_1' }, makeResp(9));
  assert.equal(sCapped.courtStatus, 'capped_1');
  assert.equal(sCapped.effectiveCourts, 1);
  assert.equal(sCapped.confirmed.length, 6);
  assert.equal(sCapped.waitlist.length, 3);

  const sApproved = computePollState({ ...fixedPoll, courtDecision: 'approved_2' }, makeResp(9));
  assert.equal(sApproved.courtStatus, 'approved_2');
  assert.equal(sApproved.effectiveCourts, 2);
  assert.equal(sApproved.confirmed.length, 9);
  assert.equal(sApproved.pending.length, 0);
});

test('computePollState tallies multi-venue votes and selects leader', () => {
  const poll = {
    locationMode: 'poll',
    locations: [
      { id: 'l1', name: 'Club North', courtCost: 400 },
      { id: 'l2', name: 'Club South', courtCost: 500 },
    ],
    selectedLocationId: null,
    courtDecision: 'auto',
  };
  const responses = [
    { voterToken: 'v1', name: 'A', status: 'in', venueVotes: ['l1', 'l2'] },
    { voterToken: 'v2', name: 'B', status: 'in', venueVotes: ['l2'] },
    { voterToken: 'v3', name: 'C', status: 'maybe', venueVotes: ['l1'] },
  ];
  const ps = computePollState(poll, responses);
  assert.equal(ps.leadingLocation.id, 'l2');
  assert.equal(ps.voteTallies[0].inVotes, 1);
  assert.equal(ps.voteTallies[0].maybeVotes, 1);
  assert.equal(ps.voteTallies[1].inVotes, 2);
});

test('computeBill handles pricing modes, shared/individual extras, rounding, dropouts, and multi-payer transfers', () => {
  const bill = {
    enabled: true,
    currency: 'R',
    pricingMode: 'customCourts',
    courtCost: 400,
    totalCost: 0,
    perCourtCosts: [400, 500],
    courtsOverride: null,
    rounding: 5,
    paymentNote: 'PayShap 082 000 0000',
    bookedBy: 'A',
    extras: [
      { id: 'e1', label: 'Balls', amount: 180, split: 'shared', players: [], paidBy: 'B' },
      { id: 'e2', label: 'Racket', amount: 60, split: 'individual', players: ['C'], paidBy: 'B' },
    ],
    chargedOverrides: { Dropout: true, E: false },
    payments: { A: 'paid', B: 'claimed' },
  };
  const summary = computeBill(bill, ['A', 'B', 'C', 'D', 'E'], 2);
  assert.equal(summary.courtTotal, 900);
  assert.equal(summary.sharedExtrasTotal, 180);
  assert.equal(summary.individualExtrasTotal, 60);
  assert.equal(summary.grandTotal, 1140);
  assert.equal(summary.billableCount, 5); // A, B, C, D, Dropout (E exempt)
  assert.equal(summary.exemptPlayers.length, 1);
  assert.equal(summary.exemptPlayers[0], 'E');

  const rowC = summary.playerRows.find(r => r.name === 'C');
  // Court 180 + shared 36 + racket 60 = 276 -> rounded up to 5 = 280
  assert.equal(rowC.rawOwed, 276);
  assert.equal(rowC.owed, 280);
  assert.equal(summary.paidCount, 1);
  assert.equal(summary.claimedCount, 1);

  // Verify transfer conservation: sum(paid) - sum(rawOwed) matches transfers
  const netFromTransfers = Object.create(null);
  for (const t of summary.transfers) {
    netFromTransfers[t.from] = (netFromTransfers[t.from] || 0) - t.amount;
    netFromTransfers[t.to] = (netFromTransfers[t.to] || 0) + t.amount;
  }
  const totalOut = summary.transfers.reduce((s, t) => s + t.amount, 0);
  assert.ok(totalOut > 0);
  for (const r of summary.playerRows) {
    const expectedNet = r.paidAmount - r.rawOwed;
    const actualNet = netFromTransfers[r.name] || 0;
    assert.ok(Math.abs(expectedNet - actualNet) < 0.05, `Mismatch for ${r.name}: ${expectedNet} vs ${actualNet}`);
  }

  const wa = formatWhatsAppBill({ title: 'Friday Padel', venue: 'Club A', bill, summary, shareUrl: 'https://x/p/123456' });
  assert.ok(wa.includes('Friday Padel'));
  assert.ok(wa.includes('PayShap 082 000 0000'));
  assert.ok(wa.includes('Settle up:'));

  const standingsText = formatWhatsAppStandings({
    formatName: 'Americano',
    venue: 'Club A',
    players: ['A', 'B'],
    standings: [{ name: 'A', points: 24, wins: 1, diff: 8, avg: 24 }],
    sortBy: 'points',
    shareUrl: 'https://x/123456',
  });
  assert.ok(standingsText.includes('🥇 A'));
});

// ============================================================
// 2. API INTEGRATION TESTS (spacefast/functions/api/*.js)
// ============================================================

test('POST /api/poll requires at least one location and sets fixed vs poll mode', async () => {
  const env = { DB: createMockDb() };

  // Missing locations -> 400
  const badRes = await pollRoute.POST(makeReq('https://test/api/poll', 'POST', { title: 'Test', locations: [] }), { env });
  assert.equal(badRes.status, 400);

  // Single location -> fixed mode & locked
  const fixedRes = await pollRoute.POST(makeReq('https://test/api/poll', 'POST', {
    title: 'Single Venue',
    locations: [{ id: 'l1', name: 'Padel Club', courtCost: 480 }],
    creatorName: 'Joash',
    creatorRsvp: true,
    creatorVoterToken: 'voter_creator_1',
  }), { env });
  assert.equal(fixedRes.status, 201);
  const fixedCreated = await fixedRes.json();

  const fixedGet = await pollRoute.GET(makeReq('https://test/api/poll?id=' + fixedCreated.id), { env });
  const fixedData = await fixedGet.json();
  assert.equal(fixedData.locationMode, 'fixed');
  assert.equal(fixedData.selectedLocationId, 'l1');
  assert.equal(fixedData.responses.length, 1);
  assert.equal(fixedData.editToken, undefined);
  assert.equal(fixedData.adminCode, undefined);

  // Multi location -> poll mode & unlocked
  const multiRes = await pollRoute.POST(makeReq('https://test/api/poll', 'POST', {
    title: 'Multi Venue',
    locations: [
      { id: 'l1', name: 'Club A', courtCost: 400 },
      { id: 'l2', name: 'Club B', courtCost: 500 },
    ],
  }), { env });
  assert.equal(multiRes.status, 201);
  const multiCreated = await multiRes.json();
  const multiGet = await pollIdRoute.GET(makeReq('https://test/api/poll/' + multiCreated.id), { params: { id: multiCreated.id }, env });
  const multiData = await multiGet.json();
  assert.equal(multiData.locationMode, 'poll');
  assert.equal(multiData.selectedLocationId, null);
});

test('POST /api/poll/:id handles concurrent RSVPs, in_at rules, duplicates, and claimPaid', async () => {
  const env = { DB: createMockDb() };
  const createRes = await pollRoute.POST(makeReq('https://test/api/poll', 'POST', {
    title: 'Busy Poll',
    locations: [
      { id: 'l1', name: 'North', courtCost: 400 },
      { id: 'l2', name: 'South', courtCost: 500 },
    ],
  }), { env });
  const { id, editToken, adminCode } = await createRes.json();

  // 8 concurrent RSVPs
  const results = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      pollIdRoute.POST(makeReq('https://test/api/poll/' + id, 'POST', {
        action: 'respond',
        voterToken: 'voter_tok_' + i,
        name: 'Player ' + (i + 1),
        status: 'in',
        venueVotes: ['l1'],
      }), { params: { id }, env })
    )
  );
  results.forEach(r => assert.equal(r.status, 200));

  const afterJoin = await (await pollIdRoute.GET(makeReq('https://test/api/poll/' + id), { params: { id }, env })).json();
  assert.equal(afterJoin.responses.length, 8);
  const p0InitialInAt = afterJoin.responses.find(r => r.voterToken === 'voter_tok_0').inAt;

  // Duplicate name from different token -> 409
  const dupRes = await pollIdRoute.POST(makeReq('https://test/api/poll/' + id, 'POST', {
    action: 'respond',
    voterToken: 'voter_tok_999',
    name: 'player 1',
    status: 'in',
    venueVotes: ['l1'],
  }), { params: { id }, env });
  assert.equal(dupRes.status, 409);

  // Updating venue votes keeps in_at unchanged
  await pollIdRoute.POST(makeReq('https://test/api/poll/' + id, 'POST', {
    action: 'respond',
    voterToken: 'voter_tok_0',
    name: 'Player 1',
    status: 'in',
    venueVotes: ['l1', 'l2'],
  }), { params: { id }, env });
  const afterVoteUpdate = await (await pollIdRoute.GET(makeReq('https://test/api/poll/' + id), { params: { id }, env })).json();
  assert.equal(afterVoteUpdate.responses.find(r => r.voterToken === 'voter_tok_0').inAt, p0InitialInAt);

  // Switching to out clears in_at
  await pollIdRoute.POST(makeReq('https://test/api/poll/' + id, 'POST', {
    action: 'respond',
    voterToken: 'voter_tok_0',
    name: 'Player 1',
    status: 'out',
    venueVotes: [],
  }), { params: { id }, env });
  const afterOut = await (await pollIdRoute.GET(makeReq('https://test/api/poll/' + id), { params: { id }, env })).json();
  assert.equal(afterOut.responses.find(r => r.voterToken === 'voter_tok_0').inAt, null);

  // Unauthorized PUT -> 403
  const unauth = await pollIdRoute.PUT(makeReq('https://test/api/poll/' + id, 'PUT', {
    editToken: 'wrong', courtDecision: 'approved_2',
  }), { params: { id }, env });
  assert.equal(unauth.status, 403);

  // Admin approves 2nd court, locks venue, adds manual player, marks Player 2 paid
  const adminPut = await pollIdRoute.PUT(makeReq('https://test/api/poll/' + id, 'PUT', {
    editToken: adminCode,
    courtDecision: 'approved_2',
    selectedLocationId: 'l2',
    addManualResponse: { name: 'WhatsApp Guest', status: 'in' },
    bill: {
      enabled: true, currency: 'R', pricingMode: 'perCourt', courtCost: 500, totalCost: 500,
      perCourtCosts: [], courtsOverride: null, rounding: 0, paymentNote: '', bookedBy: '',
      extras: [], chargedOverrides: {}, payments: { 'Player 2': 'paid' },
    },
  }), { params: { id }, env });
  assert.equal(adminPut.status, 200);
  const adminData = await adminPut.json();
  assert.equal(adminData.poll.courtDecision, 'approved_2');
  assert.equal(adminData.poll.selectedLocationId, 'l2');
  assert.equal(adminData.responses.length, 9);

  // claimPaid transitions unpaid -> claimed, but never downgrades paid -> claimed
  const claim1 = await (await pollIdRoute.POST(makeReq('https://test/api/poll/' + id, 'POST', {
    action: 'claimPaid', playerName: 'Player 3',
  }), { params: { id }, env })).json();
  assert.equal(claim1.payments['Player 3'], 'claimed');

  const claimPaid = await (await pollIdRoute.POST(makeReq('https://test/api/poll/' + id, 'POST', {
    action: 'claimPaid', playerName: 'Player 2',
  }), { params: { id }, env })).json();
  assert.equal(claimPaid.payments['Player 2'], 'paid');

  // Unknown player claimPaid -> 400
  const badPollClaim = await pollIdRoute.POST(makeReq('https://test/api/poll/' + id, 'POST', {
    action: 'claimPaid', playerName: 'Stranger',
  }), { params: { id }, env });
  assert.equal(badPollClaim.status, 400);

  // Co-admin cannot rotate code; creator can
  const badRotate = await pollIdRoute.PUT(makeReq('https://test/api/poll/' + id, 'PUT', {
    editToken: adminCode, rotateAdminCode: true,
  }), { params: { id }, env });
  assert.equal(badRotate.status, 403);
  const goodRotate = await pollIdRoute.PUT(makeReq('https://test/api/poll/' + id, 'PUT', {
    editToken, rotateAdminCode: true,
  }), { params: { id }, env });
  assert.equal(goodRotate.status, 200);
  assert.notEqual((await goodRotate.json()).adminCode, adminCode);
});

test('Tournament supports bill, pollId, concurrent scorePatch, playerRename, and claimPaid', async () => {
  const env = { DB: createMockDb() };
  const players = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const rounds = generateRounds(players, 2, { shuffle: false });
  const scores = rounds.map(r => r.matches.map(() => ({ team1: '', team2: '' })));

  const createRes = await tournamentRoute.POST(makeReq('https://test/api/tournament', 'POST', {
    players,
    courts: 2,
    pointsPerMatch: 24,
    rounds,
    scores,
    format: 'americano',
    pollId: 'abc123',
    venue: 'Sandton Padel',
    bill: {
      enabled: true, currency: 'R', pricingMode: 'perCourt', courtCost: 480, totalCost: 480,
      perCourtCosts: [], courtsOverride: null, rounding: 0, paymentNote: 'EFT', bookedBy: 'A',
      extras: [{ id: 'e1', label: 'Balls', amount: 160, split: 'individual', players: ['A'], paidBy: 'A' }],
      chargedOverrides: {}, payments: {},
    },
  }), { env });
  assert.equal(createRes.status, 201);
  const { id, editToken, adminCode } = await createRes.json();

  // Concurrent scorePatch from two different admins (Court 1 & Court 2)
  await tournamentIdRoute.PUT(makeReq('https://test/api/tournament/' + id, 'PUT', {
    editToken,
    scorePatch: { roundIdx: 0, matchIdx: 0, team1: 15, team2: 9 },
  }), { params: { id }, env });
  await tournamentIdRoute.PUT(makeReq('https://test/api/tournament/' + id, 'PUT', {
    editToken: adminCode,
    scorePatch: { roundIdx: 0, matchIdx: 1, team1: 12, team2: 12 },
  }), { params: { id }, env });

  const afterPatch = await (await tournamentRoute.GET(makeReq('https://test/api/tournament?id=' + id), { env })).json();
  assert.deepEqual(afterPatch.scores[0][0], { team1: 15, team2: 9 });
  assert.deepEqual(afterPatch.scores[0][1], { team1: 12, team2: 12 });
  assert.equal(afterPatch.pollId, 'abc123');
  assert.equal(afterPatch.venue, 'Sandton Padel');

  // Rename player A -> Alice updates players, rounds, and bill
  const renameRes = await tournamentIdRoute.PUT(makeReq('https://test/api/tournament/' + id, 'PUT', {
    editToken,
    playerRename: { oldName: 'A', newName: 'Alice' },
  }), { params: { id }, env });
  assert.equal(renameRes.status, 200);
  const renamed = await renameRes.json();
  assert.ok(renamed.players.includes('Alice') && !renamed.players.includes('A'));
  assert.equal(renamed.bill.bookedBy, 'Alice');
  assert.equal(renamed.bill.extras[0].paidBy, 'Alice');
  assert.deepEqual(renamed.bill.extras[0].players, ['Alice']);

  // Case-insensitive duplicate rename -> 409
  const dupRename = await tournamentIdRoute.PUT(makeReq('https://test/api/tournament/' + id, 'PUT', {
    editToken,
    playerRename: { oldName: 'B', newName: 'alice' },
  }), { params: { id }, env });
  assert.equal(dupRename.status, 409);

  // Public viewer claimPaid
  const claimRes = await tournamentIdRoute.POST(makeReq('https://test/api/tournament/' + id, 'POST', {
    action: 'claimPaid', playerName: 'B',
  }), { params: { id }, env });
  assert.equal(claimRes.status, 200);
  assert.equal((await claimRes.json()).payments.B, 'claimed');

  // Unknown player claimPaid -> 400
  const badTourneyClaim = await tournamentIdRoute.POST(makeReq('https://test/api/tournament/' + id, 'POST', {
    action: 'claimPaid', playerName: 'Stranger',
  }), { params: { id }, env });
  assert.equal(badTourneyClaim.status, 400);
});

test('GET /api/cleanup removes expired tournaments, expired polls, and orphaned poll_responses', async () => {
  const db = createMockDb();
  const env = { DB: db };
  const past = Date.now() - 1000;
  const future = Date.now() + 100000;

  db._tables.tournaments.set('old1', { id: 'old1', payload: '{}', expires_at: past });
  db._tables.tournaments.set('new1', { id: 'new1', payload: '{}', expires_at: future });
  db._tables.polls.set('pold', { id: 'pold', payload: '{}', expires_at: past });
  db._tables.polls.set('pnew', { id: 'pnew', payload: '{}', expires_at: future });
  db._tables.pollResponses.set('pold\0v1', { poll_id: 'pold', voter_token: 'v1' });
  db._tables.pollResponses.set('pnew\0v2', { poll_id: 'pnew', voter_token: 'v2' });

  const res = await cleanupRoute.GET(makeReq('https://test/api/cleanup'), { env });
  assert.equal(res.status, 200);
  assert.equal(db._tables.tournaments.has('old1'), false);
  assert.equal(db._tables.tournaments.has('new1'), true);
  assert.equal(db._tables.polls.has('pold'), false);
  assert.equal(db._tables.polls.has('pnew'), true);
  assert.equal(db._tables.pollResponses.has('pold\0v1'), false);
  assert.equal(db._tables.pollResponses.has('pnew\0v2'), true);
});
