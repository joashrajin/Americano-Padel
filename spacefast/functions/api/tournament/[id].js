// POST /api/tournament/:id — public viewer actions (claimPaid)
// PUT /api/tournament/:id — update tournament scores, rounds, bill, or rename player

import {
  generateId,
  json,
  jsonError,
  readJsonBody,
  timingSafeEqual,
  isValidPlayerName,
  isValidScoreValue,
  validateRounds,
  validateScores,
  validateBill,
  normalizeBill,
  scoresMatchRounds,
  renamePlayerInBill,
  addNewRounds,
  changeTournament,
} from '../../_shared.js';

export async function POST(request, { params, env }) {
  const id = params.id;
  if (!id || !/^[a-z0-9]{4,10}$/.test(id)) {
    return jsonError('Invalid tournament ID', 400);
  }

  const { body, error } = await readJsonBody(request);
  if (error) return error;

  if (body.action !== 'claimPaid') {
    return jsonError('Unknown action', 400);
  }

  const playerName = typeof body.playerName === 'string' ? body.playerName.trim() : '';
  if (!isValidPlayerName(playerName)) {
    return jsonError('Invalid player name', 400);
  }

  const { data, response } = await changeTournament(env.DB, id, data => {
    if (!data.bill || !data.bill.enabled) {
      return jsonError('Bill splitting is not enabled', 400);
    }

    const knownOnBill =
      data.players.includes(playerName) ||
      data.bill.chargedOverrides?.[playerName] === true ||
      (Array.isArray(data.bill.extras) && data.bill.extras.some(ex => Array.isArray(ex.players) && ex.players.includes(playerName)));
    if (!knownOnBill) {
      return jsonError('Player not in tournament', 400);
    }

    if (data.bill.payments[playerName] === 'paid') {
      return json({ ok: true, payments: data.bill.payments });
    }
    data.bill.payments[playerName] = 'claimed';
  });
  return response || json({ ok: true, payments: data.bill.payments });
}

