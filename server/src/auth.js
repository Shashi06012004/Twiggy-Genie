import crypto from 'node:crypto';
import { v4 as uuid } from 'uuid';
import { db } from './db.js';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64).toString('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(candidate, 'hex'));
  } catch {
    return false;
  }
}

function rowToUser(row) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    city: row.city,
    diet: row.diet,
    allergens: JSON.parse(row.allergens || '[]'),
    default_budget: row.default_budget,
  };
}

export async function createUser(input) {
  const id = uuid();
  const password_hash = hashPassword(input.password);
  const diet = input.diet || 'nonveg';
  const allergens = JSON.stringify(input.allergens || []);
  const city = input.city || 'Bengaluru';
  const cityCoords = {
    Bengaluru: [12.9716, 77.5946],
    Mumbai: [19.076, 72.8777],
    Delhi: [28.6139, 77.209],
    Hyderabad: [17.385, 78.4867],
    Chennai: [13.0827, 80.2707],
    Pune: [18.5204, 73.8567],
  };
  const [dlat, dlng] = cityCoords[city] || cityCoords.Bengaluru;
  await db.prepare(`INSERT INTO users (id,email,password_hash,name,address,lat,lng,city,diet,allergens,default_budget)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
    id,
    input.email.toLowerCase(),
    password_hash,
    input.name || '',
    input.address || `${city} address`,
    input.lat ?? dlat,
    input.lng ?? dlng,
    city,
    diet,
    allergens,
    input.default_budget ?? 500,
  );
  return getUserById(id);
}

export async function getUserById(id) {
  const row = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!row) return null;
  return rowToUser(row);
}

export async function getUserByEmail(email) {
  const row = await db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
  if (!row) return null;
  return { ...rowToUser(row), password_hash: row.password_hash };
}

export async function createToken(userId) {
  const token = 'tg_' + crypto.randomBytes(24).toString('hex');
  await db.prepare('INSERT INTO tokens (token,user_id) VALUES (?,?)').run(token, userId);
  return token;
}

export async function getUserByToken(token) {
  const row = await db.prepare(`SELECT u.* FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.token = ?`).get(token);
  if (!row) return null;
  return rowToUser(row);
}

export async function updateUser(id, patch) {
  const current = await getUserById(id);
  if (!current) return null;
  const next = { ...current, ...patch };
  await db.prepare(`UPDATE users SET name=?,address=?,lat=?,lng=?,city=?,diet=?,allergens=?,default_budget=? WHERE id=?`).run(
    next.name,
    next.address,
    next.lat,
    next.lng,
    next.city,
    next.diet,
    JSON.stringify(next.allergens || []),
    next.default_budget,
    id,
  );
  return getUserById(id);
}

export async function createEvalUser(profile) {
  const email = `eval_${Date.now()}_${Math.random().toString(36).slice(2, 8)}@twiggy.test`;
  const user = await createUser({
    email,
    password: crypto.randomBytes(12).toString('hex'),
    name: 'Eval User',
    city: (profile && profile.city) || 'Bengaluru',
    diet: (profile && profile.diet) || 'nonveg',
    allergens: (profile && profile.allergens) || [],
    default_budget: (profile && profile.budget) ?? 500,
  });
  const token = await createToken(user.id);
  return { user, token };
}
