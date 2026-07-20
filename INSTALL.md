# How to install this

You have two files:

1. `server.js` → replace your existing
   `C:\Users\Sinchan\Downloads\Xypera live gateway\server.js`
   with this one (it's your original file + the `unknown-tag` /
   `tag-registered` broadcasts added — nothing else changed).

2. `tag-register.js` → copy this into
   `C:\Users\Sinchan\Downloads\Xypera live gateway\public\tag-register.js`
   (new file, goes in the `public` folder next to `index.html`).

3. Open `public\index.html`, find the closing `</body>` tag near the very
   end of the file, and add this one line right before it:

   ```html
   <script src="/tag-register.js"></script>
   ```

   That's the ONLY change needed in `index.html`. This works independently
   of your existing dashboard code — it doesn't need to know your socket
   variable name or anything else.

4. Restart the server:
   ```
   npm start
   ```

5. Tap an unregistered tag on the reader. A popup should appear on the
   dashboard: "New Tag Detected — UID xxxx isn't assigned to a product
   yet."
   - If the product already exists in your inventory: search for it,
     click it, done.
   - If it's a brand new product that's never been entered anywhere:
     click "+ New product not listed — add it now" at the top of the
     list, fill in the name / category / MRP / expiry / opening stock,
     and click "Create Product & Link Tag". This creates the product
     in your inventory AND links the tag to it in one step — no
     separate "Manage Stock" step needed.
   - Either way, every future tap of that tag shows the real product
     name automatically — no files, no terminal, no curl, ever again.

## New product SKU/batch auto-generation

When you create a product from the tag popup, the SKU and batch are
generated automatically from the tag's UID and today's date (e.g.
`TAG-1B1190`, batch `B20260703`) so you never have to invent a code.
You can rename these later from the "Manage Stock" page if you'd like
cleaner SKUs.

## Why a separate file instead of editing index.html directly

Your dashboard's existing code already opens its own Socket.IO connection
somewhere inside its main `<script>` block, under a variable name I
couldn't confirm without seeing the whole file. Rather than guess and risk
breaking your existing live-scan feed, `tag-register.js` opens its own
independent Socket.IO connection — this is fully supported by Socket.IO
(a server can have any number of connected clients/sockets from the same
page) and keeps this feature completely decoupled from your existing code.