export async function PUT(request, { params, env }) {
  const id = params.id;

  // Validate tournament ID format
  if (!id || !/^[a-z0-9]{4,10}$/.test(id)) {
    return jsonError('Invalid tournament ID', 400);
  }

  const { body, error } = await readJsonBody(request);
  if (error) return error;

  const {
    editToken,
    scores,
    rounds,
    merge,
    scorePatch,
    clearRoundIdx,
    bill,
    playerRename,
    rotateAdminCode,
    verifyOnly,
  } = body;
  if (!editToken || typeof editToken !== 'string') {
    return jsonError('Missing credential', 403);
  }

  const newAdminCode = generateId(8);
  const { data, response } = await changeTournament(env.DB, id, data => {
    // Authorize: the credential must match the creator's editToken or the shared admin code
    const isCreator = !!(data.editToken && timingSafeEqual(data.editToken, editToken));
    const isAdmin = isCreator || !!(data.adminCode && timingSafeEqual(data.adminCode, editToken));
    if (!isAdmin) {
      return jsonError('Unauthorized', 403);
    }

    // verifyOnly: validate a credential without modifying data.
    if (verifyOnly) {
      return json({
        ok: true,
        isCreator,
        adminCode: isCreator ? (data.adminCode || null) : undefined,
      });
    }

    // Rotate the shared admin code (creator only) — revokes anyone using the old code
    if (rotateAdminCode) {
      if (!isCreator) {
        return jsonError('Only the tournament creator can reset the admin code', 403);
      }
      data.adminCode = newAdminCode;
    }

    // A new round. The page sends all it has, but only the rounds that are missing here are added,
    // so that scores other people have saved in the meantime stay.
    if (merge) {
      if (!validateScores(scores)) {
        return jsonError('Invalid scores structure', 400);
      }
      if (!validateRounds(rounds, data.players)) {
        return jsonError('Someone else has changed the players — reload the page', 409);
      }
      if (!scoresMatchRounds(scores, rounds)) {
        return jsonError("Scores don't match rounds", 400);
      }
      addNewRounds(data, rounds, scores);
    }

    // Pages that were opened before "merge" existed replace all scores and rounds
    if (!merge && scores !== undefined) {
      if (!validateScores(scores)) {
        return jsonError('Invalid scores structure', 400);
      }
      data.scores = scores;
    }

    if (!merge && rounds !== undefined) {
      if (!validateRounds(rounds, data.players)) {
        return jsonError('Invalid rounds structure', 400);
      }
      data.rounds = rounds;
    }

    if (!merge && (scores !== undefined || rounds !== undefined) && !scoresMatchRounds(data.scores, data.rounds)) {
      return jsonError("Scores don't match rounds", 400);
    }

    // Safe single-match score patch (prevents concurrent multi-court admins from overwriting each other)
    if (scorePatch !== undefined) {
      if (!scorePatch || typeof scorePatch !== 'object' || Array.isArray(scorePatch)) {
        return jsonError('Invalid score patch', 400);
      }
      const { roundIdx, matchIdx, team1, team2 } = scorePatch;
      if (!Number.isInteger(roundIdx) || roundIdx < 0 || roundIdx >= data.rounds.length) {
        return jsonError('Invalid round index', 400);
      }
      if (!Number.isInteger(matchIdx) || matchIdx < 0 || matchIdx >= data.rounds[roundIdx].matches.length) {
        return jsonError('Invalid match index', 400);
      }
      if (!isValidScoreValue(team1) || !isValidScoreValue(team2)) {
        return jsonError('Invalid score value', 400);
      }
      data.scores[roundIdx][matchIdx] = { team1, team2 };
    }

    // Safe single-round clear
    if (clearRoundIdx !== undefined) {
      if (!Number.isInteger(clearRoundIdx) || clearRoundIdx < 0 || clearRoundIdx >= data.rounds.length) {
        return jsonError('Invalid round index', 400);
      }
      data.scores[clearRoundIdx] = data.rounds[clearRoundIdx].matches.map(() => ({ team1: '', team2: '' }));
    }

    // Bill update
    if (bill !== undefined) {
      if (!validateBill(bill)) {
        return jsonError('Invalid bill data', 400);
      }
      data.bill = normalizeBill(bill);
    }

    // Mid-tournament player rename / substitute
    if (playerRename !== undefined) {
      if (!playerRename || typeof playerRename !== 'object' || Array.isArray(playerRename)) {
        return jsonError('Invalid player rename', 400);
      }
      const oldName = typeof playerRename.oldName === 'string' ? playerRename.oldName : '';
      const newName = typeof playerRename.newName === 'string' ? playerRename.newName.trim() : '';
      const idx = data.players.indexOf(oldName);
      if (idx < 0) {
        return jsonError('Player not found', 404);
      }
      if (!isValidPlayerName(newName)) {
        return jsonError('Invalid player name', 400);
      }
      if (data.players.some((p, i) => i !== idx && p.toLowerCase() === newName.toLowerCase())) {
        return jsonError('Player name already exists', 409);
      }
      if (newName !== oldName) {
        data.players[idx] = newName;
        data.rounds = data.rounds.map(r => ({
          matches: r.matches.map(m => ({
            team1: m.team1.map(p => p === oldName ? newName : p),
            team2: m.team2.map(p => p === oldName ? newName : p),
          })),
          rest: r.rest.map(p => p === oldName ? newName : p),
        }));
        if (data.bill) {
          data.bill = renamePlayerInBill(data.bill, oldName, newName);
        }
      }
    }
  });
  if (response) return response;

  const out = {
    ok: true,
    scores: data.scores,
    rounds: data.rounds,
    players: data.players,
    bill: data.bill || null,
  };
  if (rotateAdminCode) out.adminCode = newAdminCode;
  return json(out);
}
