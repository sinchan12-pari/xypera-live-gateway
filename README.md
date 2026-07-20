# Xypera Live Gateway

Real-time interface between ESP32 + MFRC522 RFID readers and the Xypera Inventory dashboard.

```
ESP32 readers ──HTTP POST /api/scan──▶ Node.js gateway ──Socket.IO──▶ Dashboard
```

## Quick start
1. `npm install`
2. `npm start`
3. Open **http://localhost:3000** — the dashboard auto-connects and the topbar pill switches from **DEMO MODE** to **LIVE · GATEWAY**.

## Test without hardware
With the server running:
```
npm run demo-scan
```
or:
```
curl -X POST http://localhost:3000/api/scan \
  -H "Content-Type: application/json" \
  -d '{"sku":"FH2112","dir":"OUT","qty":3,"reader":"dock-02"}'
```
You'll see the scan appear instantly in the RFID feed, and the on-hand count, KPIs and charts update.

## ESP32 firmware
Flash `esp32/rfid_node.ino` (set WiFi credentials + the gateway machine's LAN IP). Each tag read POSTs `{sku, batch, dir, qty, reader}` to `/api/scan`, which broadcasts to every open dashboard.

## API
| Method | Route               | Purpose                              |
|--------|---------------------|--------------------------------------|
| POST   | /api/scan           | Register a scan (broadcasts live)    |
| GET    | /api/inventory      | Full ledger JSON (Power BI friendly) |
| GET    | /api/inventory/:sku | Single SKU state                     |

## Notes
- The ledger is seeded from `data/inventory.json` (exported from Subcategory_WithData.xlsx). Swap in MongoDB later by replacing the `ledger` reads/writes in `server.js`.
- The same dashboard file also works standalone (opened as a file) — it falls back to demo simulation, and you can point it at a remote gateway from **Settings → Live Server Connection**.

## Automatic stock updates & persistence
Every sale (OUT scan from a reader, manual entry, or API call) automatically:
1. Decrements **on-hand stock** and increments **units sold** in the ledger
2. Broadcasts the change to every open dashboard instantly
3. **Saves the ledger to disk** (`data/inventory.json`) within 1 second

So stock stays correct even if the server or laptop restarts — no manual updating ever.

The original Excel numbers are preserved in `data/inventory.seed.json`. To restore them before a fresh demo, run (with the server running):
```
npm run reset
```
Every connected dashboard snaps back to the original stock levels immediately.

## Data storage (customer deployments)
Stock and full history are stored durably by the gateway:

- **Current stock** — updated on every scan.
- **Transaction log** — every IN/OUT recorded permanently with timestamp, quantity, on-hand-after, and reader. This is the audit trail and the source for sales history.

**Storage backend (automatic):**
- On **Node.js 22+**, a real **SQLite database** is used (`data/xypera.db`) — crash-safe, queryable, single file. Recommended for customer installs.
- On older Node, it falls back to a JSON ledger plus an append-only transaction log (`data/transactions.jsonl`) — same features, zero native dependencies.

No setup needed — the gateway picks the best available backend on startup and prints which one it's using.

**History in the dashboard:** open the **Stock History** page (sidebar) to see the daily IN/OUT chart and the full transaction log. Updates live as scans arrive.

**New API routes:**
| Method | Route | Purpose |
|--------|-------|---------|
| GET | /api/transactions?limit=200 | Recent transactions, newest first |
| GET | /api/daily-sales?days=14 | Daily IN/OUT totals for charts |

**Backups:** to back up a customer's data, copy `data/xypera.db` (or on the fallback, `data/inventory.json` + `data/transactions.jsonl`). That single file is their entire stock history.

**Reset (demo only):** `npm run reset` restores original Excel stock and clears the transaction log.

## Managing inventory (add / edit / delete)
Open the **Manage Stock** page in the sidebar to maintain products without touching code:
- **+ Add Product** — create a new SKU/batch with description, category, MRP, dates, stock, and flag.
- **Edit** — change price, stock count, expiry, flag, etc. (SKU + batch are fixed once created.)
- **Delete** — remove a discontinued product (asks for confirmation).

All changes save to the database immediately and broadcast to every open dashboard. When opened as a standalone file (not via the server), changes apply locally in demo mode only.

**Inventory API:**
| Method | Route | Purpose |
|--------|-------|---------|
| POST | /api/inventory | Add a product |
| PUT | /api/inventory/:code/:batch | Edit a product |
| DELETE | /api/inventory/:code/:batch | Remove a product |
