/**
 * XYPERA STORAGE LAYER
 * --------------------
 * Keeps current stock AND a permanent transaction log (audit trail + history).
 *
 * Uses SQLite (built into Node 22+) when available — a real database in a single
 * file, crash-safe, queryable. Falls back to an append-only JSONL log on older
 * Node so it runs on ANY machine with zero native compilation.
 *
 * Either way the rest of the app sees the same API:
 *   store.find(sku, batch)         -> row | undefined
 *   store.applyScan(r, dir, n, reader) -> writes stock + logs transaction
 *   store.snapshot()               -> [{code,batch,open,sold,close}, ...]
 *   store.transactions(limit)      -> recent transactions, newest first
 *   store.dailySales(days)         -> [{day, out, in}] for the history chart
 *   store.reset(seedRows)          -> restore stock to seed (demo)
 */
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const SEED_FILE = path.join(DATA_DIR, 'inventory.seed.json');
const JSON_FILE = path.join(DATA_DIR, 'inventory.json');
const DB_FILE   = path.join(DATA_DIR, 'xypera.db');
const TX_FILE   = path.join(DATA_DIR, 'transactions.jsonl');

// keep a pristine seed for demo resets
if (!fs.existsSync(SEED_FILE) && fs.existsSync(JSON_FILE)) fs.copyFileSync(JSON_FILE, SEED_FILE);

let sqlite = null;
try {
  const orig = process.emitWarning;
  process.emitWarning = (w, ...a) => { if (String(w).includes('SQLite')) return; return orig.call(process, w, ...a); };
  sqlite = require('node:sqlite');
} catch (_) { sqlite = null; }

/* ============================================================
   SQLITE BACKEND (Node 22+)
   ============================================================ */
