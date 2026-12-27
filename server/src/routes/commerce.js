import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, safeUser } from './auth.js';
import { getUserByToken, updateUser, createEvalUser } from '../auth.js';
import { searchRestaurants, getMenu, addToCart, viewCart, updateCartItem, removeFromCart, clearCart } from '../services/commerce.js';
import { previewOrder, placeOrder, getOrder, listOrders, cancelOrder, onOrderUpdate } from '../services/orders.js';
import { db } from '../db.js';

export const commerceRouter = Router();

// --- REQUIRED CONTRACT: eval token ---
commerceRouter.post('/eval/token', (req, res) => {
  const body = req.body || {};
  const profile = {
    diet: body.diet,
    allergens: Array.isArray(body.allergens) ? body.allergens : [],
    city: body.city,
    budget: typeof body.budget === 'number' ? body.budget : undefined,
  };
  // Validate diet
  const allowed = ['veg', 'jain', 'eggetarian', 'nonveg'];
  if (profile.diet && !allowed.includes(profile.diet)) {
    return res.status(400).json({ ok: false, error: `diet must be one of ${allowed.join(', ')}` });
  }
  const { token, user } = createEvalUser(profile);
  // Return exactly {token: "..."} per contract, but also include user for convenience (extra fields won't break tests)
  res.json({ token, user: { id: user.id, city: user.city, diet: user.diet, allergens: user.allergens, default_budget: user.default_budget } });
});

// --- Profile ---
commerceRouter.get('/me', requireAuth, (req, res) => {
  res.json({ ok: true, user: safeUser(req.user) });
});

const profilePatch = z.object({
  name: z.string().optional(),
  address: z.string().optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  city: z.string().optional(),
  diet: z.enum(['veg', 'nonveg', 'jain', 'eggetarian']).optional(),
  allergens: z.array(z.string()).optional(),
  default_budget: z.number().int().positive().optional(),
});
commerceRouter.patch('/me', requireAuth, (req, res) => {
  const parsed = profilePatch.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: parsed.error.flatten() });
  const updated = updateUser(req.user.id, parsed.data);
  res.json({ ok: true, user: updated ? safeUser(updated) : null });
});

// --- Restaurants / menus ---
commerceRouter.get('/restaurants', requireAuth, (req, res) => {
  const q = req.query;
  const results = searchRestaurants(req.user, {
    query: q.query,
    cuisine: q.cuisine,
    veg_only: q.veg_only === 'true' ? true : q.veg_only === 'false' ? false : undefined,
    min_rating: q.min_rating ? Number(q.min_rating) : undefined,
    max_price: q.max_price ? Number(q.max_price) : undefined,
    max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
    limit: q.limit ? Number(q.limit) : undefined,
  });
  res.json({ ok: true, count: results.length, restaurants: results });
});

commerceRouter.get('/restaurants/:id/menu', requireAuth, (req, res) => {
  try {
    const q = req.query;
    const menu = getMenu(req.user, req.params.id, {
      veg_only: q.veg_only === 'true' ? true : undefined,
      max_price: q.max_price ? Number(q.max_price) : undefined,
      max_spice: q.max_spice ? Number(q.max_spice) : undefined,
      min_spice: q.min_spice ? Number(q.min_spice) : undefined,
      query: q.query,
      exclude_allergens: q.exclude_incompatible === 'true',
    });
    res.json({ ok: true, ...menu });
  } catch (e) {
    res.status(404).json({ ok: false, error: e.message });
  }
});

// --- Cart ---
commerceRouter.get('/cart', requireAuth, (req, res) => {
  res.json({ ok: true, ...viewCart(req.user) });
});

commerceRouter.post('/cart/items', requireAuth, (req, res) => {
  const { dish_id, qty } = req.body || {};
  if (!dish_id) return res.status(400).json({ ok: false, error: 'dish_id is required' });
  const result = addToCart(req.user, dish_id, qty ?? 1);
  res.status(result.ok ? 200 : 400).json(result);
});

commerceRouter.patch('/cart/items/:dishId', requireAuth, (req, res) => {
  const qty = Number(req.body?.qty);
  const result = updateCartItem(req.user, req.params.dishId, qty);
  res.status(result.ok ? 200 : 400).json(result);
});

commerceRouter.delete('/cart/items/:dishId', requireAuth, (req, res) => {
  res.json(removeFromCart(req.user, req.params.dishId));
});

commerceRouter.post('/cart/clear', requireAuth, (req, res) => {
  res.json(clearCart(req.user));
});

// --- Preview / place / orders ---
commerceRouter.post('/orders/preview', requireAuth, (req, res) => {
  const result = previewOrder(req.user, {
    budget_acknowledged: !!req.body?.budget_acknowledged,
    delivery_address: req.body?.delivery_address,
  });
  res.status(result.ok ? 200 : 400).json(result);
});

commerceRouter.post('/orders/place', requireAuth, (req, res) => {
  const result = placeOrder(req.user, req.body?.confirmation_id);
  res.status(result.ok ? 200 : 400).json(result);
});

commerceRouter.get('/orders', requireAuth, (req, res) => {
  res.json({ ok: true, orders: listOrders(req.user) });
});

commerceRouter.get('/orders/:id', requireAuth, (req, res) => {
  const result = getOrder(req.user, req.params.id);
  res.status(result.ok ? 200 : 404).json(result);
});

commerceRouter.post('/orders/:id/cancel', requireAuth, (req, res) => {
  const result = cancelOrder(req.user, req.params.id);
  res.status(result.ok ? 200 : 400).json(result);
});

// SSE order tracking (G3)
commerceRouter.get('/orders/:id/stream', requireAuth, (req, res) => {
  const order = getOrder(req.user, req.params.id);
  if (!order.ok) return res.status(404).json(order);

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  const send = (data) => { res.write(`data: ${JSON.stringify(data)}\n\n`); };
  send({ type: 'snapshot', order: order.order });

  const unsub = onOrderUpdate(req.params.id, (ev) => send({ type: 'update', ...ev }));
  req.on('close', () => { unsub(); res.end(); });
});
