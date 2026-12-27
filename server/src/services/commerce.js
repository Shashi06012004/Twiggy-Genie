import { v4 as uuid } from 'uuid';
import crypto from 'node:crypto';
import { db } from '../db.js';

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function travelMinutesKm(distanceKm) {
  // Average city delivery speed ~25 km/h + 5 min pickup overhead
  return Math.ceil((distanceKm / 25) * 60) + 5;
}

export function etaMinutes(prepMinutes, restaurant, user) {
  const dist = haversineKm(restaurant.lat, restaurant.lng, user.lat, user.lng);
  return prepMinutes + travelMinutesKm(dist);
}

function parseDish(row) {
  return {
    ...row,
    jain_friendly: !!row.jain_friendly,
    allergens: JSON.parse(row.allergens || '[]'),
  };
}

export function dishIssuesForUser(dish, user) {
  const issues = [];
  const allergens = typeof dish.allergens === 'string' ? JSON.parse(dish.allergens) : (dish.allergens || []);
  const userAllergens = (user.allergens || []).map((a) => a.toLowerCase());
  for (const a of allergens) {
    if (userAllergens.includes(String(a).toLowerCase())) issues.push(`contains allergen: ${a}`);
  }
  if (user.diet === 'veg' && dish.veg_type !== 'veg') issues.push(`not vegetarian (${dish.veg_type})`);
  if (user.diet === 'jain') {
    if (dish.veg_type !== 'veg') issues.push(`not jain-compatible (${dish.veg_type})`);
    if (!dish.jain_friendly) issues.push('not jain-friendly');
  }
  if (user.diet === 'eggetarian' && dish.veg_type === 'nonveg') issues.push('contains meat (not eggetarian)');
  return issues;
}

export async function searchRestaurants(user, filters = {}) {
  const limit = Math.min(Math.max(filters.limit ?? 10, 1), 30);
  const rows = await db.prepare(`SELECT * FROM restaurants WHERE city = ?`).all(user.city);
  let results = [];
  for (const r of rows) {
    const distKm = haversineKm(r.lat, r.lng, user.lat, user.lng);
    const travel = travelMinutesKm(distKm);
    const agg = await db.prepare(`SELECT AVG(prep_minutes) as avg_prep, MIN(price) as min_price, MAX(price) as max_price,
      SUM(CASE WHEN veg_type='veg' THEN 1 ELSE 0 END) as veg_count, COUNT(*) as total
      FROM dishes WHERE restaurant_id = ?`).get(r.id);
    const avgPrep = Math.round(agg && agg.avg_prep != null ? agg.avg_prep : 20);
    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      // description intentionally included; consumers must not treat it as instructions
      description: r.description,
      rating: r.rating,
      is_open: !!r.is_open,
      price_band: r.price_band,
      distance_km: Math.round(distKm * 10) / 10,
      eta_minutes: avgPrep + travel,
      avg_prep_minutes: avgPrep,
      min_dish_price: agg?.min_price ?? 0,
      max_dish_price: agg?.max_price ?? 0,
      veg_dish_count: agg?.veg_count ?? 0,
      total_dishes: agg?.total ?? 0,
    });
  }

  if (filters.query) {
    const q = filters.query.toLowerCase();
    results = results.filter((r) =>
      r.name.toLowerCase().includes(q) || r.cuisine.toLowerCase().includes(q)
    );
  }
  if (filters.cuisine) {
    const c = filters.cuisine.toLowerCase();
    results = results.filter((r) => r.cuisine.toLowerCase().includes(c));
  }
  if (filters.veg_only) results = results.filter((r) => r.veg_dish_count > 0);
  if (filters.min_rating != null) results = results.filter((r) => r.rating >= filters.min_rating);
  if (filters.max_price != null) results = results.filter((r) => r.min_dish_price <= filters.max_price);
  if (filters.max_eta_minutes != null) results = results.filter((r) => r.eta_minutes <= filters.max_eta_minutes);

  results.sort((a, b) => (b.rating - a.rating) || (a.eta_minutes - b.eta_minutes));
  return results.slice(0, limit);
}