function makeSqliteStore() {
  const { DatabaseSync } = sqlite;
  const db = new DatabaseSync(DB_FILE);
  db.exec(`
    CREATE TABLE IF NOT EXISTS inventory (
      code TEXT, batch TEXT, cat TEXT, desc TEXT, mrp REAL, mfg TEXT, exp TEXT,
      open INTEGER, sold INTEGER, close INTEGER, dmg INTEGER, ret INTEGER,
      disc REAL, notes TEXT,
      PRIMARY KEY (code, batch)
    );
    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER, sku TEXT, batch TEXT, dir TEXT, qty INTEGER,
      reader TEXT, on_hand INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_tx_ts ON transactions(ts);
  `);

  // seed inventory once
  const count = db.prepare('SELECT COUNT(*) c FROM inventory').get().c;
  if (count === 0) {
    const rows = JSON.parse(fs.readFileSync(JSON_FILE, 'utf8'));
    const ins = db.prepare(`INSERT INTO inventory
      (code,batch,cat,desc,mrp,mfg,exp,open,sold,close,dmg,ret,disc,notes)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const r of rows)
      ins.run(r.code, r.batch, r.cat, r.desc, r.mrp, r.mfg, r.exp,
              r.open, r.sold, r.close, r.dmg|0, r.ret|0, r.disc|0, r.notes||'');
    console.log('[store] SQLite seeded with', rows.length, 'batches');
  }

  const qFind  = db.prepare('SELECT * FROM inventory WHERE code=? AND batch=?');
  const qFindS = db.prepare('SELECT * FROM inventory WHERE code=? LIMIT 1');
  const qUpd   = db.prepare('UPDATE inventory SET open=?, sold=?, close=? WHERE code=? AND batch=?');
  const qTx    = db.prepare('INSERT INTO transactions (ts,sku,batch,dir,qty,reader,on_hand) VALUES (?,?,?,?,?,?,?)');
  const qSnap  = db.prepare('SELECT code,batch,open,sold,close FROM inventory');
  const qAll   = db.prepare('SELECT * FROM inventory');
  const qRecent= db.prepare('SELECT * FROM transactions ORDER BY id DESC LIMIT ?');
  const qInsert= db.prepare(`INSERT INTO inventory
      (code,batch,cat,desc,mrp,mfg,exp,open,sold,close,dmg,ret,disc,notes)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const qEdit  = db.prepare(`UPDATE inventory SET cat=?,desc=?,mrp=?,mfg=?,exp=?,open=?,sold=?,close=?,disc=?,notes=?
      WHERE code=? AND batch=?`);
  const qDelete= db.prepare('DELETE FROM inventory WHERE code=? AND batch=?');

  return {
    backend: 'SQLite (data/xypera.db)',
    find: (sku, batch) => (batch ? qFind.get(String(sku), String(batch)) : null) || qFindS.get(String(sku)),
    all: () => qAll.all(),
    applyScan(r, dir, n, reader) {
      if (dir === 'IN') { r.open += n; r.close += n; }
      else { r.sold += n; r.close = Math.max(0, r.close - n); }
      qUpd.run(r.open, r.sold, r.close, r.code, r.batch);
      qTx.run(Date.now(), r.code, r.batch, dir, n, reader || 'dock-01', r.close);
      return r.close;
    },
    addItem(r) {
      if (qFind.get(String(r.code), String(r.batch))) return { ok: false, error: 'A batch with this SKU + batch already exists' };
      qInsert.run(r.code, r.batch, r.cat||'', r.desc||'', r.mrp||0, r.mfg||'', r.exp||'',
        r.open|0, r.sold|0, r.close|0, r.dmg|0, r.ret|0, r.disc|0, r.notes||'');
      return { ok: true, item: qFind.get(String(r.code), String(r.batch)) };
    },
    editItem(code, batch, r) {
      const cur = qFind.get(String(code), String(batch));
      if (!cur) return { ok: false, error: 'Item not found' };
      qEdit.run(r.cat??cur.cat, r.desc??cur.desc, r.mrp??cur.mrp, r.mfg??cur.mfg, r.exp??cur.exp,
        r.open??cur.open, r.sold??cur.sold, r.close??cur.close, r.disc??cur.disc, r.notes??cur.notes,
        String(code), String(batch));
      return { ok: true, item: qFind.get(String(code), String(batch)) };
    },
    deleteItem(code, batch) {
      if (!qFind.get(String(code), String(batch))) return { ok: false, error: 'Item not found' };
      qDelete.run(String(code), String(batch));
      return { ok: true };
    },
    replaceAll(rows) {
      db.exec('DELETE FROM inventory');
      for (const r of rows)
        qInsert.run(r.code, r.batch, r.cat||'', r.desc||'', r.mrp||0, r.mfg||'', r.exp||'',
          r.open|0, r.sold|0, r.close|0, r.dmg|0, r.ret|0, r.disc|0, r.notes||'');
      return { ok: true, count: rows.length };
    },
    snapshot: () => qSnap.all(),
    transactions: (limit = 200) => qRecent.all(limit),
    dailySales(days = 14) {
      const since = Date.now() - days * 86400000;
      const rows = db.prepare(
        `SELECT ts, dir, qty FROM transactions WHERE ts >= ?`).all(since);
      const byDay = {};
      for (const t of rows) {
        const d = new Date(t.ts).toISOString().slice(0, 10);
        byDay[d] = byDay[d] || { day: d, out: 0, in: 0 };
        if (t.dir === 'IN') byDay[d].in += t.qty; else byDay[d].out += t.qty;
      }
      return Object.values(byDay).sort((a, b) => a.day.localeCompare(b.day));
    },
    reset(seedRows) {
      const upd = db.prepare('UPDATE inventory SET open=?, sold=?, close=? WHERE code=? AND batch=?');
      for (const s of seedRows) upd.run(s.open, s.sold, s.close, s.code, s.batch);
      db.exec('DELETE FROM transactions');
    }
  };
}

/* ============================================================
   JSON + JSONL FALLBACK (any Node version)
   ============================================================ */
function makeJsonStore() {
  let ledger = JSON.parse(fs.readFileSync(JSON_FILE, 'utf8'));
  if (!fs.existsSync(TX_FILE)) fs.writeFileSync(TX_FILE, '');
  let saveTimer = null;
  const persist = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() =>
      fs.writeFile(JSON_FILE, JSON.stringify(ledger), () => {}), 1000);
  };
  const readTx = () => {
    const raw = fs.readFileSync(TX_FILE, 'utf8').trim();
    return raw ? raw.split('\n').map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : [];
  };
  return {
    backend: 'JSON + transaction log (data/transactions.jsonl)',
    find: (sku, batch) =>
      ledger.find(r => r.code === String(sku) && (!batch || r.batch === String(batch))) ||
      ledger.find(r => r.code === String(sku)),
    all: () => ledger,
    applyScan(r, dir, n, reader) {
      if (dir === 'IN') { r.open += n; r.close += n; }
      else { r.sold += n; r.close = Math.max(0, r.close - n); }
      fs.appendFileSync(TX_FILE, JSON.stringify(
        { ts: Date.now(), sku: r.code, batch: r.batch, dir, qty: n, reader: reader || 'dock-01', on_hand: r.close }) + '\n');
      persist();
      return r.close;
    },
    addItem(r) {
      if (ledger.find(x => x.code === String(r.code) && x.batch === String(r.batch)))
        return { ok: false, error: 'A batch with this SKU + batch already exists' };
      const item = { code: String(r.code), batch: String(r.batch), cat: r.cat||'', desc: r.desc||'',
        mrp: +r.mrp||0, mfg: r.mfg||'', exp: r.exp||'', open: r.open|0, sold: r.sold|0,
        close: r.close|0, dmg: r.dmg|0, ret: r.ret|0, disc: +r.disc||0, notes: r.notes||'' };
      ledger.push(item); persist();
      return { ok: true, item };
    },
    editItem(code, batch, r) {
      const cur = ledger.find(x => x.code === String(code) && x.batch === String(batch));
      if (!cur) return { ok: false, error: 'Item not found' };
      ['cat','desc','mrp','mfg','exp','open','sold','close','disc','notes'].forEach(k => {
        if (r[k] !== undefined && r[k] !== null) cur[k] = (typeof cur[k] === 'number') ? +r[k] : r[k];
      });
      persist();
      return { ok: true, item: cur };
    },
    deleteItem(code, batch) {
      const i = ledger.findIndex(x => x.code === String(code) && x.batch === String(batch));
      if (i < 0) return { ok: false, error: 'Item not found' };
      ledger.splice(i, 1); persist();
      return { ok: true };
    },
    replaceAll(rows) {
      ledger = JSON.parse(JSON.stringify(rows)); persist();
      return { ok: true, count: rows.length };
    },
    snapshot: () => ledger.map(r => ({ code: r.code, batch: r.batch, open: r.open, sold: r.sold, close: r.close })),
    transactions: (limit = 200) => readTx().slice(-limit).reverse(),
    dailySales(days = 14) {
      const since = Date.now() - days * 86400000;
      const byDay = {};
      for (const t of readTx()) {
        if (t.ts < since) continue;
        const d = new Date(t.ts).toISOString().slice(0, 10);
        byDay[d] = byDay[d] || { day: d, out: 0, in: 0 };
        if (t.dir === 'IN') byDay[d].in += t.qty; else byDay[d].out += t.qty;
      }
      return Object.values(byDay).sort((a, b) => a.day.localeCompare(b.day));
    },
    reset(seedRows) {
      ledger = JSON.parse(JSON.stringify(seedRows));
      fs.writeFileSync(JSON_FILE, JSON.stringify(ledger));
      fs.writeFileSync(TX_FILE, '');
    }
  };
}

const store = sqlite ? makeSqliteStore() : makeJsonStore();
console.log('[store] backend =', store.backend);
module.exports = store;
