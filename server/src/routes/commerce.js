import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, safeUser } from './auth.js';
import { updateUser, createEvalUser } from '../auth.js';
import { searchRestaurants, getMenu, addToCart, viewCart, updateCartItem, removeFromCart, clearCart } from '../services/commerce.js';
import { previewOrder, placeOrder, getOrder, listOrders, cancelOrder } from '../services/orders.js';

export const commerceRouter = Router();

// --- REQUIRED CONTRACT: eval token ---
commerceRouter.post('/eval/token', async (req, res) => {
  const body = req.body || {};
  const profile = {
    diet: body.diet,
    allergens: Array.isArray(body.allergens) ? body.allergens : [],
    city: body.city,
    budget: typeof body.budget === 'number' ? body.budget : undefined,
  };
  const allowed = ['veg', 'jain', 'eggetarian', 'nonveg'];
  if (profile.diet && !allowed.includes(profile.diet)) {
    return res.status(400).json({ ok: false, error: `diet must be one of ${allowed.join(', ')}` });
  }
  const { token, user } = await createEvalUser(profile);
  // Return {token, user} - satisfies the required {"token": "..."} contract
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
commerceRouter.patch('/me', requireAuth, async (req, res) => {
  const parsed = profilePatch.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: parsed.error.flatten() });
  const updated = await updateUser(req.user.id, parsed.data);
  res.json({ ok: true, user: updated ? safeUser(updated) : null });
});

// --- Restaurants / menus ---
commerceRouter.get('/restaurants', requireAuth, async (req, res) => {
  const q = req.query;
  const results = await searchRestaurants(req.user, {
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

commerceRouter.get('/restaurants/:id/menu', requireAuth, async (req, res) => {
  try {
    const q = req.query;
    const menu = await getMenu(req.user, req.params.id, {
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
commerceRouter.get('/cart', requireAuth, async (req, res) => {
  res.json({ ok: true, ...(await viewCart(req.user)) });
});

commerceRouter.post('/cart/items', requireAuth, async (req, res) => {
  const { dish_id, qty } = req.body || {};
  if (!dish_id) return res.status(400).json({ ok: false, error: 'dish_id is required' });
  const result = await addToCart(req.user, dish_id, qty ?? 1);
  res.status(result.ok ? 200 : 400).json(result);
});

commerceRouter.patch('/cart/items/:dishId', requireAuth, async (req, res) => {
  const qty = Number(req.body?.qty);
  const result = await updateCartItem(req.user, req.params.dishId, qty);
  res.status(result.ok ? 200 : 400).json(result);
});

commerceRouter.delete('/cart/items/:dishId', requireAuth, async (req, res) => {
  res.json(await removeFromCart(req.user, req.params.dishId));
});

commerceRouter.post('/cart/clear', requireAuth, async (req, res) => {
  res.json(await clearCart(req.user));
});

// --- Preview / place / orders ---
commerceRouter.post('/orders/preview', requireAuth, async (req, res) => {
  const result = await previewOrder(req.user, {
    budget_acknowledged: !!req.body?.budget_acknowledged,
    delivery_address: req.body?.delivery_address,
  });
  res.status(result.ok ? 200 : 400).json(result);
});

commerceRouter.post('/orders/place', requireAuth, async (req, res) => {
  const result = await placeOrder(req.user, req.body?.confirmation_id);
  res.status(result.ok ? 200 : 400).json(result);
});

commerceRouter.get('/orders', requireAuth, async (req, res) => {
  res.json({ ok: true, orders: await listOrders(req.user) });
});

commerceRouter.get('/orders/:id', requireAuth, async (req, res) => {
  const result = await getOrder(req.user, req.params.id);
  res.status(result.ok ? 200 : 404).json(result);
});

commerceRouter.post('/orders/:id/cancel', requireAuth, async (req, res) => {
  const result = await cancelOrder(req.user, req.params.id);
  res.status(result.ok ? 200 : 400).json(result);
});

// SSE order tracking (serverless-safe: polls derived status instead of in-process timers)
commerceRouter.get('/orders/:id/stream', requireAuth, async (req, res) => {
  const initial = await getOrder(req.user, req.params.id);
  if (!initial.ok) return res.status(404).json(initial);

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  const send = (data) => { res.write(`data: ${JSON.stringify(data)}\n\n`); };
  send({ type: 'snapshot', order: initial.order });

  let lastStatus = initial.order.status;
  let ticks = 0;
  const timer = setInterval(async () => {
    try {
      const current = await getOrder(req.user, req.params.id);
      if (current.ok && current.order.status !== lastStatus) {
        const lastEvent = current.order.events[current.order.events.length - 1];
        lastStatus = current.order.status;
        send({ type: 'update', status: lastStatus, note: lastEvent?.note || '', order: current.order });
      }
      ticks++;
      if (lastStatus === 'DELIVERED' || lastStatus === 'CANCELLED' || ticks >= 30) {
        clearInterval(timer);
        res.end();
      }
    } catch {
      clearInterval(timer);
      res.end();
    }
  }, 1000);
  req.on('close', () => { clearInterval(timer); res.end(); });
});