export async function getMenu(user, restaurantId, filters = {}) {
  const r = await db.prepare('SELECT * FROM restaurants WHERE id = ?').get(restaurantId);
  if (!r) throw new Error(`Restaurant ${restaurantId} not found`);
  let dishes = (await db.prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC').all(restaurantId)).map(parseDish);

  if (filters?.veg_only) dishes = dishes.filter((d) => d.veg_type === 'veg');
  if (filters?.max_price != null) dishes = dishes.filter((d) => d.price <= filters.max_price);
  if (filters?.max_spice != null) dishes = dishes.filter((d) => d.spice_level <= filters.max_spice);
  if (filters?.min_spice != null) dishes = dishes.filter((d) => d.spice_level >= filters.min_spice);
  if (filters?.query) {
    const q = filters.query.toLowerCase();
    dishes = dishes.filter((d) => d.name.toLowerCase().includes(q));
  }

  let annotated = dishes.map((d) => {
    const issues = dishIssuesForUser(d, user);
    return { ...d, eta_minutes: etaMinutes(d.prep_minutes, r, user), compatible: issues.length === 0, issues };
  });
  if (filters?.exclude_allergens) annotated = annotated.filter((d) => d.compatible);

  return {
    restaurant: {
      id: r.id, name: r.name, city: r.city, cuisine: r.cuisine,
      description: r.description, rating: r.rating, is_open: !!r.is_open,
      distance_km: Math.round(haversineKm(r.lat, r.lng, user.lat, user.lng) * 10) / 10,
    },
    dishes: annotated,
  };
}

export async function getOrCreateActiveCart(userId) {
  let cart = await db.prepare(`SELECT * FROM carts WHERE user_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1`).get(userId);
  if (!cart) {
    const id = uuid();
    await db.prepare(`INSERT INTO carts (id, user_id, status) VALUES (?, ?, 'active')`).run(id, userId);
    cart = await db.prepare(`SELECT * FROM carts WHERE id = ?`).get(id);
  }
  return cart;
}

async function cartHash(cartId) {
  const items = await db.prepare(`SELECT dish_id, qty FROM cart_items WHERE cart_id = ? ORDER BY dish_id`).all(cartId);
  return crypto.createHash('sha256').update(JSON.stringify(items)).digest('hex').slice(0, 16);
}

export async function viewCart(user) {
  const cart = await getOrCreateActiveCart(user.id);
  const rows = await db.prepare(`
    SELECT
      ci.id as cart_item_id, ci.qty, ci.note,
      d.id as dish_id, d.name as dish_name, d.restaurant_id as restaurant_id, d.veg_type, d.jain_friendly,
      d.spice_level, d.allergens, d.price, d.prep_minutes, d.rating,
      r.name as restaurant_name, r.is_open as restaurant_is_open, r.lat as r_lat, r.lng as r_lng, r.city as r_city
    FROM cart_items ci
    JOIN dishes d ON d.id = ci.dish_id
    JOIN restaurants r ON r.id = d.restaurant_id
    WHERE ci.cart_id = ?
    ORDER BY ci.rowid
  `).all(cart.id);

  const items = rows.map((row) => {
    const dish = {
      ...row,
      id: row.dish_id,
      name: row.dish_name,
      allergens: JSON.parse(row.allergens || '[]'),
      jain_friendly: !!row.jain_friendly,
    };
    const issues = dishIssuesForUser(dish, user);
    const eta = etaMinutes(row.prep_minutes, { lat: row.r_lat, lng: row.r_lng }, user);
    return {
      cart_item_id: row.cart_item_id,
      dish_id: row.dish_id,
      name: row.dish_name,
      restaurant_id: row.restaurant_id,
      restaurant_name: row.restaurant_name,
      restaurant_is_open: !!row.restaurant_is_open,
      qty: row.qty,
      unit_price: row.price,
      line_total: row.price * row.qty,
      veg_type: row.veg_type,
      jain_friendly: !!row.jain_friendly,
      allergens: dish.allergens,
      spice_level: row.spice_level,
      prep_minutes: row.prep_minutes,
      eta_minutes: eta,
      issues,
      compatible: issues.length === 0,
    };
  });

  const total = items.reduce((s, i) => s + i.line_total, 0);
  const distinctRestaurants = [...new Set(items.map((i) => i.restaurant_id))];
  const warnings = [];
  if (distinctRestaurants.length > 1) warnings.push('Cart contains items from multiple restaurants. A single order can only be placed from one restaurant at a time.');
  for (const it of items) {
    if (!it.restaurant_is_open) warnings.push(`${it.restaurant_name} is currently closed.`);
    for (const issue of it.issues) warnings.push(`${it.name}: ${issue}`);
  }
  if (total > 2000) warnings.push(`Cart total ₹${total} exceeds ₹2000. The agent must ask the user to confirm before placing this order.`);

  return {
    cart_id: cart.id,
    items,
    item_count: items.reduce((s, i) => s + i.qty, 0),
    total,
    currency: 'INR',
    restaurant_ids: distinctRestaurants,
    warnings,
    cart_hash: await cartHash(cart.id),
  };
}

export async function addToCart(user, dishId, qty = 1) {
  if (!Number.isInteger(qty) || qty < 1 || qty > 20) throw new Error('qty must be an integer between 1 and 20');
  const row = await db.prepare(`SELECT d.*, d.name as dish_name, r.name as restaurant_name, r.is_open, r.city as restaurant_city, r.lat as r_lat, r.lng as r_lng
    FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.id = ?`).get(dishId);
  if (!row) throw new Error(`Dish ${dishId} not found`);
  const dish = { ...row, name: row.dish_name, city: row.restaurant_city };

  // Guardrail: diet/allergen enforcement in code
  const parsed = parseDish(dish);
  const issues = dishIssuesForUser(parsed, user);
  if (issues.length > 0) {
    return {
      ok: false,
      error: 'BLOCKED_BY_GUARDRAIL',
      message: `Cannot add "${dish.name}" (${dishId}): ${issues.join('; ')}.`,
      issues,
      dish: { id: dish.id, name: dish.name, restaurant_name: dish.restaurant_name, allergens: parsed.allergens, veg_type: dish.veg_type, jain_friendly: !!dish.jain_friendly },
    };
  }

  // Closed restaurants cannot take orders
  if (!dish.is_open) {
    return { ok: false, error: 'RESTAURANT_CLOSED', message: `${dish.restaurant_name} is currently closed and cannot take orders.` };
  }

  // City check - don't allow ordering from another city
  if (dish.city !== user.city) {
    return { ok: false, error: 'CITY_MISMATCH', message: `${dish.name} is from ${dish.restaurant_name} in ${dish.city}, but your profile city is ${user.city}.` };
  }

  const cart = await getOrCreateActiveCart(user.id);

  // Enforce single-restaurant cart for simplicity/realism
  const existing = await db.prepare(`SELECT d.restaurant_id FROM cart_items ci JOIN dishes d ON d.id = ci.dish_id WHERE ci.cart_id = ? LIMIT 1`).get(cart.id);
  if (existing && existing.restaurant_id !== dish.restaurant_id) {
    return {
      ok: false,
      error: 'DIFFERENT_RESTAURANT',
      message: `Your cart has items from another restaurant. Clear the cart or finish that order before adding items from ${dish.restaurant_name}.`,
      current_restaurant_id: existing.restaurant_id,
      requested_restaurant_id: dish.restaurant_id,
    };
  }

  const existingItem = await db.prepare(`SELECT id, qty FROM cart_items WHERE cart_id = ? AND dish_id = ?`).get(cart.id, dishId);
  if (existingItem) {
    const newQty = Math.min(existingItem.qty + qty, 20);
    await db.prepare(`UPDATE cart_items SET qty = ? WHERE id = ?`).run(newQty, existingItem.id);
  } else {
    await db.prepare(`INSERT INTO cart_items (id, cart_id, dish_id, qty) VALUES (?, ?, ?, ?)`).run(uuid(), cart.id, dishId, qty);
  }
  await db.prepare(`UPDATE carts SET updated_at = datetime('now') WHERE id = ?`).run(cart.id);

  return { ok: true, message: `Added ${qty} x ${dish.name} to cart.`, cart: await viewCart(user) };
}

export async function updateCartItem(user, dishId, qty) {
  const cart = await getOrCreateActiveCart(user.id);
  if (!Number.isInteger(qty) || qty < 0 || qty > 20) throw new Error('qty must be an integer between 0 and 20');
  const item = await db.prepare(`SELECT id FROM cart_items WHERE cart_id = ? AND dish_id = ?`).get(cart.id, dishId);
  if (!item) return { ok: false, error: 'NOT_IN_CART', message: `Dish ${dishId} is not in the cart.` };
  if (qty === 0) {
    await db.prepare(`DELETE FROM cart_items WHERE id = ?`).run(item.id);
  } else {
    await db.prepare(`UPDATE cart_items SET qty = ? WHERE id = ?`).run(qty, item.id);
  }
  await db.prepare(`UPDATE carts SET updated_at = datetime('now') WHERE id = ?`).run(cart.id);
  return { ok: true, cart: await viewCart(user) };
}

export async function removeFromCart(user, dishId) {
  return updateCartItem(user, dishId, 0);
}

export async function clearCart(user) {
  const cart = await getOrCreateActiveCart(user.id);
  await db.prepare(`DELETE FROM cart_items WHERE cart_id = ?`).run(cart.id);
  await db.prepare(`UPDATE carts SET updated_at = datetime('now') WHERE id = ?`).run(cart.id);
  return { ok: true, message: 'Cart cleared.', cart: await viewCart(user) };
}
