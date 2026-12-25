// Shared by the tournament and poll API routes. The leading underscore keeps the
// Spacefast file router from exposing this module as a route.

export const TTL_MS = 7 * 24 * 60 * 60 * 1000; // tournaments expire 7 days after their last write
export const POLL_TTL_MS = 30 * 24 * 60 * 60 * 1000; // polls expire 30 days after their last write
export const MAX_PAYLOAD = 102400; // ~100KB

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // no ambiguous chars

export function generateId(length) {
  const arr = new Uint8Array(length);
  crypto.getRandomValues(arr);
  return Array.from(arr, b => ALPHABET[b % ALPHABET.length]).join('');
}

export function generateToken() {
  const arr = new Uint8Array(16);
  crypto.getRandomValues(arr);
  return Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
}

export function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const bufA = enc.encode(a.padEnd(64));
  const bufB = enc.encode(b.padEnd(64));
  let result = 0;
  for (let i = 0; i < bufA.length; i++) {
    result |= bufA[i] ^ bufB[i];
  }
  return a.length === b.length && result === 0;
}

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function jsonError(msg, status) {
  return json({ error: msg }, status);
}

// Reads a JSON object body, refusing anything over MAX_PAYLOAD bytes before it
// is parsed. Content-Length is checked first, and the stream is capped as well
// in case the header is missing or wrong. Returns { body } or { error }.
export async function readJsonBody(request) {
  if (Number(request.headers.get('content-length')) > MAX_PAYLOAD) {
    return { error: jsonError('Payload too large', 413) };
  }
  const chunks = [];
  let size = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_PAYLOAD) {
        await reader.cancel();
        return { error: jsonError('Payload too large', 413) };
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let body;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return { error: jsonError('Invalid JSON', 400) };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: jsonError('Invalid JSON', 400) };
  }
  return { body };
}

// Player names are used as keys in per-player tallies, so prototype names such
// as __proto__ or constructor are refused along with markup characters.
// public/js/logic.js applies the same rule before a tournament or poll is created.
export function isValidPlayerName(p) {
  return typeof p === 'string' && p.length > 0 && p.length <= 30 &&
    !/[<>"'`\x00-\x1f]/.test(p) &&
    !Object.prototype.hasOwnProperty.call(Object.prototype, p);
}

export function isValidText(str, maxLen) {
  if (typeof str !== 'string') return false;
  const trimmed = str.trim();
  return trimmed.length >= 1 && trimmed.length <= maxLen &&
    !/[<>]/.test(str) &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(str);
}

export function isValidOptionalText(str, maxLen) {
  if (str === '' || str === undefined || str === null) return true;
  return typeof str === 'string' && str.length <= maxLen &&
    !/[<>]/.test(str) &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(str);
}

export function isValidVoterToken(t) {
  return typeof t === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(t);
}

export function isValidScoreValue(v) {
  return v === '' || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100);
}

export function isFiniteAmount(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1000000;
}

export function validateCourts(courts) {
  return Number.isInteger(courts) && courts >= 1 && courts <= 4;
}

export function validatePointsPerMatch(pts) {
  return Number.isInteger(pts) && pts >= 8 && pts <= 64;
}

export function validateLocations(locations) {
  if (!Array.isArray(locations) || locations.length < 1 || locations.length > 8) return false;
  const seen = new Set();
  for (const loc of locations) {
    if (!loc || typeof loc !== 'object' || Array.isArray(loc)) return false;
    if (typeof loc.id !== 'string' || !/^[a-zA-Z0-9_-]{1,24}$/.test(loc.id)) return false;
    if (seen.has(loc.id)) return false;
    seen.add(loc.id);
    if (!isValidText(loc.name, 80)) return false;
    if (loc.courtCost !== null && loc.courtCost !== undefined && !isFiniteAmount(loc.courtCost)) {
      return false;
    }
  }
  return true;
}

