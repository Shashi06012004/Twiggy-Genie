import { Router } from 'express';
import { z } from 'zod';
import { createUser, getUserByEmail, verifyPassword, createToken, getUserByToken, updateUser, createEvalUser } from '../auth.js';
export const authRouter = Router();

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(4),
  name: z.string().optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  diet: z.enum(['veg', 'nonveg', 'jain', 'eggetarian']).optional(),
  allergens: z.array(z.string()).optional(),
  default_budget: z.number().int().positive().optional(),
});

authRouter.post('/signup', async (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: parsed.error.flatten() });
  const { email, password, ...rest } = parsed.data;
  if (await getUserByEmail(email)) return res.status(409).json({ ok: false, error: 'Email already registered' });
  const user = await createUser({ email, password, ...rest });
  const token = await createToken(user.id);
  res.json({ ok: true, token, user: safeUser(user) });
});

const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });
authRouter.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, error: parsed.error.flatten() });
  const found = await getUserByEmail(parsed.data.email);
  if (!found || !verifyPassword(parsed.data.password, found.password_hash)) {
    return res.status(401).json({ ok: false, error: 'Invalid email or password' });
  }
  const token = await createToken(found.id);
  const { password_hash, ...user } = found;
  res.json({ ok: true, token, user: safeUser(user) });
});

export function safeUser(u) {
  return { id: u.id, email: u.email, name: u.name, address: u.address, lat: u.lat, lng: u.lng, city: u.city, diet: u.diet, allergens: u.allergens, default_budget: u.default_budget };
}

// Middleware
export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : (req.query.token) || null;
  if (!token) return res.status(401).json({ ok: false, error: 'Missing bearer token' });
  const user = await getUserByToken(token);
  if (!user) return res.status(401).json({ ok: false, error: 'Invalid token' });
  req.user = user;
  req.token = token;
  next();
}
