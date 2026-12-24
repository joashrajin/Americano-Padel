// POST /api/poll — create a new session poll
// GET /api/poll?id=abc123 — load a poll and its responses

import {
  generateId,
  generateToken,
  json,
  jsonError,
  readJsonBody,
  isValidPlayerName,
  isValidOptionalText,
  isValidVoterToken,
  validatePointsPerMatch,
  validateLocations,
  normalizeLocations,
  validateBill,
  normalizeBill,
  createDefaultBill,
  loadPoll,
  loadPollResponses,
  pollIdInUse,
  insertPoll,
  upsertPollResponse,
} from '../_shared.js';

export async function GET(request, { env }) {
  const url = new URL(request.url);
  const id = url.searchParams.get('id');
  if (!id || !/^[a-z0-9]{4,10}$/.test(id)) {
    return jsonError('Invalid id', 400);
  }

  const data = await loadPoll(env.DB, id);
  if (!data) {
    return jsonError('Poll not found or expired', 404);
  }

  const responses = await loadPollResponses(env.DB, id);
  const { editToken, adminCode, ...publicData } = data;
  return json({ ...publicData, id, responses });
}

export async function POST(request, { env }) {
  const { body, error } = await readJsonBody(request);
  if (error) return error;

  const {
    title,
    dateTime,
    durationMins,
    format,
    pointsPerMatch,
    notes,
    locations,
    bill,
    currency,
    creatorName,
    creatorRsvp,
    creatorVoterToken,
  } = body;

  // Title (optional, defaults to Padel Session)
  if (!isValidOptionalText(title, 80)) {
    return jsonError('Invalid title', 400);
  }
  const cleanTitle = (typeof title === 'string' && title.trim()) ? title.trim() : 'Padel Session';

  // Date/time (optional freeform ISO/datetime-local string)
  if (dateTime !== undefined && dateTime !== null && dateTime !== '') {
    if (typeof dateTime !== 'string' || dateTime.length > 40 || /[<>"'\x00-\x1f]/.test(dateTime)) {
      return jsonError('Invalid date/time', 400);
    }
  }
  const cleanDateTime = (typeof dateTime === 'string') ? dateTime.trim() : '';

  // Duration (optional, 30-360 mins, default 90)
  let cleanDuration = 90;
  if (durationMins !== undefined && durationMins !== null) {
    if (!Number.isInteger(durationMins) || durationMins < 30 || durationMins > 360) {
      return jsonError('Duration must be 30-360 minutes', 400);
    }
    cleanDuration = durationMins;
  }

  // Format (default americano)
  let fmt = 'americano';
  if (format !== undefined) {
    if (format !== 'americano' && format !== 'mexicano') {
      return jsonError('Invalid format', 400);
    }
    fmt = format;
  }

  // Points per match (default 24)
  let pts = 24;
  if (pointsPerMatch !== undefined && pointsPerMatch !== null) {
    if (!validatePointsPerMatch(pointsPerMatch)) {
      return jsonError('Points per match must be 8-64', 400);
    }
    pts = pointsPerMatch;
  }

  // Notes (optional)
  if (!isValidOptionalText(notes, 300)) {
    return jsonError('Invalid notes', 400);
  }
  const cleanNotes = (typeof notes === 'string') ? notes.trim() : '';

  // Locations are REQUIRED (1..8)
  if (!Array.isArray(locations) || locations.length === 0) {
    return jsonError('At least one location is required', 400);
  }
  if (!validateLocations(locations)) {
    return jsonError('Invalid locations', 400);
  }
  const cleanLocations = normalizeLocations(locations);

  // Bill (optional; default initialized from first location's court cost)
  let cleanBill;
  if (bill !== undefined) {
    if (!validateBill(bill)) {
      return jsonError('Invalid bill data', 400);
    }
    cleanBill = normalizeBill(bill);
  } else {
    const initialCost = cleanLocations[0].courtCost != null ? cleanLocations[0].courtCost : 0;
    cleanBill = createDefaultBill({
      currency: currency || 'R',
      courtCost: initialCost,
      bookedBy: (typeof creatorName === 'string' && creatorName.trim()) ? creatorName.trim() : '',
    });
  }

  // Optional creator RSVP validation
  let voterToken = null;
  let cleanCreatorName = '';
  if (creatorRsvp) {
    if (typeof creatorName !== 'string' || !isValidPlayerName(creatorName.trim())) {
      return jsonError('Invalid creator name', 400);
    }
    cleanCreatorName = creatorName.trim();
    if (creatorVoterToken !== undefined && creatorVoterToken !== null && creatorVoterToken !== '') {
      if (!isValidVoterToken(creatorVoterToken)) {
        return jsonError('Invalid voter token', 400);
      }
      voterToken = creatorVoterToken;
    } else {
      voterToken = 'v_' + generateToken();
    }
  }

  let id;
  for (let attempt = 0; attempt < 5; attempt++) {
    id = generateId(6);
    if (!(await pollIdInUse(env.DB, id))) break;
    if (attempt === 4) return jsonError('Could not generate unique ID, please retry', 500);
  }

  const editToken = generateToken();
  const adminCode = generateId(8);
  const createdAt = new Date().toISOString();
  const locationMode = cleanLocations.length === 1 ? 'fixed' : 'poll';
  const selectedLocationId = cleanLocations.length === 1 ? cleanLocations[0].id : null;

  const data = {
    editToken,
    adminCode,
    title: cleanTitle,
    dateTime: cleanDateTime,
    durationMins: cleanDuration,
    format: fmt,
    pointsPerMatch: pts,
    notes: cleanNotes,
    locations: cleanLocations,
    locationMode,
    selectedLocationId,
    courtDecision: 'auto',
    tournamentId: null,
    bill: cleanBill,
    createdAt,
  };

  await insertPoll(env.DB, id, data);

  if (creatorRsvp && voterToken && cleanCreatorName) {
    const venueVotes = locationMode === 'fixed'
      ? [cleanLocations[0].id]
      : cleanLocations.map(l => l.id);
    await upsertPollResponse(env.DB, id, {
      voterToken,
      name: cleanCreatorName,
      status: 'in',
      venueVotes,
      now: Date.now(),
    });
  }

  return json({ id, editToken, adminCode, voterToken }, 201);
}
