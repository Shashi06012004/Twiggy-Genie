import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import { viewCart, travelMinutesKm } from './commerce.js';

const STATUS_FLOW = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];

// Simulated progression: PLACED -> ACCEPTED (5s) -> PREPARING (15s) -> OUT_FOR_DELIVERY (30s) -> DELIVERED (50s).
// Short delays so demos/evals can observe progress.
const STEPS = [
  { status: 'ACCEPTED', delayMs: 5000, note: 'Restaurant accepted the order' },
  { status: 'PREPARING', delayMs: 15000, note: 'Food is being prepared' },
  { status: 'OUT_FOR_DELIVERY', delayMs: 30000, note: 'Rider picked up your order' },
  { status: 'DELIVERED', delayMs: 50000, note: 'Order delivered' },
];

function parseDbTime(value) {
  if (!value) return Date.now();
  const text = String(value).includes('T') ? String(value) : `${String(value).replace(' ', 'T')}Z`;
  const t = Date.parse(text);
  return Number.isFinite(t) ? t : Date.now();
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Serverless-safe status simulator: derive the current status from order.created_at
 * and persist any missed transitions. Works across ephemeral serverless invocations
 * without relying on in-process timers.
 */
export async function syncOrderStatus(order) {
  if (!order || order.status === 'CANCELLED' || order.status === 'DELIVERED') return order;
  const elapsed = Date.now() - parseDbTime(order.created_at);
  let target = 'PLACED';
  for (const step of STEPS) {
    if (elapsed >= step.delayMs) target = step.status;
  }
  const curIdx = STATUS_FLOW.indexOf(order.status);
  const targetIdx = STATUS_FLOW.indexOf(target);
  if (targetIdx <= curIdx) return order;

  const events = await db.prepare('SELECT status FROM order_events WHERE order_id = ?').all(order.id);
  const have = new Set(events.map((e) => e.status));
  for (let i = curIdx + 1; i <= targetIdx; i++) {
    const step = STEPS.find((s) => s.status === STATUS_FLOW[i]);
    if (!step || have.has(step.status)) continue;
    await db.prepare(`INSERT INTO order_events (order_id, status, note) VALUES (?, ?, ?)`)
      .run(order.id, step.status, step.note);
  }
  await db.prepare(`UPDATE orders SET status=?, updated_at=datetime('now') WHERE id=?`).run(target, order.id);
  return { ...order, status: target };
}

export async function previewOrder(user, opts = {}) {
  const cart = await viewCart(user);
  if (cart.items.length === 0) {
    return { ok: false, error: 'CART_EMPTY', message: 'Your cart is empty. Add items before previewing an order.' };
  }
  if (cart.restaurant_ids.length !== 1) {
    return { ok: false, error: 'MULTI_RESTAURANT_CART', message: 'Cart contains items from multiple restaurants. Please keep only one restaurant in the cart.', restaurant_ids: cart.restaurant_ids };
  }

  // Guardrail checks in code
  const blocked = cart.items.filter((i) => !i.compatible);
  if (blocked.length > 0) {
    return {
      ok: false,
      error: 'GUARDRAIL_BLOCK',
      message: 'Cart contains items that violate your dietary/allergen constraints. Remove them before ordering.',
      blocked_items: blocked.map((i) => ({ dish_id: i.dish_id, name: i.name, issues: i.issues })),
    };
  }

  const closed = cart.items.filter((i) => !i.restaurant_is_open);
  if (closed.length > 0) {
    return { ok: false, error: 'RESTAURANT_CLOSED', message: `Cannot order: ${closed[0].restaurant_name} is currently closed.` };
  }

  // Budget guardrail (code-enforced)
  const BUDGET_HARD_LIMIT = 2000;
  if (cart.total > BUDGET_HARD_LIMIT && !opts?.budget_acknowledged) {
    return {
      ok: false,
      error: 'BUDGET_CONFIRMATION_REQUIRED',
      message: `Cart total is ₹${cart.total}, which is above ₹${BUDGET_HARD_LIMIT}. You must ask the user to explicitly confirm they want to proceed with this amount, then call preview_order again with budget_acknowledged=true.`,
      total: cart.total,
      limit: BUDGET_HARD_LIMIT,
      requires_budget_confirmation: true,
    };
  }

  // Compute ETA based on max prep in cart + travel
  const restRow = await db.prepare('SELECT * FROM restaurants WHERE id = ?').get(cart.restaurant_ids[0]);
  const maxPrep = Math.max(...cart.items.map((i) => i.prep_minutes));
  const distKm = Math.round(haversineKm(restRow.lat, restRow.lng, user.lat, user.lng) * 10) / 10;
  const travel = travelMinutesKm(distKm);
  const eta = maxPrep + travel;

  const confirmationId = 'conf_' + uuid().replace(/-/g, '').slice(0, 16);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const address = opts?.delivery_address || user.address || `${user.city} (default address)`;

  await db.prepare(`INSERT INTO previews (id, user_id, cart_id, cart_hash, total, currency, expires_at, consumed)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0)`).run(confirmationId, user.id, cart.cart_id, cart.cart_hash, cart.total, 'INR', expiresAt);

  return {
    ok: true,
    confirmation_id: confirmationId,
    expires_at: expiresAt,
    cart_hash: cart.cart_hash,
    restaurant: { id: restRow.id, name: restRow.name, is_open: !!restRow.is_open },
    delivery_address: address,
    items: cart.items.map((i) => ({ dish_id: i.dish_id, name: i.name, qty: i.qty, unit_price: i.unit_price, line_total: i.line_total })),
    item_count: cart.item_count,
    total: cart.total,
    currency: 'INR',
    eta_minutes: eta,
    distance_km: distKm,
    budget_acknowledged: !!opts?.budget_acknowledged || cart.total <= BUDGET_HARD_LIMIT,
    message: `Order preview ready. Total ₹${cart.total} for ${cart.item_count} item(s) from ${restRow.name}. ETA ~${eta} min. Confirm with the user, then call place_order with confirmation_id="${confirmationId}".`,
  };
}

export async function placeOrder(user, confirmationId) {
  if (!confirmationId || typeof confirmationId !== 'string') {
    return { ok: false, error: 'CONFIRMATION_REQUIRED', message: 'place_order requires a valid confirmation_id from preview_order. Call preview_order first and get explicit user confirmation.' };
  }
  const preview = await db.prepare(`SELECT * FROM previews WHERE id = ?`).get(confirmationId);
  if (!preview) {
    return { ok: false, error: 'INVALID_CONFIRMATION', message: 'Confirmation id not found. Call preview_order to get a fresh confirmation id.' };
  }
  if (preview.user_id !== user.id) {
    return { ok: false, error: 'FORBIDDEN', message: 'This confirmation does not belong to the current user.' };
  }
  if (preview.consumed) {
    return { ok: false, error: 'CONFIRMATION_USED', message: 'This confirmation has already been used. Create a new preview if you need to place another order.' };
  }
  if (new Date(preview.expires_at).getTime() < Date.now()) {
    return { ok: false, error: 'CONFIRMATION_EXPIRED', message: 'This confirmation has expired. Call preview_order again.' };
  }

  const cart = await viewCart(user);
  if (cart.cart_id !== preview.cart_id) {
    return { ok: false, error: 'CART_CHANGED', message: 'Cart has changed since preview. Call preview_order again.' };
  }
  if (cart.cart_hash !== preview.cart_hash) {
    return { ok: false, error: 'CART_CHANGED', message: 'Cart contents changed since preview. Call preview_order again.' };
  }
  if (cart.items.length === 0) {
    return { ok: false, error: 'CART_EMPTY', message: 'Cart is empty.' };
  }
  // Re-validate guardrails at place time (defense in depth)
  const blocked = cart.items.filter((i) => !i.compatible);
  if (blocked.length > 0) {
    return { ok: false, error: 'GUARDRAIL_BLOCK', message: 'Cart contains items that violate your dietary/allergen constraints.', blocked_items: blocked.map((i) => ({ dish_id: i.dish_id, name: i.name, issues: i.issues })) };
  }
  const closed = cart.items.filter((i) => !i.restaurant_is_open);
  if (closed.length > 0) {
    return { ok: false, error: 'RESTAURANT_CLOSED', message: `${closed[0].restaurant_name} is currently closed.` };
  }

  const restRow = await db.prepare('SELECT * FROM restaurants WHERE id = ?').get(cart.restaurant_ids[0]);
  const maxPrep = Math.max(...cart.items.map((i) => i.prep_minutes));
  const distKm = haversineKm(restRow.lat, restRow.lng, user.lat, user.lng);
  const eta = maxPrep + travelMinutesKm(distKm);

  const orderId = 'ord_' + uuid().replace(/-/g, '').slice(0, 16);
  const address = user.address || `${user.city} (default address)`;

  await db.exec('BEGIN');
  try {
    await db.prepare(`INSERT INTO orders (id, user_id, cart_id, confirmation_id, status, total, delivery_address, delivery_lat, delivery_lng, eta_minutes)
      VALUES (?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?)`).run(orderId, user.id, cart.cart_id, confirmationId, cart.total, address, user.lat, user.lng, eta);
    const insertItem = db.prepare(`INSERT INTO order_items (id, order_id, dish_id, dish_name, restaurant_id, restaurant_name, unit_price, qty)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const it of cart.items) {
      await insertItem.run(uuid(), orderId, it.dish_id, it.name, it.restaurant_id, it.restaurant_name, it.unit_price, it.qty);
    }
    await db.prepare(`INSERT INTO order_events (order_id, status, note) VALUES (?, 'PLACED', 'Order placed')`).run(orderId);
    await db.prepare(`UPDATE previews SET consumed = 1 WHERE id = ?`).run(confirmationId);
    await db.prepare(`UPDATE carts SET status = 'checked_out', updated_at = datetime('now') WHERE id = ?`).run(cart.cart_id);
    await db.exec('COMMIT');
  } catch (e) {
    await db.exec('ROLLBACK');
    throw e;
  }

  return {
    ok: true,
    order_id: orderId,
    status: 'PLACED',
    total: cart.total,
    currency: 'INR',
    eta_minutes: eta,
    restaurant: { id: restRow.id, name: restRow.name },
    delivery_address: address,
    message: `Order ${orderId} placed successfully. Total ₹${cart.total}. ETA ~${eta} min.`,
  };
}

export async function getOrder(user, orderId) {
  const row = await db.prepare(`SELECT * FROM orders WHERE id = ?`).get(orderId);
  if (!row) return { ok: false, error: 'NOT_FOUND', message: `Order ${orderId} not found.` };
  if (row.user_id !== user.id) return { ok: false, error: 'FORBIDDEN', message: 'This order does not belong to you.' };
  const order = await syncOrderStatus(row);
  const items = await db.prepare(`SELECT * FROM order_items WHERE order_id = ?`).all(orderId);
  const events = await db.prepare(`SELECT status, note, at FROM order_events WHERE order_id = ? ORDER BY id`).all(orderId);
  return { ok: true, order: { ...order, items, events } };
}

export async function listOrders(user) {
  const orders = await db.prepare(`SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 20`).all(user.id);
  const out = [];
  for (const o of orders) {
    const synced = await syncOrderStatus(o);
    const items = await db.prepare(`SELECT dish_name, qty, unit_price FROM order_items WHERE order_id = ?`).all(o.id);
    out.push({ ...synced, items });
  }
  return out;
}

export async function cancelOrder(user, orderId) {
  const res = await getOrder(user, orderId);
  if (!res.ok) return res;
  const order = res.order;
  if (['DELIVERED', 'CANCELLED'].includes(order.status)) {
    return { ok: false, error: 'CANNOT_CANCEL', message: `Order ${orderId} is already ${order.status} and cannot be cancelled.` };
  }
  if (['OUT_FOR_DELIVERY'].includes(order.status)) {
    return { ok: false, error: 'TOO_LATE', message: `Order ${orderId} is out for delivery and cannot be cancelled.` };
  }
  await db.prepare(`UPDATE orders SET status='CANCELLED', updated_at=datetime('now') WHERE id=?`).run(orderId);
  await db.prepare(`INSERT INTO order_events (order_id, status, note) VALUES (?, 'CANCELLED', 'Cancelled by user')`).run(orderId);
  return { ok: true, order_id: orderId, status: 'CANCELLED', message: `Order ${orderId} cancelled.` };
}
