import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import seedRestaurants from '../../data/restaurants.json' with { type: 'json' };
import seedDishes from '../../data/dishes.json' with { type: 'json' };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.DB_PATH || path.resolve(__dirname, '../twiggy.db');

const SCHEMA = `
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
`;

const remoteUrl = process.env.TURSO_DATABASE_URL || process.env.DATABASE_URL;
const useRemote = !!remoteUrl;
let createClient;
if (useRemote) {
  ({ createClient } = await import('@libsql/client/web'));
}

function createLocalDb() {
  const local = new DatabaseSync(dbPath);
  local.exec('PRAGMA journal_mode = WAL;');
  local.exec('PRAGMA foreign_keys = ON;');
  return {
    mode: 'sqlite',
    prepare(sql) {
      const stmt = local.prepare(sql);
      return {
        get: (...args) => stmt.get(...args),
        all: (...args) => stmt.all(...args),
        run: (...args) => stmt.run(...args),
      };
    },
    exec(sql) {
      return local.exec(sql);
    },
  };
}

function createRemoteDb() {
  const url = /^(libsql|https?|file):/.test(remoteUrl) ? remoteUrl : `libsql://${remoteUrl}`;
  const authToken = process.env.TURSO_AUTH_TOKEN || undefined;
  const client = createClient({ url, authToken });

  function argsOf(values) {
    if (values.length === 1 && Array.isArray(values[0])) return values[0];
    return values;
  }
  return {
    mode: 'turso',
    prepare(sql) {
      return {
        get: async (...values) => (await client.execute({ sql, args: argsOf(values) })).rows[0],
        all: async (...values) => (await client.execute({ sql, args: argsOf(values) })).rows,
        run: async (...values) => client.execute({ sql, args: argsOf(values) }),
      };
    },
    async exec(sql) {
      // Transaction boundaries are no-ops on remote single-statement calls.
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)\b/i.test(sql)) return;
      return client.executeMultiple(sql);
    },
  };
}

export const db = useRemote ? createRemoteDb() : createLocalDb();

export async function initDb() {
  await db.exec(SCHEMA);
  const row = await db.prepare('SELECT COUNT(*) as c FROM restaurants').get();
  if (row && Number(row.c) > 0) return;

  const insertR = db.prepare(`INSERT INTO restaurants
    (id,name,city,cuisine,description,lat,lng,rating,open_hours,is_open,price_band)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  const insertD = db.prepare(`INSERT INTO dishes
    (id,restaurant_id,name,veg_type,jain_friendly,spice_level,allergens,price,prep_minutes,rating)
    VALUES (?,?,?,?,?,?,?,?,?,?)`);

  try {
    await db.exec('BEGIN');
    for (const r of seedRestaurants) {
      await insertR.run(r.id, r.name, r.city, r.cuisine, r.description || '', r.lat, r.lng,
        r.rating, r.open_hours || '', r.is_open ? 1 : 0, r.price_band ?? 2);
    }
    for (const d of seedDishes) {
      await insertD.run(d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly ? 1 : 0,
        d.spice_level ?? 1, JSON.stringify(d.allergens || []), d.price, d.prep_minutes, d.rating ?? 4.0);
    }
    await db.exec('COMMIT');
    console.log(`[db:${db.mode}] seeded ${seedRestaurants.length} restaurants, ${seedDishes.length} dishes`);
  } catch (e) {
    await db.exec('ROLLBACK');
    // Concurrent cold starts may both attempt the initial seed; ignore duplicate-key races.
    if (useRemote && /UNIQUE|PRIMARY|constraint/i.test(String(e.message))) return;
    throw e;
  }
}
