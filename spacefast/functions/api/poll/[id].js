// GET /api/poll/:id — load a poll and its responses
// POST /api/poll/:id — public player actions (respond, claimPaid)
// PUT /api/poll/:id — admin actions (decisions, locking venue, bill, roster, admin code)

import {
  generateId,
  json,
  jsonError,
  readJsonBody,
  timingSafeEqual,
  isValidPlayerName,
  isValidOptionalText,
  isValidVoterToken,
  validatePointsPerMatch,
  validateLocations,
  normalizeLocations,
  validateBill,
  normalizeBill,
  loadPoll,
  savePoll,
  touchPollExpiry,
  loadPollResponses,
  upsertPollResponse,
  deletePollResponse,
} from '../../_shared.js';

const VALID_ID = /^[a-z0-9]{4,10}$/;
const VALID_STATUS = ['in', 'maybe', 'out'];
const VALID_COURT_DECISIONS = ['auto', 'approved_2', 'capped_1', 'approved_3', 'approved_4'];

function stripSecrets(poll, id) {
  const { editToken, adminCode, ...publicPoll } = poll;
  return { ...publicPoll, id };
}

export async function GET(request, { params, env }) {
  const id = params.id;
  if (!id || !VALID_ID.test(id)) {
    return jsonError('Invalid poll ID', 400);
  }
  const data = await loadPoll(env.DB, id);
  if (!data) {
    return jsonError('Poll not found or expired', 404);
  }
  const responses = await loadPollResponses(env.DB, id);
  return json({ ...stripSecrets(data, id), responses });
}

export async function POST(request, { params, env }) {
  const id = params.id;
  if (!id || !VALID_ID.test(id)) {
    return jsonError('Invalid poll ID', 400);
  }
  const { body, error } = await readJsonBody(request);
  if (error) return error;

  const data = await loadPoll(env.DB, id);
  if (!data) {
    return jsonError('Poll not found or expired', 404);
  }

  const action = body.action || 'respond';

  if (action === 'claimPaid') {
    const rawName = typeof body.playerName === 'string' ? body.playerName.trim() : '';
    if (!isValidPlayerName(rawName)) {
      return jsonError('Invalid player name', 400);
    }
    if (!data.bill || !data.bill.enabled) {
      return jsonError('Bill splitting is not enabled', 400);
    }
    const responses = await loadPollResponses(env.DB, id);
    const knownOnBill =
      responses.some(r => r.name === rawName) ||
      data.bill.chargedOverrides?.[rawName] === true ||
      (Array.isArray(data.bill.extras) && data.bill.extras.some(ex => Array.isArray(ex.players) && ex.players.includes(rawName)));
    if (!knownOnBill) {
      return jsonError('Player not in poll', 400);
    }
    const current = data.bill.payments[rawName];
    if (current === 'paid') {
      return json({ ok: true, payments: data.bill.payments });
    }
    data.bill.payments[rawName] = 'claimed';
    await savePoll(env.DB, id, data);
    return json({ ok: true, payments: data.bill.payments });
  }

  if (action === 'respond') {
    const { voterToken, status, venueVotes } = body;
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!isValidVoterToken(voterToken)) {
      return jsonError('Invalid voter token', 400);
    }
    if (!isValidPlayerName(name)) {
      return jsonError('Invalid player name', 400);
    }
    if (!VALID_STATUS.includes(status)) {
      return jsonError('Invalid RSVP status', 400);
    }

    const validLocIds = new Set(data.locations.map(l => l.id));
    let cleanVotes;
    if (data.locations.length === 1) {
      cleanVotes = [data.locations[0].id];
    } else if (Array.isArray(venueVotes)) {
      cleanVotes = Array.from(new Set(venueVotes.filter(v => typeof v === 'string' && validLocIds.has(v))));
    } else {
      cleanVotes = [];
    }

    const existing = await loadPollResponses(env.DB, id);
    const nameLower = name.toLowerCase();
    const conflict = existing.find(r => r.voterToken !== voterToken && r.name.toLowerCase() === nameLower);
    if (conflict) {
      return jsonError('That name is already on the list. Try adding a last initial.', 409);
    }

    await upsertPollResponse(env.DB, id, {
      voterToken,
      name,
      status,
      venueVotes: cleanVotes,
      now: Date.now(),
    });
    await touchPollExpiry(env.DB, id);

    const responses = await loadPollResponses(env.DB, id);
    return json({ ok: true, responses });
  }

  return jsonError('Unknown action', 400);
}