export function normalizeLocations(locations) {
  return locations.map(loc => ({
    id: loc.id,
    name: loc.name.trim(),
    courtCost: (loc.courtCost === null || loc.courtCost === undefined) ? null : Number(loc.courtCost),
  }));
}

export function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function validateBill(bill) {
  if (bill === null) return true;
  if (!isPlainObject(bill)) return false;
  if (typeof bill.enabled !== 'boolean') return false;
  if (typeof bill.currency !== 'string' || bill.currency.length < 1 || bill.currency.length > 5 ||
      /[<>"'\x00-\x1f]/.test(bill.currency)) return false;
  if (!['perCourt', 'total', 'customCourts'].includes(bill.pricingMode)) return false;
  if (!isFiniteAmount(bill.courtCost)) return false;
  if (!isFiniteAmount(bill.totalCost)) return false;
  if (!Array.isArray(bill.perCourtCosts) || bill.perCourtCosts.length > 4 ||
      !bill.perCourtCosts.every(isFiniteAmount)) return false;
  if (bill.courtsOverride !== null && bill.courtsOverride !== undefined &&
      !validateCourts(bill.courtsOverride)) return false;
  if (![0, 1, 5, 10].includes(bill.rounding)) return false;
  if (!isValidOptionalText(bill.paymentNote, 200)) return false;
  if (bill.bookedBy !== '' && bill.bookedBy !== undefined && bill.bookedBy !== null &&
      !isValidPlayerName(bill.bookedBy)) return false;
  if (!Array.isArray(bill.extras) || bill.extras.length > 25) return false;
  for (const ex of bill.extras) {
    if (!isPlainObject(ex)) return false;
    if (typeof ex.id !== 'string' || !/^[a-zA-Z0-9_-]{1,32}$/.test(ex.id)) return false;
    if (!isValidText(ex.label, 60)) return false;
    if (!isFiniteAmount(ex.amount)) return false;
    if (ex.split !== 'shared' && ex.split !== 'individual') return false;
    if (!Array.isArray(ex.players) || ex.players.length > 40 ||
        !ex.players.every(isValidPlayerName)) return false;
    if (ex.paidBy !== '' && ex.paidBy !== undefined && ex.paidBy !== null &&
        !isValidPlayerName(ex.paidBy)) return false;
  }
  if (!isPlainObject(bill.chargedOverrides)) return false;
  const overrideEntries = Object.entries(bill.chargedOverrides);
  if (overrideEntries.length > 40) return false;
  for (const [k, v] of overrideEntries) {
    if (!isValidPlayerName(k) || typeof v !== 'boolean') return false;
  }
  if (!isPlainObject(bill.payments)) return false;
  const payEntries = Object.entries(bill.payments);
  if (payEntries.length > 40) return false;
  for (const [k, v] of payEntries) {
    if (!isValidPlayerName(k) || !['unpaid', 'claimed', 'paid'].includes(v)) return false;
  }
  return true;
}

export function normalizeBill(bill) {
  if (bill === null) return null;
  const chargedOverrides = {};
  for (const [k, v] of Object.entries(bill.chargedOverrides)) {
    chargedOverrides[k] = v;
  }
  const payments = {};
  for (const [k, v] of Object.entries(bill.payments)) {
    payments[k] = v;
  }
  return {
    enabled: bill.enabled,
    currency: bill.currency,
    pricingMode: bill.pricingMode,
    courtCost: Number(bill.courtCost),
    totalCost: Number(bill.totalCost),
    perCourtCosts: bill.perCourtCosts.map(Number),
    courtsOverride: bill.courtsOverride == null ? null : bill.courtsOverride,
    rounding: bill.rounding,
    paymentNote: typeof bill.paymentNote === 'string' ? bill.paymentNote : '',
    bookedBy: typeof bill.bookedBy === 'string' ? bill.bookedBy : '',
    extras: bill.extras.map(ex => ({
      id: ex.id,
      label: ex.label.trim(),
      amount: Number(ex.amount),
      split: ex.split,
      players: ex.players.slice(),
      paidBy: typeof ex.paidBy === 'string' ? ex.paidBy : '',
    })),
    chargedOverrides,
    payments,
  };
}

export function createDefaultBill({ currency = 'R', courtCost = 0, bookedBy = '' } = {}) {
  const safeCurrency = (typeof currency === 'string' && currency.length >= 1 && currency.length <= 5 &&
    !/[<>"'\x00-\x1f]/.test(currency)) ? currency : 'R';
  const safeCost = isFiniteAmount(courtCost) ? Number(courtCost) : 0;
  return {
    enabled: true,
    currency: safeCurrency,
    pricingMode: 'perCourt',
    courtCost: safeCost,
    totalCost: safeCost,
    perCourtCosts: [],
    courtsOverride: null,
    rounding: 0,
    paymentNote: '',
    bookedBy: isValidPlayerName(bookedBy) ? bookedBy : '',
    extras: [],
    chargedOverrides: {},
    payments: {},
  };
}

export function validateScores(scores) {
  if (!Array.isArray(scores)) return false;
  return scores.every(round =>
    Array.isArray(round) && round.every(s =>
      s && typeof s === 'object' &&
      Object.keys(s).length <= 2 &&
      ('team1' in s) && ('team2' in s) &&
      isValidScoreValue(s.team1) &&
      isValidScoreValue(s.team2)
    )
  );
}

// Every name in a round must be one of the tournament's players, and nobody can
// appear twice in the same round (on both teams, or playing and resting).
export function validateRounds(rounds, players) {
  if (!Array.isArray(rounds) || rounds.length > 30) return false;
  const roster = new Set(players);
  return rounds.every(r => {
    if (!r || typeof r !== 'object' || !Array.isArray(r.matches) || !Array.isArray(r.rest) ||
        r.matches.length > 4) return false;
    const teamsOk = r.matches.every(m =>
      m && Array.isArray(m.team1) && Array.isArray(m.team2) &&
      m.team1.length === 2 && m.team2.length === 2
    );
    if (!teamsOk) return false;
    const names = r.matches.flatMap(m => [...m.team1, ...m.team2]).concat(r.rest);
    return names.every(p => typeof p === 'string' && roster.has(p)) &&
      new Set(names).size === names.length;
  });
}

// One score entry per match in every round. Viewers compute standings by
// reading rounds[i].matches[j] for each scores[i][j], so a mismatch breaks the page.
export function scoresMatchRounds(scores, rounds) {
  return scores.length === rounds.length &&
    scores.every((rs, i) => rs.length === rounds[i].matches.length);
}

export function renamePlayerInBill(bill, oldName, newName) {
  if (!bill || typeof bill !== 'object') return bill;
  if (bill.bookedBy === oldName) bill.bookedBy = newName;
  if (Array.isArray(bill.extras)) {
    bill.extras.forEach(ex => {
      if (ex.paidBy === oldName) ex.paidBy = newName;
      if (Array.isArray(ex.players)) {
        ex.players = ex.players.map(p => p === oldName ? newName : p);
      }
    });
  }
  if (isPlainObject(bill.chargedOverrides) && Object.prototype.hasOwnProperty.call(bill.chargedOverrides, oldName)) {
    bill.chargedOverrides[newName] = bill.chargedOverrides[oldName];
    delete bill.chargedOverrides[oldName];
  }
  if (isPlainObject(bill.payments) && Object.prototype.hasOwnProperty.call(bill.payments, oldName)) {
    bill.payments[newName] = bill.payments[oldName];
    delete bill.payments[oldName];
  }
  return bill;
}

// --- Storage: MySQL behind a D1-style API (env.DB) ---
// Workers declare no schema, so tables are created on first use. payload is
// MEDIUMTEXT because a tournament or poll can reach MAX_PAYLOAD, past MySQL's
// 64KB TEXT limit. Reads skip expired rows so expiry works even before the
// cleanup cron deletes them.

let schemaReady;

function ensureSchema(db) {
  if (!schemaReady) {
    schemaReady = Promise.resolve()
      .then(() => db.prepare(
        'CREATE TABLE IF NOT EXISTS tournaments (' +
          'id VARCHAR(16) NOT NULL PRIMARY KEY, ' +
          'payload MEDIUMTEXT NOT NULL, ' +
          'expires_at BIGINT NOT NULL)'
      ).run())
      .then(() => db.prepare(
        'CREATE TABLE IF NOT EXISTS polls (' +
          'id VARCHAR(16) NOT NULL PRIMARY KEY, ' +
          'payload MEDIUMTEXT NOT NULL, ' +
          'expires_at BIGINT NOT NULL)'
      ).run())
      .then(() => db.prepare(
        'CREATE TABLE IF NOT EXISTS poll_responses (' +
          'poll_id VARCHAR(16) NOT NULL, ' +
          'voter_token VARCHAR(64) NOT NULL, ' +
          'name VARCHAR(64) NOT NULL, ' +
          'status VARCHAR(16) NOT NULL, ' +
          'venue_votes TEXT NOT NULL, ' +
          'created_at BIGINT NOT NULL, ' +
          'in_at BIGINT NULL, ' +
          'updated_at BIGINT NOT NULL, ' +
          'PRIMARY KEY (poll_id, voter_token))'
      ).run())
      .catch(err => {
        schemaReady = undefined;
        throw err;
      });
  }
  return schemaReady;
}

export async function loadTournament(db, id) {
  await ensureSchema(db);
  const { results } = await db
    .prepare('SELECT payload FROM tournaments WHERE id = ? AND expires_at > ?')
    .bind(id, Date.now())
    .all();
  return results.length ? JSON.parse(results[0].payload) : null;
}

export async function idInUse(db, id) {
  await ensureSchema(db);
  const { results } = await db.prepare('SELECT id FROM tournaments WHERE id = ?').bind(id).all();
  return results.length > 0;
}

export async function insertTournament(db, id, data) {
  await ensureSchema(db);
  await db
    .prepare('INSERT INTO tournaments (id, payload, expires_at) VALUES (?, ?, ?)')
    .bind(id, JSON.stringify(data), Date.now() + TTL_MS)
    .run();
}

// Changes a tournament without losing what someone else saves at the same moment.
//
// change(data) edits the data, or returns a Response to stop without saving. A save only goes
// through if the tournament is still as it was read. expires_at shows that, since it goes up with
// every save. Otherwise the change is made again to what's there by then, so change() can run more
// than once. The ids of the last saves are kept with the tournament: once this save's id is
// among them it's certain that it went through.
export async function changeTournament(db, id, change) {
  await ensureSchema(db);
  const saveId = generateId(12);
  for (let attempt = 0; attempt < 12; attempt++) {
    if (attempt > 1) await new Promise(resolve => setTimeout(resolve, Math.random() * 40 * attempt));
    const { results } = await db
      .prepare('SELECT payload, expires_at FROM tournaments WHERE id = ? AND expires_at > ?')
      .bind(id, Date.now())
      .all();
    if (!results.length) return { response: jsonError('Tournament not found or expired', 404) };

    const data = JSON.parse(results[0].payload);
    const recentSaves = data.recentSaves || [];
    if (recentSaves.includes(saveId)) return { data };

    const response = change(data);
    if (response) return { response };

    data.recentSaves = [...recentSaves, saveId].slice(-20);
    const readExpiry = Number(results[0].expires_at);
    await db
      .prepare('UPDATE tournaments SET payload = ?, expires_at = ? WHERE id = ? AND expires_at = ?')
      .bind(JSON.stringify(data), Math.max(Date.now() + TTL_MS, readExpiry + 1), id, readExpiry)
      .run();
  }
  return { response: jsonError('Someone else is saving too — try again', 503) };
}

// Adds the rounds that come after the last one here. Everything that's already saved stays as it is.
export function addNewRounds(data, rounds, scores) {
  const first = data.rounds.length;
  data.rounds.push(...rounds.slice(first));
  data.scores.push(...scores.slice(first));
}

export async function loadPoll(db, id) {
  await ensureSchema(db);
  const { results } = await db
    .prepare('SELECT payload FROM polls WHERE id = ? AND expires_at > ?')
    .bind(id, Date.now())
    .all();
  return results.length ? JSON.parse(results[0].payload) : null;
}

export async function pollIdInUse(db, id) {
  await ensureSchema(db);
  const { results } = await db.prepare('SELECT id FROM polls WHERE id = ?').bind(id).all();
  return results.length > 0;
}

export async function insertPoll(db, id, data) {
  await ensureSchema(db);
  await db
    .prepare('INSERT INTO polls (id, payload, expires_at) VALUES (?, ?, ?)')
    .bind(id, JSON.stringify(data), Date.now() + POLL_TTL_MS)
    .run();
}

export async function savePoll(db, id, data) {
  await ensureSchema(db);
  await db
    .prepare('UPDATE polls SET payload = ?, expires_at = ? WHERE id = ?')
    .bind(JSON.stringify(data), Date.now() + POLL_TTL_MS, id)
    .run();
}

export async function touchPollExpiry(db, id) {
  await ensureSchema(db);
  await db
    .prepare('UPDATE polls SET expires_at = ? WHERE id = ?')
    .bind(Date.now() + POLL_TTL_MS, id)
    .run();
}

function parseVenueVotes(raw) {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(x => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export async function loadPollResponses(db, pollId) {
  await ensureSchema(db);
  const { results } = await db
    .prepare(
      'SELECT voter_token, name, status, venue_votes, created_at, in_at, updated_at ' +
      'FROM poll_responses WHERE poll_id = ? ' +
      'ORDER BY CASE WHEN in_at IS NULL THEN 1 ELSE 0 END ASC, in_at ASC, created_at ASC'
    )
    .bind(pollId)
    .all();
  return results.map(r => ({
    voterToken: r.voter_token,
    name: r.name,
    status: r.status,
    venueVotes: parseVenueVotes(r.venue_votes),
    createdAt: Number(r.created_at),
    inAt: r.in_at === null || r.in_at === undefined ? null : Number(r.in_at),
    updatedAt: Number(r.updated_at),
  }));
}

export async function upsertPollResponse(db, pollId, { voterToken, name, status, venueVotes, now }) {
  await ensureSchema(db);
  const ts = typeof now === 'number' ? now : Date.now();
  const inAt = status === 'in' ? ts : null;
  await db
    .prepare(
      'INSERT INTO poll_responses (poll_id, voter_token, name, status, venue_votes, created_at, in_at, updated_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?) ' +
      'ON DUPLICATE KEY UPDATE ' +
      'name = VALUES(name), ' +
      'status = VALUES(status), ' +
      'venue_votes = VALUES(venue_votes), ' +
      'in_at = CASE WHEN VALUES(status) = \'in\' THEN COALESCE(in_at, VALUES(in_at)) ELSE NULL END, ' +
      'updated_at = VALUES(updated_at)'
    )
    .bind(pollId, voterToken, name, status, JSON.stringify(venueVotes), ts, inAt, ts)
    .run();
}

export async function deletePollResponse(db, pollId, voterToken) {
  await ensureSchema(db);
  await db
    .prepare('DELETE FROM poll_responses WHERE poll_id = ? AND voter_token = ?')
    .bind(pollId, voterToken)
    .run();
}

export async function deleteExpired(db) {
  await ensureSchema(db);
  const now = Date.now();
  await db.prepare('DELETE FROM tournaments WHERE expires_at <= ?').bind(now).run();
  await db.prepare('DELETE FROM polls WHERE expires_at <= ?').bind(now).run();
  await db.prepare('DELETE FROM poll_responses WHERE poll_id NOT IN (SELECT id FROM polls)').run();
}
