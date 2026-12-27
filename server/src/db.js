import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../../data');
const dbPath = process.env.DB_PATH || path.resolve(__dirname, '../twiggy.db');

export const db = new DatabaseSync(dbPath);

export function initDb() {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      lat REAL NOT NULL DEFAULT 12.9716,
      lng REAL NOT NULL DEFAULT 77.5946,
      city TEXT NOT NULL DEFAULT 'Bengaluru',
      diet TEXT NOT NULL DEFAULT 'nonveg',
      allergens TEXT NOT NULL DEFAULT '[]',
      default_budget INTEGER NOT NULL DEFAULT 500,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tokens (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS restaurants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      cuisine TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      rating REAL NOT NULL,
      open_hours TEXT NOT NULL DEFAULT '',
      is_open INTEGER NOT NULL DEFAULT 1,
      price_band INTEGER NOT NULL DEFAULT 2
    );

    CREATE TABLE IF NOT EXISTS dishes (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
      name TEXT NOT NULL,
      veg_type TEXT NOT NULL,
      jain_friendly INTEGER NOT NULL DEFAULT 0,
      spice_level INTEGER NOT NULL DEFAULT 1,
      allergens TEXT NOT NULL DEFAULT '[]',
      price INTEGER NOT NULL,
      prep_minutes INTEGER NOT NULL,
      rating REAL NOT NULL DEFAULT 4.0
    );

    CREATE TABLE IF NOT EXISTS carts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS cart_items (
      id TEXT PRIMARY KEY,
      cart_id TEXT NOT NULL REFERENCES carts(id),
      dish_id TEXT NOT NULL REFERENCES dishes(id),
      qty INTEGER NOT NULL DEFAULT 1,
      note TEXT NOT NULL DEFAULT '',
      UNIQUE(cart_id, dish_id)
    );

    CREATE TABLE IF NOT EXISTS previews (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      cart_id TEXT NOT NULL REFERENCES carts(id),
      cart_hash TEXT NOT NULL,
      total INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      expires_at TEXT NOT NULL,
      consumed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      cart_id TEXT NOT NULL,
      confirmation_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PLACED',
      total INTEGER NOT NULL,
      delivery_address TEXT NOT NULL DEFAULT '',
      delivery_lat REAL,
      delivery_lng REAL,
      eta_minutes INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id),
      dish_id TEXT NOT NULL,
      dish_name TEXT NOT NULL,
      restaurant_id TEXT NOT NULL,
      restaurant_name TEXT NOT NULL,
      unit_price INTEGER NOT NULL,
      qty INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS order_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL REFERENCES orders(id),
      status TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  seedIfNeeded();
}

function seedIfNeeded() {
  const row = db.prepare('SELECT COUNT(*) as c FROM restaurants').get();
  if (row.c > 0) return;

  const restaurants = JSON.parse(fs.readFileSync(path.join(dataDir, 'restaurants.json'), 'utf-8'));
  const dishes = JSON.parse(fs.readFileSync(path.join(dataDir, 'dishes.json'), 'utf-8'));

  const insertR = db.prepare(`INSERT INTO restaurants (id,name,city,cuisine,description,lat,lng,rating,open_hours,is_open,price_band)
    VALUES (@id,@name,@city,@cuisine,@description,@lat,@lng,@rating,@open_hours,@is_open,@price_band)`);
  const insertD = db.prepare(`INSERT INTO dishes (id,restaurant_id,name,veg_type,jain_friendly,spice_level,allergens,price,prep_minutes,rating)
    VALUES (@id,@restaurant_id,@name,@veg_type,@jain_friendly,@spice_level,@allergens,@price,@prep_minutes,@rating)`);

  db.exec('BEGIN');
  try {
    for (const r of restaurants) {
      insertR.run({ ...r, is_open: r.is_open ? 1 : 0 });
    }
    for (const d of dishes) {
      insertD.run({ ...d, jain_friendly: d.jain_friendly ? 1 : 0, allergens: JSON.stringify(d.allergens || []) });
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  console.log(`[db] seeded ${restaurants.length} restaurants, ${dishes.length} dishes`);
}