export async function PUT(request, { params, env }) {
  const id = params.id;
  if (!id || !VALID_ID.test(id)) {
    return jsonError('Invalid poll ID', 400);
  }
  const { body, error } = await readJsonBody(request);
  if (error) return error;

  const { editToken, verifyOnly, rotateAdminCode } = body;
  if (!editToken || typeof editToken !== 'string') {
    return jsonError('Missing credential', 403);
  }

  const data = await loadPoll(env.DB, id);
  if (!data) {
    return jsonError('Poll not found or expired', 404);
  }

  const isCreator = !!(data.editToken && timingSafeEqual(data.editToken, editToken));
  const isAdmin = isCreator || !!(data.adminCode && timingSafeEqual(data.adminCode, editToken));
  if (!isAdmin) {
    return jsonError('Unauthorized', 403);
  }

  if (verifyOnly) {
    return json({
      ok: true,
      isCreator,
      adminCode: isCreator ? (data.adminCode || null) : undefined,
    });
  }

  let newAdminCode;
  if (rotateAdminCode) {
    if (!isCreator) {
      return jsonError('Only the poll creator can reset the admin code', 403);
    }
    data.adminCode = generateId(8);
    newAdminCode = data.adminCode;
  }

  if (body.title !== undefined) {
    if (!isValidOptionalText(body.title, 80)) return jsonError('Invalid title', 400);
    data.title = body.title.trim() || 'Padel Session';
  }
  if (body.dateTime !== undefined) {
    if (body.dateTime !== '' && body.dateTime !== null) {
      if (typeof body.dateTime !== 'string' || body.dateTime.length > 40 || /[<>"'\x00-\x1f]/.test(body.dateTime)) {
        return jsonError('Invalid date/time', 400);
      }
    }
    data.dateTime = (typeof body.dateTime === 'string') ? body.dateTime.trim() : '';
  }
  if (body.durationMins !== undefined) {
    if (!Number.isInteger(body.durationMins) || body.durationMins < 30 || body.durationMins > 360) {
      return jsonError('Duration must be 30-360 minutes', 400);
    }
    data.durationMins = body.durationMins;
  }
  if (body.format !== undefined) {
    if (body.format !== 'americano' && body.format !== 'mexicano') {
      return jsonError('Invalid format', 400);
    }
    data.format = body.format;
  }
  if (body.pointsPerMatch !== undefined) {
    if (!validatePointsPerMatch(body.pointsPerMatch)) {
      return jsonError('Points per match must be 8-64', 400);
    }
    data.pointsPerMatch = body.pointsPerMatch;
  }
  if (body.notes !== undefined) {
    if (!isValidOptionalText(body.notes, 300)) return jsonError('Invalid notes', 400);
    data.notes = (typeof body.notes === 'string') ? body.notes.trim() : '';
  }
  if (body.locations !== undefined) {
    if (!Array.isArray(body.locations) || body.locations.length === 0) {
      return jsonError('At least one location is required', 400);
    }
    if (!validateLocations(body.locations)) {
      return jsonError('Invalid locations', 400);
    }
    data.locations = normalizeLocations(body.locations);
    data.locationMode = data.locations.length === 1 ? 'fixed' : 'poll';
    if (data.locationMode === 'fixed') {
      data.selectedLocationId = data.locations[0].id;
    } else if (data.selectedLocationId && !data.locations.some(l => l.id === data.selectedLocationId)) {
      data.selectedLocationId = null;
    }
  }
  if (body.selectedLocationId !== undefined) {
    if (body.selectedLocationId === null || body.selectedLocationId === '') {
      data.selectedLocationId = data.locations.length === 1 ? data.locations[0].id : null;
    } else if (typeof body.selectedLocationId === 'string' &&
      data.locations.some(l => l.id === body.selectedLocationId)) {
      data.selectedLocationId = body.selectedLocationId;
    } else {
      return jsonError('Invalid selected location', 400);
    }
  }
  if (body.courtDecision !== undefined) {
    if (!VALID_COURT_DECISIONS.includes(body.courtDecision)) {
      return jsonError('Invalid court decision', 400);
    }
    data.courtDecision = body.courtDecision;
  }
  if (body.tournamentId !== undefined) {
    if (body.tournamentId === null || body.tournamentId === '') {
      data.tournamentId = null;
    } else if (typeof body.tournamentId === 'string' && VALID_ID.test(body.tournamentId)) {
      data.tournamentId = body.tournamentId;
    } else {
      return jsonError('Invalid tournament ID', 400);
    }
  }
  if (body.bill !== undefined) {
    if (!validateBill(body.bill)) {
      return jsonError('Invalid bill data', 400);
    }
    data.bill = normalizeBill(body.bill);
  }

  // Optional admin roster helpers
  if (body.addManualResponse !== undefined) {
    const mr = body.addManualResponse;
    const name = mr && typeof mr.name === 'string' ? mr.name.trim() : '';
    const status = mr && VALID_STATUS.includes(mr.status) ? mr.status : 'in';
    if (!isValidPlayerName(name)) {
      return jsonError('Invalid player name', 400);
    }
    const existing = await loadPollResponses(env.DB, id);
    if (existing.some(r => r.name.toLowerCase() === name.toLowerCase())) {
      return jsonError('That name is already on the list', 409);
    }
    const validLocIds = new Set(data.locations.map(l => l.id));
    const votes = Array.isArray(mr.venueVotes)
      ? Array.from(new Set(mr.venueVotes.filter(v => typeof v === 'string' && validLocIds.has(v))))
      : (data.locations.length === 1 ? [data.locations[0].id] : []);
    await upsertPollResponse(env.DB, id, {
      voterToken: 'manual_' + generateId(8),
      name,
      status,
      venueVotes: votes,
      now: Date.now(),
    });
  }

  if (body.updateVoter !== undefined) {
    const uv = body.updateVoter;
    if (!uv || !isValidVoterToken(uv.voterToken) || !VALID_STATUS.includes(uv.status)) {
      return jsonError('Invalid voter update', 400);
    }
    const existing = await loadPollResponses(env.DB, id);
    const target = existing.find(r => r.voterToken === uv.voterToken);
    if (!target) {
      return jsonError('Response not found', 404);
    }
    const newName = (typeof uv.name === 'string' && uv.name.trim()) ? uv.name.trim() : target.name;
    if (!isValidPlayerName(newName)) {
      return jsonError('Invalid player name', 400);
    }
    if (existing.some(r => r.voterToken !== target.voterToken && r.name.toLowerCase() === newName.toLowerCase())) {
      return jsonError('That name is already on the list', 409);
    }
    await upsertPollResponse(env.DB, id, {
      voterToken: target.voterToken,
      name: newName,
      status: uv.status,
      venueVotes: target.venueVotes,
      now: Date.now(),
    });
  }

  if (body.removeVoterToken !== undefined) {
    if (!isValidVoterToken(body.removeVoterToken)) {
      return jsonError('Invalid voter token', 400);
    }
    await deletePollResponse(env.DB, id, body.removeVoterToken);
  }

  await savePoll(env.DB, id, data);
  const responses = await loadPollResponses(env.DB, id);
  const out = { ok: true, poll: stripSecrets(data, id), responses };
  if (newAdminCode) out.adminCode = newAdminCode;
  return json(out);
}
