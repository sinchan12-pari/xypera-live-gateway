/**
 * XYPERA LIVE GATEWAY (AUTO-MAPPING VERSION)
 * -------------------------------------------
 * ESP32 sends raw UID → server looks up SKU from tags.json automatically.
 * To add a new tag: just edit data/tags.json — no ESP32 re-flashing needed!
 * Unknown tags are now broadcast live to the dashboard so they can be
 * registered from a popup instead of curl/editing files.
 *
 *   ESP32 ──HTTP POST /api/scan (uid)──▶ Gateway ──Socket.IO 'scan'──▶ Dashboard(s)
 *
 * Run:   npm install && npm start
 * Open:  http://localhost:3000
 */
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

/* ---------- file paths ---------- */
const DATA_FILE = path.join(__dirname, 'data', 'inventory.json');
const SEED_FILE = path.join(__dirname, 'data', 'inventory.seed.json');
const TAGS_FILE = path.join(__dirname, 'data', 'tags.json');

/* ---------- seed backup ---------- */
if (!fs.existsSync(SEED_FILE)) fs.copyFileSync(DATA_FILE, SEED_FILE);

/* ---------- in-memory ledger ---------- */
let ledger = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));

/* ---------- UID → SKU tag map (reloaded on every scan, so edits take effect instantly) ---------- */
function loadTags() {
  try {
    return JSON.parse(fs.readFileSync(TAGS_FILE, 'utf8'));
  } catch (e) {
    console.warn('[tags] tags.json not found or invalid — returning empty map');
    return [];
  }
}

function findTagByUID(uid) {
  const tags = loadTags();
  return tags.find(t => t.uid.toUpperCase() === uid.toUpperCase());
}

/* ---------- ledger helpers ---------- */
const findItem = (sku, batch) =>
  ledger.find(r => r.code === String(sku) && (!batch || r.batch === String(batch))) ||
  ledger.find(r => r.code === String(sku));

let saveTimer = null;
function saveLedger() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFile(DATA_FILE, JSON.stringify(ledger), err =>
      err ? console.error('[save] failed:', err.message) : console.log('[save] ledger persisted'));
  }, 1000);
}

/* ---------- ESP32 scan endpoint ----------
   Accepts EITHER:
   A) { uid, dir, qty, reader }         ← new auto-mapping mode (ESP32 sends raw UID)
   B) { sku, batch, dir, qty, reader }  ← old manual mode (still works for curl/demo)
*/
app.post('/api/scan', (req, res) => {
  const { uid, sku: rawSku, batch: rawBatch, dir = 'OUT', qty = 1, reader = 'dock-01' } = req.body || {};

  let sku = rawSku;
  let batch = rawBatch;

  // Auto-mapping: if UID is provided, look up SKU from tags.json
  if (uid && !sku) {
    const tag = findTagByUID(uid);
    if (!tag) {
      console.log(`[scan] Unknown UID: ${uid} — awaiting registration`);
      // Broadcast to every open dashboard so it can show a "register this tag" popup live
      io.emit('unknown-tag', { uid, reader, ts: Date.now() });
      return res.status(404).json({
        ok: false,
        error: 'unknown tag UID: ' + uid,
        hint: 'Register this tag from the dashboard — no re-flashing or file editing needed.'
      });
    }
    sku = tag.sku;
    batch = tag.batch;
    console.log(`[tags] UID ${uid} → SKU ${sku}`);
  }

  if (!sku) return res.status(400).json({ ok: false, error: 'sku or uid required' });

  const item = findItem(sku, batch);
  if (!item) return res.status(404).json({ ok: false, error: 'SKU not found in inventory: ' + sku });

  const n = Math.max(1, parseInt(qty) || 1);
  if (String(dir).toUpperCase() === 'IN') { item.open += n; item.close += n; }
  else { item.sold += n; item.close = Math.max(0, item.close - n); }

  const event = {
    uid: uid || null,
    sku: item.code,
    desc: item.desc,
    batch: item.batch,
    dir: String(dir).toUpperCase(),
    qty: n,
    reader,
    ts: Date.now()
  };

  io.emit('scan', event);
  saveLedger();
  console.log(`[scan] ${event.dir} ${n}× ${item.code} "${item.desc}" (${reader}) → on hand ${item.close}`);
  res.json({ ok: true, sku: item.code, desc: item.desc, onHand: item.close });
});

