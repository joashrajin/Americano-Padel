// Reusable Bill Split UI module for both Polls and Tournaments.

import { computeBill, fmtMoney, formatWhatsAppBill } from './logic.js';
import {
  state,
  CURRENCIES,
  ICON_X,
  esc,
  showToast,
  copyText,
  shareOrCopy,
  saveBillPrefs,
  makeDefaultBill,
  makeShortId,
  render,
} from './core.js';

function sanitizeExtraDraftPlayers(players) {
  return Array.from(new Set(players.filter(Boolean)));
}

export function renderBillSection({
  context, // 'poll' | 'tournament'
  bill,
  confirmedPlayers,
  allKnownPlayers,
  effectiveCourts,
  isAdmin,
  title,
  venue,
  shareUrl,
  pendingPreview = null, // optional { courts: 2, playerCount: 7 }
  onSaveCall, // JS expression string for save trigger is handled via billActions[context]
}) {
  const hasBill = bill && bill.enabled;
  const cur = (bill && bill.currency) || 'R';
  const safeBill = hasBill ? bill : makeDefaultBill();
  const summary = computeBill(safeBill, confirmedPlayers, effectiveCourts);

  if (!hasBill) {
    if (!isAdmin) {
      return '<section class="section"><h2 class="section-title">Costs &amp; split</h2>' +
        '<p class="hint first">The organiser hasn’t added court costs yet.</p></section>';
    }
    return '<section class="section"><h2 class="section-title">Costs &amp; split</h2>' +
      '<p class="hint first">Split the court booking, balls, or racket rentals between confirmed players.</p>' +
      '<button type="button" class="btn btn-primary" onclick="window.billActions.enable(\'' + context + '\')">Add court costs &amp; split bill</button>' +
      '</section>';
  }

  const paidProgress = summary.playerRows.length
    ? summary.paidCount + '/' + summary.playerRows.length
    : '0/0';

  let html = '<section class="section" aria-labelledby="billTitle-' + context + '">' +
    '<div class="section-head">' +
    '<h2 class="section-title" id="billTitle-' + context + '">Costs &amp; split</h2>' +
    (isAdmin
      ? '<button type="button" class="btn btn-text danger" onclick="window.billActions.disable(\'' + context + '\')">Hide bill</button>'
      : '') +
    '</div>';

  // Summary strip
  html += '<div class="bill-stats">' +
    '<div class="stat-box"><p class="stat-val">' + esc(fmtMoney(summary.grandTotal, cur)) + '</p><p class="stat-lbl">Total</p></div>' +
    '<div class="stat-box"><p class="stat-val">' + esc(summary.billableCount ? fmtMoney(summary.perPersonBase, cur) : '—') + '</p><p class="stat-lbl">Per person</p></div>' +
    '<div class="stat-box"><p class="stat-val">' + esc(paidProgress) + '</p><p class="stat-lbl">Paid</p></div>' +
    '</div>';

  if (summary.roundingSurplus > 0.01) {
    html += '<p class="hint">Rounding up adds ' + esc(fmtMoney(summary.roundingSurplus, cur)) + ' extra across ' + summary.billableCount + ' players.</p>';
  }

  // Pending 2nd court cost preview (inside polls when 7+ players await admin approval)
  if (pendingPreview && pendingPreview.playerCount > 6) {
    const altBill = { ...safeBill, courtsOverride: pendingPreview.courts };
    const altSummary = computeBill(altBill, pendingPreview.players, pendingPreview.courts);
    html += '<div class="preview-strip">' +
      '<strong>Court split preview:</strong> ' +
      '1 court (' + summary.billableCount + ' players) = <strong>' + esc(fmtMoney(summary.perPersonBase, cur)) + '/pp</strong> · ' +
      'If ' + pendingPreview.courts + ' courts approved (' + altSummary.billableCount + ' players) = <strong>' + esc(fmtMoney(altSummary.perPersonBase, cur)) + '/pp</strong>' +
      '</div>';
  }

  // Admin: Court pricing card
  if (isAdmin) {
    const courtsCount = summary.courtsCount;
    html += '<div class="card">' +
      '<div class="card-head"><h3 class="card-title">Court cost</h3>' +
      '<span class="badge badge-court badge-inline">' + courtsCount + ' court' + (courtsCount > 1 ? 's' : '') + '</span></div>' +

      '<div class="field-stack">' +
      '<span class="field-label">Currency</span>' +
      '<div class="segmented">' +
      CURRENCIES.map(c =>
        '<button type="button" class="seg seg-sm" aria-pressed="' + (cur === c) + '" onclick="window.billActions.setCurrency(\'' + context + '\',\'' + esc(c) + '\')">' + esc(c) + '</button>'
      ).join('') +
      '<input class="input input-sm" style="height:36px;width:64px" maxlength="5" aria-label="Custom currency" placeholder="ZAR" value="' + esc(CURRENCIES.includes(cur) ? '' : cur) + '" onchange="if(this.value.trim())window.billActions.setCurrency(\'' + context + '\',this.value.trim())">' +
      '</div></div>' +

      '<div class="field-stack">' +
      '<span class="field-label">Pricing mode</span>' +
      '<div class="segmented">' +
      '<button type="button" class="seg seg-sm" aria-pressed="' + (safeBill.pricingMode === 'perCourt') + '" onclick="window.billActions.setPricingMode(\'' + context + '\',\'perCourt\')">Per court</button>' +
      '<button type="button" class="seg seg-sm" aria-pressed="' + (safeBill.pricingMode === 'total') + '" onclick="window.billActions.setPricingMode(\'' + context + '\',\'total\')">Total booking</button>' +
      '<button type="button" class="seg seg-sm" aria-pressed="' + (safeBill.pricingMode === 'customCourts') + '" onclick="window.billActions.setPricingMode(\'' + context + '\',\'customCourts\')">Per-court custom</button>' +
      '</div></div>';

    if (safeBill.pricingMode === 'total') {
      html += '<div class="field-stack"><label class="field-label" for="billTotalCost">Total booking cost (' + esc(cur) + ')</label>' +
        '<input class="input input-cost" id="billTotalCost" data-key="bill-total-cost" type="number" inputmode="decimal" min="0" step="any" value="' + (safeBill.totalCost || '') + '" placeholder="0" onchange="window.billActions.setTotalCost(\'' + context + '\',this.value)"></div>';
    } else if (safeBill.pricingMode === 'customCourts') {
      html += '<div class="field-stack"><span class="field-label">Cost per individual court (' + esc(cur) + ')</span><div class="input-grid-2">';
      for (let i = 0; i < courtsCount; i++) {
        const val = (safeBill.perCourtCosts && safeBill.perCourtCosts[i] !== undefined)
          ? safeBill.perCourtCosts[i]
          : (safeBill.courtCost || '');
        html += '<div><label class="field-label" for="billCourt' + i + '">Court ' + (i + 1) + '</label>' +
          '<input class="input input-cost" id="billCourt' + i + '" type="number" inputmode="decimal" min="0" step="any" value="' + (val === 0 ? '' : val) + '" placeholder="0" onchange="window.billActions.setCustomCourtCost(\'' + context + '\',' + i + ',this.value)"></div>';
      }
      html += '</div></div>';
    } else {
      html += '<div class="field-stack"><label class="field-label" for="billPerCourt">Cost per court (' + esc(cur) + ')</label>' +
        '<input class="input input-cost" id="billPerCourt" data-key="bill-per-court" type="number" inputmode="decimal" min="0" step="any" value="' + (safeBill.courtCost || '') + '" placeholder="0" onchange="window.billActions.setCourtCost(\'' + context + '\',this.value)">' +
        (courtsCount > 1 ? '<p class="hint">' + courtsCount + ' courts × ' + esc(fmtMoney(safeBill.courtCost, cur)) + ' = ' + esc(fmtMoney(summary.courtTotal, cur)) + '</p>' : '') +
        '</div>';
    }

    html += '<div class="input-grid-2 field-stack">' +
      '<div><label class="field-label" for="billCourtsOverride">Courts billed</label>' +
      '<select class="select" id="billCourtsOverride" onchange="window.billActions.setCourtsOverride(\'' + context + '\',this.value)">' +
      '<option value=""' + (safeBill.courtsOverride == null ? ' selected' : '') + '>Auto (' + effectiveCourts + ')</option>' +
      [1, 2, 3, 4].map(c =>
        '<option value="' + c + '"' + (safeBill.courtsOverride === c ? ' selected' : '') + '>' + c + ' court' + (c > 1 ? 's' : '') + '</option>'
      ).join('') +
      '</select></div>' +
      '<div><label class="field-label" for="billRounding">Rounding</label>' +
      '<select class="select" id="billRounding" onchange="window.billActions.setRounding(\'' + context + '\',this.value)">' +
      [[0, 'Exact'], [1, 'Round up ' + cur + '1'], [5, 'Round up ' + cur + '5'], [10, 'Round up ' + cur + '10']].map(([val, lbl]) =>
        '<option value="' + val + '"' + (safeBill.rounding === val ? ' selected' : '') + '>' + esc(lbl) + '</option>'
      ).join('') +
      '</select></div>' +
      '</div>';

    // Who booked the court
    const bookedOptions = [''].concat(allKnownPlayers);
    if (safeBill.bookedBy && !bookedOptions.includes(safeBill.bookedBy)) bookedOptions.push(safeBill.bookedBy);
    html += '<div class="field-stack"><label class="field-label" for="billBookedBy">Court paid / booked by</label>' +
      '<select class="select" id="billBookedBy" onchange="window.billActions.setBookedBy(\'' + context + '\',this.value)">' +
      bookedOptions.map(p =>
        '<option value="' + esc(p) + '"' + (safeBill.bookedBy === p ? ' selected' : '') + '>' + (p ? esc(p) : 'Organiser (not specified)') + '</option>'
      ).join('') +
      '</select></div>' +
      '</div>';
  }

  // Extras card (balls, floodlights, racket rentals, drinks)
  const extras = safeBill.extras || [];
  if (isAdmin || extras.length > 0) {
    html += '<div class="card">' +
      '<div class="card-head"><h3 class="card-title">Extras <span class="count">(' + extras.length + ')</span></h3>' +
      (isAdmin
        ? '<button type="button" class="btn btn-secondary btn-sm" onclick="window.billActions.toggleAddExtra()">' + (state.showAddExtra ? 'Cancel' : '+ Add extra') + '</button>'
        : '') +
      '</div>';

    if (extras.length) {
      html += '<ul class="extras-list">';
      extras.forEach((ex, idx) => {
        const splitDesc = ex.split === 'individual'
          ? 'For: ' + (ex.players.length ? ex.players.join(', ') : 'everyone')
          : 'Split equally';
        const paidDesc = ex.paidBy ? ' · Paid by ' + ex.paidBy : '';
        html += '<li class="extra-item">' +
          '<div class="extra-main"><p class="extra-title">' + esc(ex.label) + '</p>' +
          '<p class="extra-meta">' + esc(splitDesc + paidDesc) + '</p></div>' +
          '<span class="extra-amt">' + esc(fmtMoney(ex.amount, cur)) + '</span>' +
          (isAdmin
            ? '<button type="button" class="icon-btn" aria-label="Remove ' + esc(ex.label) + '" onclick="window.billActions.removeExtra(\'' + context + '\',' + idx + ')">' + ICON_X + '</button>'
            : '') +
          '</li>';
      });
      html += '</ul>';
    } else if (isAdmin && !state.showAddExtra) {
      html += '<p class="hint" style="margin-top:0">No extras added (e.g. tube of balls, racket rental, lights).</p>';
    }

    if (isAdmin && state.showAddExtra) {
      const d = state.extraDraft;
      const selectable = allKnownPlayers.slice();
      html += '<div class="paste-drawer">' +
        '<div class="input-grid-2">' +
        '<div><label class="field-label" for="extraLabel">Item</label>' +
        '<input class="input" id="extraLabel" placeholder="Balls / Racket" maxlength="60" value="' + esc(d.label) + '" oninput="window.billActions.updateExtraDraft(\'label\',this.value)"></div>' +
        '<div><label class="field-label" for="extraAmount">Amount (' + esc(cur) + ')</label>' +
        '<input class="input input-cost" id="extraAmount" type="number" inputmode="decimal" min="0" step="any" placeholder="0" value="' + esc(d.amount) + '" oninput="window.billActions.updateExtraDraft(\'amount\',this.value)"></div>' +
        '</div>' +
        '<div class="field-stack">' +
        '<span class="field-label">Split between</span>' +
        '<div class="segmented">' +
        '<button type="button" class="seg seg-sm" aria-pressed="' + (d.split === 'shared') + '" onclick="window.billActions.updateExtraDraft(\'split\',\'shared\',true)">Everyone equally</button>' +
        '<button type="button" class="seg seg-sm" aria-pressed="' + (d.split === 'individual') + '" onclick="window.billActions.updateExtraDraft(\'split\',\'individual\',true)">Specific player(s)</button>' +
        '</div></div>';
      if (d.split === 'individual') {
        html += '<div class="player-checkboxes">' +
          (selectable.length
            ? selectable.map(p => {
                const checked = d.players.includes(p);
                return '<label class="player-cb"><input type="checkbox"' + (checked ? ' checked' : '') +
                  ' onchange="window.billActions.toggleExtraPlayer(\'' + esc(p).replace(/'/g, '&#39;') + '\',this.checked)">' + esc(p) + '</label>';
              }).join('')
            : '<p class="hint" style="margin-top:0">No players yet — add players first.</p>') +
          '</div>';
      }
      html += '<div class="field-stack"><label class="field-label" for="extraPaidBy">Paid by</label>' +
        '<select class="select" id="extraPaidBy" onchange="window.billActions.updateExtraDraft(\'paidBy\',this.value)">' +
        '<option value="">Same as court booker</option>' +
        selectable.map(p => '<option value="' + esc(p) + '"' + (d.paidBy === p ? ' selected' : '') + '>' + esc(p) + '</option>').join('') +
        '</select></div>' +
        '<div class="start btn-row" style="margin-top:12px">' +
        '<button type="button" class="btn btn-primary btn-sm" onclick="window.billActions.addExtra(\'' + context + '\')">Save extra</button>' +
        '</div></div>';
    }
    html += '</div>';
  }

  // Settlement transfers (when multiple people paid)
  if (summary.transfers.length > 0 && summary.payerNames.length > 1) {
    html += '<div class="card">' +
      '<h3 class="card-title">Who pays whom</h3>' +
      '<p class="hint" style="margin-top:2px">Minimised transfers accounting for everyone who paid.</p>' +
      '<ul class="transfer-list">' +
      summary.transfers.map(t =>
        '<li><span><strong>' + esc(t.from) + '</strong> → <strong>' + esc(t.to) + '</strong></span>' +
        '<span class="transfer-amt">' + esc(fmtMoney(t.amount, cur)) + '</span></li>'
      ).join('') +
      '</ul></div>';
  }

  // Per-player breakdown & payment status
  html += '<div class="card">' +
    '<div class="card-head"><h3 class="card-title">Each player’s share</h3>' +
    '<span class="muted" style="font-size:13px">' + esc(fmtMoney(summary.collectedTotal, cur)) + ' collected · ' + esc(fmtMoney(summary.outstandingTotal, cur)) + ' left</span></div>';

  if (!summary.playerRows.length && !summary.exemptPlayers.length) {
    html += '<p class="hint" style="margin-top:0">Once players are confirmed, their exact shares show up here.</p>';
  } else {
    html += '<ul class="bill-player-list">';
    summary.playerRows.forEach(r => {
      const safeName = esc(r.name).replace(/'/g, '&#39;');
      const parts = [];
      if (r.isBillable) parts.push('Court ' + fmtMoney(r.courtShare, cur));
      if (r.sharedExtraShare > 0.005) parts.push('Shared +' + fmtMoney(r.sharedExtraShare, cur));
      if (r.individualExtraShare > 0.005) parts.push('Personal +' + fmtMoney(r.individualExtraShare, cur));
      if (r.paidAmount > 0.005) parts.push('Paid upfront ' + fmtMoney(r.paidAmount, cur));
      const statusBadge = r.status === 'paid'
        ? '<span class="badge badge-ok badge-inline">Paid</span>'
        : (r.status === 'claimed'
          ? '<span class="badge badge-warn badge-inline">Marked paid</span>'
          : '');
      const dropoutBadge = r.isDropoutCharge
        ? ' <span class="badge badge-danger badge-inline">Dropout</span>'
        : '';

      html += '<li class="bill-player-row">' +
        '<div class="bill-player-info">' +
        '<p class="bill-player-name">' + esc(r.name) + dropoutBadge + '</p>' +
        '<p class="bill-player-break">' + esc(parts.join(' · ') || 'No charge') + '</p>' +
        '</div>' +
        '<div class="bill-player-right">' +
        statusBadge +
        '<span class="bill-amount">' + esc(fmtMoney(r.owed, cur)) + '</span>';

      if (isAdmin) {
        const nextPaid = r.status === 'paid' ? 'unpaid' : 'paid';
        html += '<button type="button" class="btn btn-sm ' + (r.status === 'paid' ? 'btn-secondary' : 'btn-ok') +
          '" onclick="window.billActions.setPaymentStatus(\'' + context + '\',\'' + safeName + '\',\'' + nextPaid + '\')">' +
          (r.status === 'paid' ? 'Undo' : 'Mark paid') + '</button>' +
          '<button type="button" class="btn btn-text danger" style="font-size:12px;height:32px" onclick="window.billActions.setChargeOverride(\'' + context + '\',\'' + safeName + '\',' + (r.isDropoutCharge ? 'null' : 'false') + ')">' +
          (r.isDropoutCharge ? 'Drop' : 'Exempt') + '</button>';
      } else if (r.status === 'unpaid' && r.owed > 0) {
        html += '<button type="button" class="btn btn-secondary btn-sm" onclick="window.billActions.claimPaid(\'' + context + '\',\'' + safeName + '\')">I’ve paid</button>';
      }
      html += '</div></li>';
    });

    // Show exempted confirmed players so admin can re-include them
    summary.exemptPlayers.forEach(name => {
      const safeName = esc(name).replace(/'/g, '&#39;');
      html += '<li class="bill-player-row is-exempt">' +
        '<div class="bill-player-info"><p class="bill-player-name">' + esc(name) + '</p>' +
        '<p class="bill-player-break">Exempt from bill</p></div>' +
        (isAdmin
          ? '<button type="button" class="btn btn-secondary btn-sm" onclick="window.billActions.setChargeOverride(\'' + context + '\',\'' + safeName + '\',null)">Include</button>'
          : '') +
        '</li>';
    });
    html += '</ul>';
  }

  // Late dropout quick-add for admin (people in poll who are not confirmed, e.g. dropped out after booking)
  if (isAdmin) {
    const extrasCandidates = allKnownPlayers.filter(p =>
      !confirmedPlayers.includes(p) && safeBill.chargedOverrides[p] !== true
    );
    if (extrasCandidates.length > 0) {
      html += '<div class="chip-block"><p class="chip-label">Charge a late dropout / guest</p><div class="chip-row">' +
        extrasCandidates.map(p => {
          const safeName = esc(p).replace(/'/g, '&#39;');
          return '<button type="button" class="chip" onclick="window.billActions.setChargeOverride(\'' + context + '\',\'' + safeName + '\',true)">+ ' + esc(p) + '</button>';
        }).join('') +
        '</div></div>';
    }
  }
  html += '</div>';

  // Payment details card
  if (isAdmin || safeBill.paymentNote) {
    html += '<div class="card"><h3 class="card-title">Payment details</h3>';
    if (isAdmin) {
      html += '<p class="hint" style="margin-top:2px">Saved on this device for your next session (e.g. EFT, PayShap, GeoPay, Revolut).</p>' +
        '<textarea class="textarea" style="margin-top:8px" maxlength="200" placeholder="e.g. PayShap 082 123 4567 — ref your name" onchange="window.billActions.setPaymentNote(\'' + context + '\',this.value)">' + esc(safeBill.paymentNote || '') + '</textarea>';
    } else {
      html += '<div class="pay-note-box">' + esc(safeBill.paymentNote) + '</div>' +
        '<button type="button" class="btn btn-secondary btn-sm" style="margin-top:8px" onclick="window.billActions.copyPaymentNote(\'' + context + '\')">Copy payment details</button>';
    }
    html += '</div>';
  }

  // WhatsApp & share actions
  html += '<div class="btn-row" style="margin-top:14px">' +
    '<button type="button" class="btn btn-primary" onclick="window.billActions.copyWhatsApp(\'' + context + '\')">Copy WhatsApp bill</button>' +
    '<button type="button" class="btn btn-secondary" onclick="window.billActions.shareBill(\'' + context + '\')">Share</button>' +
    '</div></section>';

  return html;
}

// --- Action handler wiring ---
const contextHandlers = {};
export function registerBillContext(context, handler) {
  contextHandlers[context] = handler;
}

function getCtx(context) {
  return contextHandlers[context];
}

function ensureBill(ctx) {
  let b = ctx.getBill();
  if (!b) {
    b = makeDefaultBill();
    ctx.setBill(b);
  }
  return b;
}

export const billActions = {
  enable(context) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const suggestedCost = ctx.getSuggestedCost ? ctx.getSuggestedCost() : 0;
    const b = makeDefaultBill({ courtCost: suggestedCost || 0, totalCost: suggestedCost || 0 });
    ctx.setBill(b);
    render();
    ctx.save();
  },
  disable(context) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const b = ensureBill(ctx);
    b.enabled = false;
    ctx.setBill(b);
    render();
    ctx.save();
  },
  setCurrency(context, currency) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const b = ensureBill(ctx);
    b.currency = currency.slice(0, 5);
    saveBillPrefs({ currency: b.currency });
    render();
    ctx.save();
  },
  setPricingMode(context, mode) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const b = ensureBill(ctx);
    b.pricingMode = mode;
    if (mode === 'customCourts' && (!Array.isArray(b.perCourtCosts) || !b.perCourtCosts.length)) {
      const c = b.courtsOverride || ctx.getEffectiveCourts() || 1;
      b.perCourtCosts = new Array(c).fill(b.courtCost || 0);
    }
    render();
    ctx.save();
  },
  setCourtCost(context, raw) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const b = ensureBill(ctx);
    const val = Math.max(0, Math.min(1000000, parseFloat(raw) || 0));
    b.courtCost = val;
    if (b.totalCost === 0) b.totalCost = val;
    render();
    ctx.save();
  },
  setTotalCost(context, raw) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const b = ensureBill(ctx);
    b.totalCost = Math.max(0, Math.min(1000000, parseFloat(raw) || 0));
    render();
    ctx.save();
  },
  setCustomCourtCost(context, idx, raw) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const b = ensureBill(ctx);
    if (!Array.isArray(b.perCourtCosts)) b.perCourtCosts = [];
    b.perCourtCosts[idx] = Math.max(0, Math.min(1000000, parseFloat(raw) || 0));
    for (let i = 0; i < idx; i++) {
      if (b.perCourtCosts[i] == null) b.perCourtCosts[i] = b.courtCost || 0;
    }
    render();
    ctx.save();
  },
  setCourtsOverride(context, raw) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const b = ensureBill(ctx);
    b.courtsOverride = raw ? Math.max(1, Math.min(4, parseInt(raw, 10) || 1)) : null;
    render();
    ctx.save();
  },
  setRounding(context, raw) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const b = ensureBill(ctx);
    const val = parseInt(raw, 10);
    b.rounding = [0, 1, 5, 10].includes(val) ? val : 0;
    render();
    ctx.save();
  },
  setBookedBy(context, name) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const b = ensureBill(ctx);
    b.bookedBy = name || '';
    render();
    ctx.save();
  },
  setPaymentNote(context, note) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const b = ensureBill(ctx);
    b.paymentNote = String(note || '').slice(0, 200);
    saveBillPrefs({ paymentNote: b.paymentNote });
    ctx.save();
  },
  copyPaymentNote(context) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const b = ctx.getBill();
    if (b && b.paymentNote) copyText(b.paymentNote, 'Payment details copied!');
  },
  toggleAddExtra() {
    state.showAddExtra = !state.showAddExtra;
    if (state.showAddExtra) {
      state.extraDraft = { label: '', amount: '', split: 'shared', players: [], paidBy: '' };
    }
    render();
  },
  updateExtraDraft(field, value, rerender = false) {
    state.extraDraft[field] = value;
    if (rerender) render();
  },
  toggleExtraPlayer(name, checked) {
    const cur = new Set(state.extraDraft.players);
    if (checked) cur.add(name);
    else cur.delete(name);
    state.extraDraft.players = Array.from(cur);
  },
  addExtra(context) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const d = state.extraDraft;
    const label = (d.label || '').trim();
    const amount = parseFloat(d.amount);
    if (!label) { showToast('Enter an item name'); return; }
    if (!Number.isFinite(amount) || amount <= 0) { showToast('Enter an amount greater than 0'); return; }
    const b = ensureBill(ctx);
    if (!Array.isArray(b.extras)) b.extras = [];
    if (b.extras.length >= 25) { showToast('Max 25 extras reached'); return; }
    const players = d.split === 'individual' ? sanitizeExtraDraftPlayers(d.players) : [];
    if (d.split === 'individual' && !players.length) {
      showToast('Pick at least one player');
      return;
    }
    b.extras.push({
      id: makeShortId('ex'),
      label: label.slice(0, 60),
      amount: Math.min(1000000, amount),
      split: d.split === 'individual' ? 'individual' : 'shared',
      players,
      paidBy: d.paidBy || '',
    });
    state.showAddExtra = false;
    state.extraDraft = { label: '', amount: '', split: 'shared', players: [], paidBy: '' };
    render();
    ctx.save();
  },
  removeExtra(context, idx) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const b = ensureBill(ctx);
    if (!Array.isArray(b.extras)) return;
    b.extras.splice(idx, 1);
    render();
    ctx.save();
  },
  setPaymentStatus(context, playerName, status) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const b = ensureBill(ctx);
    if (!b.payments) b.payments = {};
    if (status === 'unpaid') delete b.payments[playerName];
    else b.payments[playerName] = status;
    render();
    ctx.save();
  },
  setChargeOverride(context, playerName, val) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const b = ensureBill(ctx);
    if (!b.chargedOverrides) b.chargedOverrides = {};
    if (val === null) delete b.chargedOverrides[playerName];
    else b.chargedOverrides[playerName] = !!val;
    render();
    ctx.save();
  },
  async claimPaid(context, playerName) {
    const ctx = getCtx(context);
    if (!ctx || !ctx.claimPaid) return;
    await ctx.claimPaid(playerName);
  },
  copyWhatsApp(context) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const info = ctx.getShareInfo();
    const summary = computeBill(info.bill, info.confirmedPlayers, info.effectiveCourts);
    const text = formatWhatsAppBill({
      title: info.title,
      venue: info.venue,
      bill: info.bill,
      summary,
      shareUrl: info.shareUrl,
    });
    copyText(text, 'WhatsApp bill copied!');
  },
  shareBill(context) {
    const ctx = getCtx(context);
    if (!ctx) return;
    const info = ctx.getShareInfo();
    const summary = computeBill(info.bill, info.confirmedPlayers, info.effectiveCourts);
    const text = formatWhatsAppBill({
      title: info.title,
      venue: info.venue,
      bill: info.bill,
      summary,
      shareUrl: info.shareUrl,
    });
    shareOrCopy({ title: info.title + ' — Bill Split', text, doneMsg: 'Bill summary copied!' });
  },
};
