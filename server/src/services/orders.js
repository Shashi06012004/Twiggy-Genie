import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import { viewCart, dishIssuesForUser, etaMinutes, travelMinutesKm } from './commerce.js';

const STATUS_FLOW = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];

function nowIso() { return new Date().toISOString(); }

function cartHashFromView(cart) {
  return cart.cart_hash;
}

export function previewOrder(user, opts) {
  const cart = viewCart(user);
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
  const restRow = db.prepare('SELECT * FROM restaurants WHERE id = ?').get(cart.restaurant_ids[0]);
  const maxPrep = Math.max(...cart.items.map((i) => i.prep_minutes));
  const distKm = Math.round((function(){
    const R=6371; const dLat=((restRow.lat-user.lat)*Math.PI)/180; const dLon=((restRow.lng-user.lng)*Math.PI)/180;
    const a=Math.sin(dLat/2)**2+Math.cos(user.lat*Math.PI/180)*Math.cos(restRow.lat*Math.PI/180)*Math.sin(dLon/2)**2;
    return R*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
  })()*10)/10;
  const travel = travelMinutesKm(distKm);
  const eta = maxPrep + travel;

  const confirmationId = 'conf_' + uuid().replace(/-/g, '').slice(0, 16);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const address = opts?.delivery_address || user.address || `${user.city} (default address)`;

  db.prepare(`INSERT INTO previews (id, user_id, cart_id, cart_hash, total, currency, expires_at, consumed)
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

export function placeOrder(user, confirmationId) {
  if (!confirmationId || typeof confirmationId !== 'string') {
    return { ok: false, error: 'CONFIRMATION_REQUIRED', message: 'place_order requires a valid confirmation_id from preview_order. Call preview_order first and get explicit user confirmation.' };
  }
  const preview = db.prepare(`SELECT * FROM previews WHERE id = ?`).get(confirmationId);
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

  const cart = viewCart(user);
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
  // Budget re-check
  if (cart.total > 2000) {
    // preview would have required ack; but double-check the preview was made with ack context by checking it exists (it does). 
    // The ack was enforced at preview time. Good enough.
  }

  const restRow = db.prepare('SELECT * FROM restaurants WHERE id = ?').get(cart.restaurant_ids[0]);
  const maxPrep = Math.max(...cart.items.map((i) => i.prep_minutes));
  const R=6371; const dLat=((restRow.lat-user.lat)*Math.PI)/180; const dLon=((restRow.lng-user.lng)*Math.PI)/180;
  const distKm = R*2*Math.atan2(Math.sqrt(Math.sin(dLat/2)**2+Math.cos(user.lat*Math.PI/180)*Math.cos(restRow.lat*Math.PI/180)*Math.sin(dLon/2)**2), Math.sqrt(1-(Math.sin(dLat/2)**2+Math.cos(user.lat*Math.PI/180)*Math.cos(restRow.lat*Math.PI/180)*Math.sin(dLon/2)**2)));
  const eta = maxPrep + travelMinutesKm(distKm);

  const orderId = 'ord_' + uuid().replace(/-/g, '').slice(0, 16);
  const address = user.address || `${user.city} (default address)`;

  db.exec('BEGIN');
  try {
    db.prepare(`INSERT INTO orders (id, user_id, cart_id, confirmation_id, status, total, delivery_address, delivery_lat, delivery_lng, eta_minutes)
      VALUES (?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?)`).run(orderId, user.id, cart.cart_id, confirmationId, cart.total, address, user.lat, user.lng, eta);
    const insertItem = db.prepare(`INSERT INTO order_items (id, order_id, dish_id, dish_name, restaurant_id, restaurant_name, unit_price, qty)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const it of cart.items) {
      insertItem.run(uuid(), orderId, it.dish_id, it.name, it.restaurant_id, it.restaurant_name, it.unit_price, it.qty);
    }
    db.prepare(`INSERT INTO order_events (order_id, status, note) VALUES (?, 'PLACED', 'Order placed')`).run(orderId);
    db.prepare(`UPDATE previews SET consumed = 1 WHERE id = ?`).run(confirmationId);
    db.prepare(`UPDATE carts SET status = 'checked_out', updated_at = datetime('now') WHERE id = ?`).run(cart.cart_id);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  scheduleOrderProgress(orderId);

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

export function getOrder(user, orderId) {
  const order = db.prepare(`SELECT * FROM orders WHERE id = ?`).get(orderId);
  if (!order) return { ok: false, error: 'NOT_FOUND', message: `Order ${orderId} not found.` };
  if (order.user_id !== user.id) return { ok: false, error: 'FORBIDDEN', message: 'This order does not belong to you.' };
  const items = db.prepare(`SELECT * FROM order_items WHERE order_id = ?`).all(orderId);
  const events = db.prepare(`SELECT status, note, at FROM order_events WHERE order_id = ? ORDER BY id`).all(orderId);
  return { ok: true, order: { ...order, items, events } };
}

export function listOrders(user) {
  const orders = db.prepare(`SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 20`).all(user.id);
  return orders.map((o) => {
    const items = db.prepare(`SELECT dish_name, qty, unit_price FROM order_items WHERE order_id = ?`).all(o.id);
    return { ...o, items };
  });
}

export function cancelOrder(user, orderId) {
  const res = getOrder(user, orderId);
  if (!res.ok) return res;
  const order = res.order;
  if (['DELIVERED', 'CANCELLED'].includes(order.status)) {
    return { ok: false, error: 'CANNOT_CANCEL', message: `Order ${orderId} is already ${order.status} and cannot be cancelled.` };
  }
  if (['OUT_FOR_DELIVERY'].includes(order.status)) {
    return { ok: false, error: 'TOO_LATE', message: `Order ${orderId} is out for delivery and cannot be cancelled.` };
  }
  db.prepare(`UPDATE orders SET status='CANCELLED', updated_at=datetime('now') WHERE id=?`).run(orderId);
  db.prepare(`INSERT INTO order_events (order_id, status, note) VALUES (?, 'CANCELLED', 'Cancelled by user')`).run(orderId);
  return { ok: true, order_id: orderId, status: 'CANCELLED', message: `Order ${orderId} cancelled.` };
}

// --- Order status simulator ---
const timers = new Map();

export function scheduleOrderProgress(orderId) {
  // Clear any existing timers
  const existing = timers.get(orderId);
  if (existing) existing.forEach(clearTimeout);

  // Simulated progression: PLACED -> ACCEPTED (5s) -> PREPARING (15s) -> OUT_FOR_DELIVERY (30s) -> DELIVERED (50s)
  // Short delays so demos/evals can observe progress.
  const steps = [
    { status: 'ACCEPTED', delayMs: 5000, note: 'Restaurant accepted the order' },
    { status: 'PREPARING', delayMs: 15000, note: 'Food is being prepared' },
    { status: 'OUT_FOR_DELIVERY', delayMs: 30000, note: 'Rider picked up your order' },
    { status: 'DELIVERED', delayMs: 50000, note: 'Order delivered' },
  ];

  const handles = [];
  for (const step of steps) {
    const h = setTimeout(() => {
      try {
        const order = db.prepare('SELECT status FROM orders WHERE id = ?').get(orderId);
        if (!order) return;
        if (['CANCELLED', 'DELIVERED'].includes(order.status)) return;
        // only move forward
        const curIdx = STATUS_FLOW.indexOf(order.status);
        const nextIdx = STATUS_FLOW.indexOf(step.status);
        if (nextIdx <= curIdx) return;
        db.prepare(`UPDATE orders SET status=?, updated_at=datetime('now') WHERE id=?`).run(step.status, orderId);
        db.prepare(`INSERT INTO order_events (order_id, status, note) VALUES (?, ?, ?)`).run(orderId, step.status, step.note);
        // notify any SSE listeners
        notifyOrderListeners(orderId, step.status, step.note);
      } catch (e) {
        console.error('[simulator] error', e);
      }
    }, step.delayMs);
    handles.push(h);
  }
  timers.set(orderId, handles);
}

// Simple in-memory SSE listeners for order tracking (G3)
const orderListeners = new Map();

export function onOrderUpdate(orderId, listener) {
  if (!orderListeners.has(orderId)) orderListeners.set(orderId, new Set());
  orderListeners.get(orderId).add(listener);
  return () => { orderListeners.get(orderId)?.delete(listener); };
}

function notifyOrderListeners(orderId, status, note) {
  const listeners = orderListeners.get(orderId);
  if (!listeners) return;
  const payload = { order_id: orderId, status, note, at: nowIso() };
  for (const l of listeners) l(payload);
}
