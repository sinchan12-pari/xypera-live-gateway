/**
 * XYPERA — TAG REGISTRATION WIDGET
 * ---------------------------------
 * Drop-in file. Include it with:
 *   <script src="/tag-register.js"></script>
 * right before </body> in your index.html — no other code needs to change.
 *
 * What it does:
 * - Opens its own Socket.IO connection to this same server (safe to run
 *   alongside your existing dashboard socket — Socket.IO supports many
 *   clients from one page).
 * - Listens for 'unknown-tag' events (emitted by server.js when an
 *   unregistered UID is scanned).
 * - Shows a popup letting you search your product list and assign the tag.
 * - Calls POST /api/tags to save the mapping — after that, the tag shows
 *   the real product name on every future scan, automatically.
 *
 * Requires: the page must already load the Socket.IO client script
 * (<script src="/socket.io/socket.io.js"></script>) — your dashboard
 * already loads this for its own live-scan connection.
 *
 * Requires: a global `RAW` array of inventory items (your dashboard
 * already defines this from the embedded #DATA script tag) with at
 * least { code, desc, batch } fields, used to populate the search list.
 */
(function () {
  const STYLE = `
    #xyTagOverlay{position:fixed;inset:0;background:rgba(15,15,20,.45);
      z-index:9999;display:none;align-items:center;justify-content:center;
      font-family:Inter,system-ui,sans-serif}
    #xyTagCard{background:#fff;border-radius:16px;padding:22px;width:400px;
      max-width:90vw;box-shadow:0 20px 60px rgba(0,0,0,.25)}
    #xyTagCard h3{margin:0 0 4px;font-size:16px}
    #xyTagCard .xy-sub{font-size:12.5px;color:#6B7280;margin:0 0 14px}
    #xyTagCard .xy-sub b{color:#111827}
    #xyTagSearch{width:100%;box-sizing:border-box;padding:10px 12px;
      border:1px solid #E5E7EB;border-radius:10px;font-size:13.5px;
      margin-bottom:10px;outline:none}
    #xyTagSearch:focus{border-color:#6366F1}
    #xyTagResults{max-height:240px;overflow:auto;border:1px solid #F0F0F2;
      border-radius:10px;margin-bottom:16px}
    .xy-row{padding:10px 12px;cursor:pointer;border-bottom:1px solid #F5F5F7;
      font-size:13px}
    .xy-row:last-child{border-bottom:none}
    .xy-row:hover{background:#F9FAFB}
    .xy-row b{display:block;font-size:13px}
    .xy-row span{font-size:11.5px;color:#9CA3AF}
    #xyTagCancel{padding:9px 18px;border:none;background:#F3F4F6;
      border-radius:9px;cursor:pointer;font-size:13px;font-weight:600;
      float:right}
    #xyTagEmpty{padding:16px;text-align:center;color:#9CA3AF;font-size:13px}
    .xy-inp{width:100%;box-sizing:border-box;padding:9px 11px;border:1px solid #E5E7EB;
      border-radius:9px;font-size:13px;outline:none}
    .xy-inp:focus{border-color:#6366F1}
    #xyAddNewRow{padding:11px 12px;cursor:pointer;font-size:13px;color:#6366F1;
      font-weight:600;border-bottom:1px solid #F5F5F7}
    #xyAddNewRow:hover{background:#F5F5FF}
  `;

  function injectStyle() {
    const s = document.createElement('style');
    s.textContent = STYLE;
    document.head.appendChild(s);
  }

  function injectMarkup() {
    const wrap = document.createElement('div');
    wrap.id = 'xyTagOverlay';
    wrap.innerHTML = `
      <div id="xyTagCard">
        <h3>New Tag Detected</h3>
        <p class="xy-sub">UID <b id="xyTagUid"></b> isn't assigned to a product yet.</p>
        <input id="xyTagSearch" placeholder="Search product name or SKU…" autocomplete="off">
        <div id="xyTagResults"></div>
        <div id="xyTagNewForm" style="display:none;border-top:1px solid #F0F0F2;padding-top:14px;margin-top:2px">
          <div style="font-size:12.5px;font-weight:600;margin-bottom:8px;color:#111827">New Product Details</div>
          <input id="xyNewDesc" class="xy-inp" placeholder="Product name *" style="margin-bottom:8px">
          <div style="display:flex;gap:8px;margin-bottom:8px">
            <input id="xyNewCat" class="xy-inp" placeholder="Category (e.g. BI)" style="flex:1">
            <input id="xyNewMrp" class="xy-inp" placeholder="MRP Rs" type="number" min="0" style="flex:1">
          </div>
          <div style="display:flex;gap:8px;margin-bottom:8px">
            <input id="xyNewExp" class="xy-inp" placeholder="Expiry DD-Mon-YYYY" style="flex:1">
            <input id="xyNewOpen" class="xy-inp" placeholder="Opening stock" type="number" min="0" style="flex:1">
          </div>
          <button id="xyNewSave" style="width:100%;padding:10px;border:none;border-radius:9px;
            background:#6366F1;color:#fff;font-weight:600;font-size:13px;cursor:pointer">
            Create Product &amp; Link Tag
          </button>
        </div>
        <button id="xyTagCancel">Cancel</button>
        <div style="clear:both"></div>
      </div>`;
    document.body.appendChild(wrap);
  }

  let pendingUid = null;

  function getInventory() {
    // Your dashboard already parses the embedded #DATA JSON into a global RAW array.
    if (typeof window.RAW !== 'undefined' && Array.isArray(window.RAW)) return window.RAW;
    try {
      const el = document.getElementById('DATA');
      if (el) return JSON.parse(el.textContent);
    } catch (e) {}
    return [];
  }

  function renderResults(query) {
    const q = query.trim().toLowerCase();
    const items = getInventory()
      .filter(r => !q || (r.desc || '').toLowerCase().includes(q) || (r.code || '').toLowerCase().includes(q))
      .slice(0, 40);

    const box = document.getElementById('xyTagResults');
    const addRow = '<div id="xyAddNewRow">+ New product not listed - add it now</div>';

    if (!items.length) {
      box.innerHTML = addRow + '<div id="xyTagEmpty">No matching products</div>';
    } else {
      box.innerHTML = addRow + items.map(r =>
        '<div class="xy-row" data-code="' + r.code + '" data-batch="' + r.batch + '">' +
        '<b>' + r.desc + '</b><span>' + r.code + ' - batch ' + r.batch + '</span></div>'
      ).join('');
    }

    box.querySelectorAll('.xy-row').forEach(row => {
      row.addEventListener('click', () => assignTag(row.dataset.code, row.dataset.batch));
    });
    document.getElementById('xyAddNewRow').addEventListener('click', showNewProductForm);
  }

  function showNewProductForm() {
    document.getElementById('xyTagResults').style.display = 'none';
    const form = document.getElementById('xyTagNewForm');
    form.style.display = 'block';
    document.getElementById('xyNewDesc').value = document.getElementById('xyTagSearch').value || '';
    document.getElementById('xyNewCat').value = '';
    document.getElementById('xyNewMrp').value = '';
    document.getElementById('xyNewExp').value = '';
    document.getElementById('xyNewOpen').value = '';
  }

  async function createProductAndAssign() {
    const desc = document.getElementById('xyNewDesc').value.trim();
    const cat = document.getElementById('xyNewCat').value.trim();
    const mrp = document.getElementById('xyNewMrp').value;
    const exp = document.getElementById('xyNewExp').value.trim();
    const open = document.getElementById('xyNewOpen').value || 0;

    if (!desc) { alert('Product name is required'); return; }
    if (!pendingUid) return;

    // Auto-generate a SKU from the tag UID so it's always unique, and a
    // batch stamped with today's date - the person never has to invent codes.
    const sku = 'TAG-' + pendingUid.slice(-8);
    const batch = 'B' + new Date().toISOString().slice(0, 10).replace(/-/g, '');

    try {
      const invRes = await fetch('/api/inventory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: sku, batch, cat, desc, mrp, exp, open })
      });
      const invJson = await invRes.json();
      if (!invJson.ok) { alert('Could not create product: ' + (invJson.error || 'unknown error')); return; }

      // Now link the tag to the product we just created
      await assignTag(sku, batch);
    } catch (e) {
      alert('Server unreachable: ' + e.message);
    }
  }

  async function assignTag(sku, batch) {
    if (!pendingUid) return;
    try {
      const res = await fetch('/api/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: pendingUid, sku, batch })
      });
      const j = await res.json();
      if (j.ok) {
        closeModal();
      } else {
        alert('Could not register tag: ' + (j.error || 'unknown error'));
      }
    } catch (e) {
      alert('Server unreachable: ' + e.message);
    }
  }

  function openModal(uid) {
    pendingUid = uid;
    document.getElementById('xyTagUid').textContent = uid;
    document.getElementById('xyTagSearch').value = '';
    document.getElementById('xyTagResults').style.display = 'block';
    document.getElementById('xyTagNewForm').style.display = 'none';
    renderResults('');
    document.getElementById('xyTagOverlay').style.display = 'flex';
    setTimeout(() => document.getElementById('xyTagSearch').focus(), 50);
  }

  function closeModal() {
    document.getElementById('xyTagOverlay').style.display = 'none';
    pendingUid = null;
  }

  function init() {
    injectStyle();
    injectMarkup();

    document.getElementById('xyTagSearch').addEventListener('input', e => renderResults(e.target.value));
    document.getElementById('xyTagCancel').addEventListener('click', closeModal);
    document.getElementById('xyNewSave').addEventListener('click', createProductAndAssign);
    document.getElementById('xyTagOverlay').addEventListener('click', e => {
      if (e.target.id === 'xyTagOverlay') closeModal();
    });

    if (typeof io === 'undefined') {
      console.warn('[tag-register] Socket.IO client not found on this page — cannot listen for unknown-tag events.');
      return;
    }

    // Independent connection — safe alongside your existing dashboard socket.
    const socket = io({ transports: ['websocket', 'polling'] });

    socket.on('unknown-tag', ev => {
      if (!ev || !ev.uid) return;
      openModal(ev.uid);
    });

    // If another browser/tab registers the same tag while this popup is open, close it.
    socket.on('tag-registered', ev => {
      if (pendingUid && ev && ev.uid === pendingUid) closeModal();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