/* ---------- Tag management API ---------- */

// GET all registered tags
app.get('/api/tags', (_req, res) => {
  res.json(loadTags());
});

// POST register a new tag (from dashboard popup or curl)
app.post('/api/tags', (req, res) => {
  const { uid, sku, batch, note } = req.body || {};
  if (!uid || !sku) return res.status(400).json({ ok: false, error: 'uid and sku required' });

  const tags = loadTags();
  const existing = tags.find(t => t.uid.toUpperCase() === uid.toUpperCase());
  if (existing) {
    existing.sku = sku;
    existing.batch = batch || existing.batch;
    existing.note = note || existing.note;
  } else {
    tags.push({ uid: uid.toUpperCase(), sku, batch: batch || '', note: note || '' });
  }

  fs.writeFileSync(TAGS_FILE, JSON.stringify(tags, null, 2));
  console.log(`[tags] Registered UID ${uid} → SKU ${sku}`);

  // Let every open dashboard know this tag is now registered (closes any open popup for it)
  io.emit('tag-registered', { uid: uid.toUpperCase(), sku, batch: batch || '' });

  res.json({ ok: true, message: `Tag ${uid} mapped to SKU ${sku}` });
});

// DELETE a tag mapping
app.delete('/api/tags/:uid', (req, res) => {
  const tags = loadTags().filter(t => t.uid.toUpperCase() !== req.params.uid.toUpperCase());
  fs.writeFileSync(TAGS_FILE, JSON.stringify(tags, null, 2));
  res.json({ ok: true });
});

/* ---------- demo reset ---------- */
app.post('/api/reset', (_req, res) => {
  ledger = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
  fs.writeFileSync(DATA_FILE, JSON.stringify(ledger));
  io.emit('snapshot', ledger.map(r => ({ code: r.code, batch: r.batch, open: r.open, sold: r.sold, close: r.close })));
  console.log('[reset] ledger restored to original data');
  res.json({ ok: true });
});

/* ---------- REST reads ---------- */
app.get('/api/inventory', (_req, res) => res.json(ledger));
app.get('/api/inventory/:sku', (req, res) => {
  const r = findItem(req.params.sku);
  r ? res.json(r) : res.status(404).json({ error: 'not found' });
});

/* ---------- add a brand new product ----------
   Used by the "unknown tag" popup when the scanned item has no match yet:
   creates the product AND (optionally) links the tag in one step.
*/
app.post('/api/inventory', (req, res) => {
  const {
    code, batch = '', cat = '', desc = '', mrp = 0, mfg = '', exp = '',
    open = 0, notes = ''
  } = req.body || {};

  if (!code || !desc) {
    return res.status(400).json({ ok: false, error: 'code (SKU) and desc are required' });
  }
  if (findItem(code, batch)) {
    return res.status(409).json({ ok: false, error: 'A product with this SKU + batch already exists' });
  }

  const item = {
    code: String(code), batch: String(batch), cat: String(cat), desc: String(desc),
    mrp: Number(mrp) || 0, mfg: String(mfg), exp: String(exp),
    open: Number(open) || 0, sold: 0, close: Number(open) || 0,
    dmg: 0, ret: 0, disc: 0, notes: String(notes)
  };

  ledger.push(item);
  saveLedger();
  io.emit('inventory-changed');
  console.log(`[inventory] Added new product ${item.code} "${item.desc}"`);
  res.json({ ok: true, item });
});

/* ---------- dashboard clients ---------- */
io.on('connection', socket => {
  console.log('[dashboard] client connected', socket.id);
  socket.emit('snapshot', ledger.map(r => ({ code: r.code, batch: r.batch, open: r.open, sold: r.sold, close: r.close })));
});

server.listen(PORT, () =>
  console.log(`
  Xypera Live Gateway running → http://localhost:${PORT}
  ESP32 scan endpoint         → POST http://<your-ip>:${PORT}/api/scan
  Tag management              → GET/POST http://localhost:${PORT}/api/tags
  `)
);
