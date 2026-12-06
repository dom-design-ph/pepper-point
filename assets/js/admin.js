/* PEPPER POINT — staff dashboard (Supabase) */
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
  const IMAGES = ["flame-burger", "pp-wrecker-poster", "grill-patties", "chicken-rice-bowl", "wings-rice",
    "matcha-series", "matcha-caramel-duo", "caramel-frappe", "drinks-lineup", "menu-board"].map((n) => `assets/img/${n}.jpg`);
  const STATUS = { new: "New", preparing: "Preparing", ready: "Ready", completed: "Completed", cancelled: "Cancelled" };
  const NEXT = { new: ["preparing", "Start preparing"], preparing: ["ready", "Mark ready"], ready: ["completed", "Complete"] };
  const RSTATE = { assigned: "Assigned", on_the_way: "On the way", delivered: "Delivered" };

  let S = PP.get();
  let tab = "dash";
  let orderFilter = "active";
  let known = null;
  let fresh = new Set();
  let sound = localStorage.getItem("pp:sound") !== "off";
  let started = false;
  const money = (n) => PP.money(n);
  const ing = (id) => S.ingredients.find((i) => i.id === id);
  const riders = () => S.settings.riders || [];
  const riderOf = (id) => riders().find((r) => r.id === id);
  const fmtQty = (q, unit) => `${Math.round(q * 100) / 100} ${unit || ""}`.trim();
  const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const dateTime = (iso) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const ago = (iso) => { const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " d ago"; };
  async function run(fn, ok) { try { await fn(); if (ok) toast(ok); return true; } catch (e) { console.error(e); toast("⚠ " + e.message); return false; } }

  /* ---------- sign in ---------- */
  async function start() {
    if (!PP.configured) { $("#pinErr").textContent = "Database not connected yet (assets/js/supabase-config.js)."; return; }
    if (await PP.session()) unlock();
  }
  async function unlock() {
    $("#lock").classList.add("hidden"); $("#app").classList.remove("hidden");
    $("#today").textContent = "Loading…";
    const ok = await run(() => PP.initStaff());
    if (!ok) return;
    S = PP.get(); known = new Set(S.orders.map((o) => o.id)); started = true;
    beep(true); renderAll();
  }
  $("#lockForm").addEventListener("submit", async (e) => {
    e.preventDefault(); $("#pinErr").textContent = ""; $("#signInBtn").disabled = true;
    try { await PP.signIn($("#email").value.trim(), $("#pw").value); $("#pw").value = ""; unlock(); }
    catch (err) { $("#pinErr").textContent = /invalid/i.test(err.message) ? "Wrong email or password" : err.message; }
    $("#signInBtn").disabled = false;
  });
  $("#logout").onclick = async () => { await PP.signOut(); location.reload(); };

  /* ---------- sound ---------- */
  let actx;
  function beep(silentInit) {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (silentInit || !sound) return;
      [0, 0.18].forEach((t, i) => {
        const o = actx.createOscillator(), g = actx.createGain();
        o.frequency.value = i ? 988 : 784; o.type = "sine";
        g.gain.setValueAtTime(0.0001, actx.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.25, actx.currentTime + t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + t + 0.16);
        o.connect(g).connect(actx.destination); o.start(actx.currentTime + t); o.stop(actx.currentTime + t + 0.2);
      });
    } catch (e) {}
  }
  const syncSoundBtn = () => ($("#soundBtn").textContent = sound ? "🔔 Sound on" : "🔕 Sound off");
  $("#soundBtn").onclick = () => { sound = !sound; localStorage.setItem("pp:sound", sound ? "on" : "off"); syncSoundBtn(); beep(); };
  syncSoundBtn();

  /* ---------- tabs ---------- */
  function go(t) {
    tab = t;
    $$("#sideNav button").forEach((b) => b.classList.toggle("active", b.dataset.tab === t));
    $$("[data-view]").forEach((v) => v.classList.toggle("hidden", v.dataset.view !== t));
    if (t === "settings") renderSettings();
    renderAll();
    window.scrollTo(0, 0);
  }

  /* ---------- ranges ---------- */
  const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  function rangeOf(key) {
    const end = new Date(); const start = dayStart(end);
    if (key === "week") start.setDate(start.getDate() - 6);
    if (key === "month") start.setDate(start.getDate() - 29);
    return [start, end];
  }
  const inRange = (iso, [a, b]) => { const t = new Date(iso); return t >= a && t <= b; };
  const completedIn = (r) => S.orders.filter((o) => o.status === "completed" && inRange(o.createdAt, r));
  const activeDeliveries = () => S.orders.filter((o) => o.customer.type === "Delivery" && ["new", "preparing", "ready"].includes(o.status));

  /* ---------- OVERVIEW ---------- */
  function renderDash() {
    $("#today").textContent = new Date().toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" }) + " · " + (PP.isOpen(S) ? "Store is open" : "Store is closed");
    const r = rangeOf($("input[name=dr]:checked").value);
    const done = completedIn(r);
    const sales = done.reduce((t, o) => t + o.subtotal, 0);
    const cost = done.reduce((t, o) => t + o.cost, 0);
    const active = S.orders.filter((o) => ["new", "preparing", "ready"].includes(o.status));
    const low = S.ingredients.filter((i) => i.stock <= i.low);
    $("#kpis").innerHTML = [
      ["Sales", money(sales), `${done.length} completed order${done.length === 1 ? "" : "s"}`, true],
      ["Gross profit", money(sales - cost), sales ? Math.round(((sales - cost) / sales) * 100) + "% margin after ingredients" : "—"],
      ["Avg. order", money(done.length ? sales / done.length : 0), "per completed order"],
      ["In the kitchen", active.length, `${active.filter((o) => o.status === "new").length} new · ${activeDeliveries().length} delivery`],
      ["Low stock", low.length, low.length ? "ingredients need restock" : "all good"]
    ].map(([l, v, s, a]) => `<div class="kpi ${a ? "accent" : ""}"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></div>`).join("");

    const hours = []; for (let h = 14; h <= 26; h++) hours.push(h % 24);
    const byH = {}; done.forEach((o) => { const h = new Date(o.createdAt).getHours(); byH[h] = (byH[h] || 0) + o.subtotal; });
    const max = Math.max(1, ...Object.values(byH));
    $("#hourBars").innerHTML = hours.map((h) => `<div class="${byH[h] ? "has" : ""}" style="height:${((byH[h] || 0) / max) * 100}%" data-h="${(h % 12) || 12}${h < 12 ? "a" : "p"}" data-v="${money(byH[h] || 0)}"></div>`).join("");
    $("#hourBars").parentElement.classList.add("bars-wrap");

    const qty = {}; done.forEach((o) => o.lines.forEach((l) => (qty[l.name] = (qty[l.name] || 0) + l.qty)));
    const top = Object.entries(qty).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const tmax = top.length ? top[0][1] : 1;
    $("#topItems").innerHTML = top.length ? top.map(([n, q]) => `<div class="rank"><span>${esc(n)}</span><b>${q} sold</b><div class="meter"><i style="width:${(q / tmax) * 100}%"></i></div></div>`).join("")
      : `<p class="muted">No completed orders in this period yet.</p>`;

    const alerts = [
      ...S.orders.filter((o) => o.status === "new").map((o) => `<div class="alert-row"><span><span class="tag new">New</span> ${o.no} · ${esc(o.customer.name)} · ${ago(o.createdAt)}</span><button class="btn btn-sm btn-orange" data-goto="orders">Open</button></div>`),
      ...activeDeliveries().filter((o) => !o.rider).map((o) => `<div class="alert-row"><span><span class="tag Delivery">Delivery</span> ${o.no} has no rider yet</span><button class="btn btn-sm btn-ghost" data-goto="delivery">Assign</button></div>`),
      ...low.map((i) => `<div class="alert-row"><span><span class="tag ${i.stock <= 0 ? "cancelled" : "preparing"}">${i.stock <= 0 ? "Out" : "Low"}</span> ${esc(i.name)} · ${fmtQty(i.stock, i.unit)} left</span><button class="btn btn-sm btn-ghost" data-restock="${i.id}">Restock</button></div>`),
      ...S.menu.filter((m) => !m.hidden && PP.portionsLeft(S, m) < 1).map((m) => `<div class="alert-row"><span><span class="tag cancelled">Sold out</span> ${esc(m.name)} (not enough stock)</span></div>`)
    ];
    $("#alerts").innerHTML = alerts.length ? alerts.join("") : `<p class="muted">Nothing needs attention. 👌</p>`;
    $("#feed").innerHTML = feedHTML(25);
  }

  function feedHTML(n) {
    if (!S.movements.length) return `<p class="muted">Stock changes will show here as orders come in.</p>`;
    return S.movements.slice(0, n).map((m) => {
      const i = ing(m.ing) || { name: m.ing, unit: "" };
      const why = m.reason === "order" ? `Order ${m.ref}` : m.reason === "cancelled" ? `Cancelled ${m.ref}` : m.reason === "re-opened" ? `Re-opened ${m.ref}` : m.reason;
      return `<div class="ev"><span>${esc(i.name)} <span class="muted">· ${esc(why)}</span></span><span><span class="${m.qty < 0 ? "minus" : "plus"}">${m.qty > 0 ? "+" : ""}${fmtQty(m.qty, i.unit)}</span> <span class="muted">${time(m.at)}</span></span></div>`;
    }).join("");
  }

  /* ---------- ORDERS ---------- */
  function riderControls(o) {
    if (o.customer.type !== "Delivery" || ["completed", "cancelled"].includes(o.status)) return "";
    const rs = riders();
    return `<div class="rider-box">
      <select class="input mini-sel" data-assign="${o.id}"><option value="">— Assign rider —</option>${rs.map((r) => `<option value="${esc(r.id)}" ${o.rider === r.id ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select>
      ${o.rider ? `<span class="tag ${o.riderState === "on_the_way" ? "ready" : ""}">${RSTATE[o.riderState] || "Assigned"}</span><button class="btn btn-sm btn-ghost" data-msg="${o.id}">✉ Message rider</button>` : ""}
    </div>`;
  }
  function ticket(o) {
    const n = NEXT[o.status];
    const c = o.customer;
    return `<div class="ticket ${fresh.has(o.id) ? "fresh" : ""}">
      <div class="top"><span class="no">${o.no}</span><span class="muted small">${time(o.createdAt)} · ${ago(o.createdAt)}</span></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px"><span class="tag ${o.status}">${STATUS[o.status]}</span><span class="tag ${esc(c.type)}">${esc(c.type)}${c.km ? ` · ${c.km} km` : ""}</span><span class="tag ${esc(c.payment)}">${esc(c.payment)}</span></div>
      <ul>${o.lines.map((l) => `<li><b>${l.qty}×</b> ${esc(l.name)}${l.addonNames.length ? ` <span class="muted">+ ${esc(l.addonNames.join(", "))}</span>` : ""}${l.note ? `<br><i class="muted">“${esc(l.note)}”</i>` : ""}</li>`).join("")}</ul>
      <div class="small"><b>${esc(c.name)}</b> · <a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>${c.address ? `<br>📍 ${esc(c.address)}` : ""}${c.lat ? ` · <a href="${PP.mapsLink(c.lat, c.lng)}" target="_blank" rel="noopener">Google Maps ↗</a>` : ""}${c.notes ? `<br>📝 ${esc(c.notes)}` : ""}</div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin:10px 0 8px"><b>${money(o.total)}${o.deliveryFee ? ` <span class="muted small">incl. ${money(o.deliveryFee)} delivery</span>` : ""}</b><span class="muted small">cost ${money(o.cost)}</span></div>
      ${riderControls(o)}
      <div class="acts">${n ? `<button class="btn btn-sm btn-orange" data-status="${n[0]}" data-id="${o.id}">${n[1]}</button>` : ""}
        ${["new", "preparing", "ready"].includes(o.status) ? `<button class="btn btn-sm btn-ghost" data-status="cancelled" data-id="${o.id}">Cancel</button>` : ""}
        ${o.status === "cancelled" ? `<button class="btn btn-sm btn-ghost" data-status="new" data-id="${o.id}">Re-open</button>` : ""}</div>
    </div>`;
  }

  function renderOrders() {
    $$("#orderFilter button").forEach((b) => b.classList.toggle("active", b.dataset.f === orderFilter));
    const board = $("#board"), list = $("#orderList");
    if (orderFilter === "active") {
      list.innerHTML = ""; board.classList.remove("hidden");
      board.innerHTML = ["new", "preparing", "ready"].map((st) => {
        const os = S.orders.filter((o) => o.status === st).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        return `<div class="col"><h4><span>${STATUS[st]}</span><span>${os.length}</span></h4>${os.map(ticket).join("") || `<p class="muted small" style="margin:6px">No orders</p>`}</div>`;
      }).join("");
    } else {
      board.classList.add("hidden");
      const os = S.orders.filter((o) => orderFilter === "all" || o.status === orderFilter).slice(0, 300);
      const lf = PP.loadedFrom();
      list.innerHTML = `${lf ? `<p class="muted small">Showing orders since ${lf.toLocaleDateString([], { month: "short", day: "numeric" })}. For older periods use Payouts → From/To.</p>` : ""}<div class="panel table-wrap"><table class="tbl"><thead><tr><th>Order</th><th>When</th><th>Customer</th><th>Items</th><th>Type</th><th>Status</th><th class="num">Total</th><th class="num">Cost</th><th></th></tr></thead><tbody>
        ${os.map((o) => `<tr><td><b>${o.no}</b></td><td>${dateTime(o.createdAt)}</td><td>${esc(o.customer.name)}</td>
          <td class="small">${o.lines.map((l) => `${l.qty}× ${esc(l.name)}`).join(", ")}</td><td>${esc(o.customer.type)}${o.rider ? `<br><span class="muted small">🛵 ${esc((riderOf(o.rider) || {}).name || o.rider)}</span>` : ""}<br><span class="muted small">${esc(o.customer.payment)}</span></td>
          <td><span class="tag ${o.status}">${STATUS[o.status]}</span></td><td class="num">${money(o.total)}</td><td class="num muted">${money(o.cost)}</td>
          <td>${o.status === "cancelled" ? `<button class="btn btn-sm btn-ghost" data-status="new" data-id="${o.id}">Re-open</button>` : o.status === "completed" ? `<button class="btn btn-sm btn-ghost" data-status="cancelled" data-id="${o.id}">Void</button>` : ""}</td></tr>`).join("") || `<tr><td colspan="9" class="muted">No orders here.</td></tr>`}
      </tbody></table></div>`;
    }
  }

  function walkIn() {
    const items = S.menu.filter((m) => !m.hidden);
    dialog("Walk-in order", `
      <div class="field"><label>Name</label><input class="input" id="wName" value="Walk-in"></div>
      <div class="form-grid"><div class="field"><label>Type</label><select class="input" id="wType">${S.business.services.filter((s) => s !== "Delivery").map((s) => `<option>${esc(s)}</option>`).join("")}</select></div>
      <div class="field"><label>Payment</label><select class="input" id="wPay"><option>Cash</option><option>GCash</option></select></div></div>
      <div style="max-height:300px;overflow:auto;border:1px solid var(--line);border-radius:10px;padding:4px 10px;margin-bottom:12px">
      ${items.map((m) => `<div class="alert-row"><span>${esc(m.name)} <span class="muted small">${money(m.price)} · ${PP.portionsLeft(S, m)} left</span></span><input class="input mini" type="number" min="0" value="0" data-w="${m.id}"></div>`).join("")}</div>
      <p class="small" id="wErr" style="color:var(--red)"></p>
      <button class="btn btn-orange btn-block" id="wSave">Create order</button>`);
    $("#wSave").onclick = async () => {
      const lines = $$("[data-w]").map((i) => ({ itemId: i.dataset.w, qty: Math.floor(num(i.value)), addons: [], note: "" })).filter((l) => l.qty > 0);
      if (!lines.length) return ($("#wErr").textContent = "Add at least one item.");
      $("#wSave").disabled = true;
      try { await PP.placeOrder({ name: $("#wName").value || "Walk-in", phone: "-", type: $("#wType").value, address: "", payment: $("#wPay").value, notes: "Walk-in" }, lines); closeDlg(); toast("Order created"); }
      catch (e) { $("#wErr").textContent = e.message; $("#wSave").disabled = false; }
    };
  }

  /* ---------- message rider ---------- */
  function riderMessage(o) {
    const c = o.customer;
    return [`🛵 Pepper Point delivery ${o.no}`,
      `Customer: ${c.name} · ${c.phone}`,
      `Address: ${c.address || "-"}`,
      c.lat ? `Map: ${PP.mapsLink(c.lat, c.lng)}` : "",
      c.km ? `Distance: about ${c.km} km` : "",
      `Items: ${o.lines.map((l) => `${l.qty}x ${l.name}`).join(", ")}`,
      c.payment === "GCash" ? `Payment: GCash (check receipt) · total ${money(o.total)}` : `COLLECT CASH: ${money(o.total)}`,
      c.notes ? `Notes: ${c.notes}` : "",
      `Rider page: ${location.origin}${location.pathname.replace(/admin\.html$/, "")}rider.html`].filter(Boolean).join("\n");
  }
  function messageDlg(id) {
    const o = S.orders.find((x) => x.id === id); if (!o) return;
    const r = riderOf(o.rider) || {};
    const text = riderMessage(o);
    const phone = (r.phone || "").replace(/[^\d+]/g, "");
    dialog(`Message ${r.name || "rider"}`, `
      <textarea class="input" id="rMsg" rows="9" style="font-size:13px">${esc(text)}</textarea>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        ${phone ? `<a class="btn btn-orange btn-sm" href="sms:${esc(phone)}?&body=${encodeURIComponent(text)}">Send SMS</a>` : ""}
        <a class="btn btn-sm" href="viber://forward?text=${encodeURIComponent(text)}">Viber</a>
        <button class="btn btn-ghost btn-sm" id="copyMsg">Copy (for Messenger)</button>
        ${phone ? `<a class="btn btn-ghost btn-sm" href="tel:${esc(phone)}">Call ${esc(r.name || "rider")}</a>` : ""}
      </div>
      <p class="muted small">The rider also sees this delivery on their rider page (with a ring) as soon as you assign it.${phone ? "" : " Add the rider's phone number in Settings → Riders to enable SMS."}</p>`);
    $("#copyMsg").onclick = async () => { try { await navigator.clipboard.writeText($("#rMsg").value); toast("Copied — paste it in Messenger"); } catch { $("#rMsg").select(); toast("Press Ctrl+C to copy"); } };
  }

  /* ---------- DELIVERIES (map) ---------- */
  let dMap, dLayer;
  function renderDeliveries() {
    const list = activeDeliveries().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (window.L) {
      const st = S.settings.store;
      if (!dMap || !document.body.contains(dMap.getContainer())) {
        dMap = L.map("dMap").setView([st.lat, st.lng], 14);
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(dMap);
        dLayer = L.layerGroup().addTo(dMap);
      }
      setTimeout(() => dMap.invalidateSize(), 60);
      dLayer.clearLayers();
      const pts = [[st.lat, st.lng]];
      L.marker([st.lat, st.lng], { icon: L.divIcon({ className: "pin-store", html: "<img src='assets/img/logo.png' alt=''>", iconSize: [34, 34] }) }).addTo(dLayer).bindTooltip("Pepper Point");
      list.filter((o) => o.customer.lat).forEach((o) => {
        pts.push([o.customer.lat, o.customer.lng]);
        L.marker([o.customer.lat, o.customer.lng], { icon: L.divIcon({ className: "pin-drop", html: "<span></span>", iconSize: [26, 26], iconAnchor: [13, 26] }) })
          .addTo(dLayer).bindPopup(`<b>${o.no}</b> · ${esc(o.customer.name)}<br>${esc(o.customer.address)}<br>${o.customer.km} km · ${money(o.total)}<br><a href="${PP.mapsLink(o.customer.lat, o.customer.lng)}" target="_blank">Open in Google Maps</a>`);
      });
      (S.riderLocations || []).filter((l) => Date.now() - new Date(l.at) < 30 * 60000).forEach((l) => {
        pts.push([l.lat, l.lng]);
        const r = riderOf(l.rider) || { name: l.rider };
        L.marker([l.lat, l.lng], { icon: L.divIcon({ className: "pin-rider", html: "<span>🛵</span>", iconSize: [32, 32] }) })
          .addTo(dLayer).bindTooltip(`${esc(r.name)} · ${ago(l.at)}`, { permanent: true, direction: "top", offset: [0, -14] });
      });
      if (pts.length > 1 && !dMap._ppFitted) { dMap.fitBounds(pts, { padding: [40, 40], maxZoom: 16 }); dMap._ppFitted = true; }
    } else $("#dMap").innerHTML = `<p class="muted" style="padding:16px">Map could not load (no internet?).</p>`;

    $("#dList").innerHTML = list.length ? `<div class="board" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">${list.map(ticket).join("")}</div>`
      : `<p class="muted">No active deliveries right now.</p>`;
    const live = (S.riderLocations || []).filter((l) => Date.now() - new Date(l.at) < 30 * 60000).length;
    if (!riders().length) $("#dList").insertAdjacentHTML("afterbegin", `<p class="small" style="color:var(--amber)">Add your riders in Settings → Riders first.</p>`);
    $("#dList").insertAdjacentHTML("afterbegin", `<p class="muted small">${live ? `🛵 ${live} rider${live > 1 ? "s" : ""} sharing live location` : "No rider is sharing location right now (riders turn it on from the rider page)."}</p>`);
  }

  /* ---------- INVENTORY ---------- */
  function renderStock() {
    const q = ($("#stockSearch").value || "").toLowerCase();
    const usedBy = (id) => S.menu.filter((m) => m.recipe && m.recipe[id]).length;
    const rows = S.ingredients.filter((i) => i.name.toLowerCase().includes(q));
    const recent = new Set(S.movements.filter((m) => Date.now() - new Date(m.at) < 5000).map((m) => m.ing));
    $("#stockTable").innerHTML = `<thead><tr><th>Ingredient</th><th>Level</th><th class="num">In stock</th><th class="num">Warn at</th><th class="num">Unit cost</th><th class="num">Stock value</th><th class="num">Used in</th><th></th></tr></thead><tbody>
      ${rows.map((i) => {
        const pct = Math.min(100, (i.stock / Math.max(i.low * 4, 1)) * 100);
        const cls = i.stock <= 0 ? "out" : i.stock <= i.low ? "low" : "";
        return `<tr class="${recent.has(i.id) ? "flash" : ""}"><td><b>${esc(i.name)}</b>${cls ? ` <span class="tag ${cls === "out" ? "cancelled" : "preparing"}">${cls === "out" ? "Out" : "Low"}</span>` : ""}</td>
          <td><span class="lvl"><i class="${cls}" style="width:${pct}%"></i></span></td>
          <td class="num"><b>${fmtQty(i.stock, i.unit)}</b></td><td class="num muted">${fmtQty(i.low, i.unit)}</td>
          <td class="num">${money(i.cost)}/${esc(i.unit)}</td><td class="num">${money(i.stock * i.cost)}</td><td class="num muted">${usedBy(i.id)} items</td>
          <td style="white-space:nowrap"><button class="btn btn-sm btn-orange" data-restock="${i.id}">+ Restock</button> <button class="btn btn-sm btn-ghost" data-count="${i.id}">Count</button> <button class="btn btn-sm btn-ghost" data-editing="${i.id}">Edit</button></td></tr>`;
      }).join("")}</tbody>
      <tfoot><tr><td colspan="5" class="muted">Total value on hand</td><td class="num"><b>${money(S.ingredients.reduce((t, i) => t + Math.max(0, i.stock) * i.cost, 0))}</b></td><td colspan="2"></td></tr></tfoot>`;
    $("#portions").innerHTML = S.menu.filter((m) => !m.hidden).map((m) => ({ m, n: PP.portionsLeft(S, m) })).sort((a, b) => a.n - b.n).map(({ m, n }) => {
      const limit = Object.keys(m.recipe || {}).map(ing).filter(Boolean).sort((a, b) => a.stock / m.recipe[a.id] - b.stock / m.recipe[b.id])[0];
      return `<div class="alert-row"><span>${esc(m.name)}${limit ? ` <span class="muted small">· limited by ${esc(limit.name.toLowerCase())}</span>` : ""}</span><span class="tag ${n < 1 ? "cancelled" : n <= 5 ? "preparing" : "ready"}">${n < 1 ? "Sold out" : n + " left"}</span></div>`;
    }).join("");
    $("#moves").innerHTML = feedHTML(60);
  }

  function restockDlg(id) {
    const i = ing(id);
    dialog(`Restock · ${i.name}`, `
      <p class="muted" style="margin-top:0">Now: <b>${fmtQty(i.stock, i.unit)}</b></p>
      <div class="form-grid"><div class="field"><label>Amount received (${esc(i.unit)})</label><input class="input" id="rQty" type="number" min="0" step="any"></div>
      <div class="field"><label>Cost per ${esc(i.unit)} (₱)</label><input class="input" id="rCost" type="number" min="0" step="any" value="${i.cost}"></div></div>
      <button class="btn btn-orange btn-block" id="rSave">Add to stock</button>`);
    $("#rSave").onclick = async () => { const q = num($("#rQty").value); if (q <= 0) return; if (await run(() => PP.restock(id, q, num($("#rCost").value)), `${i.name} restocked`)) closeDlg(); };
  }
  function countDlg(id) {
    const i = ing(id);
    dialog(`Stock count · ${i.name}`, `
      <p class="muted" style="margin-top:0">Counted the actual stock? Enter it here. The difference is logged (spoilage, mistakes, etc.).</p>
      <div class="field"><label>Actual stock (${esc(i.unit)})</label><input class="input" id="cQty" type="number" step="any" value="${i.stock}"></div>
      <div class="field"><label>Reason</label><select class="input" id="cWhy"><option>count adjust</option><option>spoilage</option><option>staff meal</option><option>mistake</option></select></div>
      <button class="btn btn-orange btn-block" id="cSave">Save count</button>`);
    $("#cSave").onclick = async () => { if (await run(() => PP.setStock(id, num($("#cQty").value), $("#cWhy").value), "Stock updated")) closeDlg(); };
  }
  function ingDlg(id) {
    const i = id ? ing(id) : { id: "", name: "", unit: "pcs", stock: 0, low: 0, cost: 0 };
    const used = id ? S.menu.filter((m) => m.recipe && m.recipe[id]).map((m) => m.name) : [];
    dialog(id ? "Edit ingredient" : "New ingredient", `
      <div class="field"><label>Name</label><input class="input" id="iName" value="${esc(i.name)}"></div>
      <div class="form-grid"><div class="field"><label>Unit</label><input class="input" id="iUnit" value="${esc(i.unit)}" placeholder="pcs, g, ml, cup"></div>
      <div class="field"><label>Cost per unit (₱)</label><input class="input" id="iCost" type="number" step="any" value="${i.cost}"></div>
      <div class="field"><label>Warn when below</label><input class="input" id="iLow" type="number" step="any" value="${i.low}"></div>
      ${id ? "" : `<div class="field"><label>Starting stock</label><input class="input" id="iStock" type="number" step="any" value="0"></div>`}</div>
      ${used.length ? `<p class="muted small">Used in: ${esc(used.join(", "))}</p>` : ""}
      <div style="display:flex;gap:8px">${id && !used.length ? `<button class="btn btn-ghost danger" id="iDel">Delete</button>` : ""}<button class="btn btn-orange" style="flex:1" id="iSave">Save</button></div>`);
    $("#iSave").onclick = async () => {
      const name = $("#iName").value.trim(); if (!name) return;
      const ok = await run(() => PP.update((s) => {
        if (id) Object.assign(s.ingredients.find((x) => x.id === id), { name, unit: $("#iUnit").value.trim(), cost: num($("#iCost").value), low: num($("#iLow").value) });
        else s.ingredients.push({ id: slug(name, s.ingredients), name, unit: $("#iUnit").value.trim() || "pcs", cost: num($("#iCost").value), low: num($("#iLow").value), stock: num($("#iStock").value) });
      }), "Saved");
      if (ok) closeDlg();
    };
    if ($("#iDel")) $("#iDel").onclick = async () => { if (confirm(`Delete ${i.name}?`) && await run(() => PP.update((s) => (s.ingredients = s.ingredients.filter((x) => x.id !== id))), "Deleted")) closeDlg(); };
  }
  const slug = (name, list) => { let b = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "item", id = b, n = 2; while (list.some((x) => x.id === id)) id = b + "-" + n++; return id; };

  /* ---------- PAYOUTS ---------- */
  const iso = (d) => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
  function setPayoutQuick(key) {
    const now = new Date(); let a = dayStart(now);
    if (key === "week") { const wd = (a.getDay() + 6) % 7; a.setDate(a.getDate() - wd); }
    if (key === "month") a.setDate(1);
    $("#pFrom").value = iso(a); $("#pTo").value = iso(now);
  }
  const payoutRange = () => [new Date($("#pFrom").value + "T00:00:00"), new Date($("#pTo").value + "T23:59:59")];
  function payoutTargets() {
    const t = S.settings.payoutSplit.map((p) => ({ key: p.id, label: p.label }));
    S.settings.staff.forEach((st) => t.push({ key: "staff:" + st.id, label: "Staff · " + st.name }));
    riders().forEach((r) => t.push({ key: "rider:" + r.id, label: "Rider · " + r.name + " (delivery fees)" }));
    return t;
  }
  let rangeLoading = false;
  function renderPayout() {
    if (!$("#pFrom").value) setPayoutQuick("week");
    const r = payoutRange();
    const lf = PP.loadedFrom();
    if (lf && r[0] < lf && !rangeLoading) {   // older than what's in memory → fetch just that period once
      rangeLoading = true;
      $("#pKpis").innerHTML = `<p class="muted">Loading older orders…</p>`;
      PP.ensureRange(r[0]).catch((e) => toast("⚠ " + e.message)).finally(() => { rangeLoading = false; renderPayout(); });
      return;
    }
    const done = completedIn(r);
    const sales = done.reduce((t, o) => t + o.subtotal, 0);
    const delivery = done.reduce((t, o) => t + (o.deliveryFee || 0), 0);
    const cogs = done.reduce((t, o) => t + o.cost, 0);
    const fees = done.filter((o) => o.customer.payment === "GCash").reduce((t, o) => t + o.total, 0) * (num(S.settings.gcashFeePct) / 100);
    const profit = sales - cogs - fees;
    const paid = S.payouts.filter((p) => inRange(p.at, r));
    const paidTotal = paid.reduce((t, p) => t + p.amount, 0);
    const paidTo = (key) => paid.filter((p) => p.to === key).reduce((t, p) => t + p.amount, 0);

    $("#pKpis").innerHTML = [
      ["Sales", money(sales), `${done.length} completed orders`],
      ["Set aside to restock", money(cogs), "ingredient cost of what you sold"],
      ["Profit to split", money(Math.max(0, profit)), sales ? Math.round((profit / sales) * 100) + "% of sales" : "—", true],
      ["Already paid out", money(paidTotal), `${paid.length} payout${paid.length === 1 ? "" : "s"} logged`]
    ].map(([l, v, s, a]) => `<div class="kpi ${a ? "accent" : ""}"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></div>`).join("");

    const byRider = {}; done.filter((o) => o.rider && o.deliveryFee).forEach((o) => (byRider[o.rider] = (byRider[o.rider] || 0) + o.deliveryFee));
    $("#waterfall").innerHTML = `
      <div class="wf-row"><span>Food &amp; drink sales</span><b>${money(sales)}</b></div>
      <div class="wf-row"><span>Ingredient cost <span class="muted small">→ keep for restocking</span></span><b class="minus">− ${money(cogs)}</b></div>
      ${num(S.settings.gcashFeePct) ? `<div class="wf-row"><span>GCash fees (${S.settings.gcashFeePct}%)</span><b class="minus">− ${money(fees)}</b></div>` : ""}
      <div class="wf-row total"><span>Profit to split</span><span>${money(profit)}</span></div>
      ${delivery ? `<p class="muted small">Delivery fees collected: <b>${money(delivery)}</b> — not counted in profit, goes to riders:${Object.entries(byRider).map(([id, v]) => `<br>↳ ${esc((riderOf(id) || { name: id }).name)}: ${money(v)}${paidTo("rider:" + id) ? ` · paid ${money(paidTo("rider:" + id))}` : ""}`).join("") || " (no rider assigned)"}</p>` : ""}
      ${profit <= 0 ? `<p class="small" style="color:var(--red)">No profit to split in this period yet.</p>` : ""}`;

    const pos = Math.max(0, profit);
    const weightSum = S.settings.staff.reduce((t, s) => t + num(s.weight), 0) || 1;
    $("#split").innerHTML = S.settings.payoutSplit.map((p) => {
      const amt = (pos * num(p.pct)) / 100;
      const got = paidTo(p.id) + (p.id === "staff" ? S.settings.staff.reduce((t, st) => t + paidTo("staff:" + st.id), 0) : 0);
      const staffRows = p.id === "staff" ? S.settings.staff.map((st) => `<div class="sub">↳ ${esc(st.name)}: <b>${money((amt * num(st.weight)) / weightSum)}</b>${paidTo("staff:" + st.id) ? ` · paid ${money(paidTo("staff:" + st.id))}` : ""}</div>`).join("") : "";
      return `<div class="split-row"><span>${esc(p.label)} <span class="muted small">${p.pct}%</span></span><b>${money(amt)}</b>
        <div class="bar"><i style="width:${amt ? Math.min(100, (got / amt) * 100) : 0}%"></i></div>
        <div class="sub">Paid ${money(got)} · remaining <b>${money(Math.max(0, amt - got))}</b></div>${staffRows}</div>`;
    }).join("");

    const targets = payoutTargets();
    const sel = $("#payTo"); const cur = sel.value;
    sel.innerHTML = targets.map((t) => `<option value="${esc(t.key)}">${esc(t.label)}</option>`).join("");
    if (cur) sel.value = cur;
    const lbl = (k) => (targets.find((t) => t.key === k) || { label: k }).label;
    $("#payLog").innerHTML = S.payouts.length ? `<table class="tbl"><thead><tr><th>Date</th><th>To</th><th>Note</th><th class="num">Amount</th><th></th></tr></thead><tbody>
      ${S.payouts.slice(0, 100).map((p) => `<tr><td>${dateTime(p.at)}</td><td>${esc(lbl(p.to))}</td><td class="muted">${esc(p.note || "")}</td><td class="num"><b>${money(p.amount)}</b></td><td><button class="link" data-delpay="${p.id}">remove</button></td></tr>`).join("")}</tbody></table>`
      : `<p class="muted">No payouts recorded yet.</p>`;
  }

  /* ---------- MENU ---------- */
  function renderMenuTab() {
    const cat = (id) => (S.categories.find((c) => c.id === id) || {}).label || id;
    $("#menuTable").innerHTML = `<thead><tr><th></th><th>Item</th><th>Category</th><th class="num">Price</th><th class="num">Cost / serving</th><th class="num">Margin</th><th class="num">Can make</th><th>Status</th></tr></thead><tbody>
      ${S.menu.map((m) => {
        const c = PP.costOf(S, m.recipe || {}); const left = PP.portionsLeft(S, m);
        return `<tr class="click" data-edititem="${m.id}"><td><img src="${esc(m.img)}" alt=""></td>
          <td><b>${esc(m.name)}</b>${m.verified === false ? ` <span class="tag preparing">check price</span>` : ""}${m.badge ? ` <span class="tag new">${esc(m.badge)}</span>` : ""}</td>
          <td>${esc(cat(m.cat))}</td><td class="num"><b>${money(m.price)}</b></td><td class="num muted">${money(c)}</td>
          <td class="num">${m.price ? Math.round(((m.price - c) / m.price) * 100) : 0}%</td><td class="num">${left}</td>
          <td>${m.hidden ? `<span class="tag">Hidden</span>` : m.soldOut || left < 1 ? `<span class="tag cancelled">Sold out</span>` : `<span class="tag ready">On sale</span>`}</td></tr>`;
      }).join("")}</tbody>`;
    $("#addonTable").innerHTML = `<thead><tr><th>Add-on</th><th class="num">Price</th><th class="num">Cost</th><th>Status</th></tr></thead><tbody>
      ${S.addons.map((a) => `<tr class="click" data-editaddon="${a.id}"><td>${esc(a.name)}${a.verified === false ? ` <span class="tag preparing">check price</span>` : ""}</td><td class="num">${money(a.price)}</td><td class="num muted">${money(PP.costOf(S, a.recipe || {}))}</td><td>${a.hidden ? `<span class="tag">Hidden</span>` : `<span class="tag ready">On</span>`}</td></tr>`).join("")}</tbody>`;
  }
  function recipeRow(k = "", v = "") {
    return `<div class="recipe-row"><select class="input" data-rk>${S.ingredients.map((i) => `<option value="${i.id}" ${i.id === k ? "selected" : ""}>${esc(i.name)} (${esc(i.unit)})</option>`).join("")}</select>
      <input class="input" type="number" step="any" min="0" data-rv value="${v}"><button type="button" class="icon-btn" data-rmrow aria-label="Remove">×</button></div>`;
  }
  // Short name for a photo in the list: uploaded photos show as "Uploaded: <name>".
  function photoLabel(p) {
    const s = String(p || "");
    if (s.includes("/menu-photos/")) return "Uploaded: " + s.split("/").pop().replace(/-\d{10,}\.jpg$/, "");
    return s.replace(/^assets\/img\//, "");
  }
  function itemDlg(id) {
    const m = id ? S.menu.find((x) => x.id === id) : { name: "", cat: S.categories[0].id, price: 0, desc: "", img: IMAGES[0], recipe: {}, badge: "" };
    const imgOpts = [...new Set([...IMAGES, m.img])];
    dialog(id ? "Edit menu item" : "New menu item", `
      <div class="form-grid"><div class="field"><label>Name</label><input class="input" id="mName" value="${esc(m.name)}"></div>
      <div class="field"><label>Price (₱)</label><input class="input" id="mPrice" type="number" step="any" value="${m.price}"></div>
      <div class="field"><label>Category</label><select class="input" id="mCat">${S.categories.map((c) => `<option value="${c.id}" ${c.id === m.cat ? "selected" : ""}>${esc(c.label)}</option>`).join("")}</select></div>
      <div class="field"><label>Badge (optional)</label><input class="input" id="mBadge" value="${esc(m.badge || "")}" placeholder="Best seller, New…"></div></div>
      <div class="field"><label>Description</label><textarea class="input" id="mDesc" rows="2">${esc(m.desc)}</textarea></div>
      <div class="field"><label>Photo</label><div style="display:flex;gap:8px;align-items:center"><img id="mPrev" src="${esc(m.img)}" style="width:56px;height:56px;border-radius:10px;object-fit:cover">
        <select class="input" id="mImg">${imgOpts.map((p) => `<option value="${esc(p)}" ${p === m.img ? "selected" : ""}>${esc(photoLabel(p))}</option>`).join("")}<option value="__custom">Other file / link…</option></select></div>
        <input type="file" id="mFile" accept="image/*" hidden>
        <button type="button" class="btn btn-ghost" id="mUpload" style="margin-top:8px">📷 Add photo (phone or computer)</button>
        <span class="muted small" id="mUpMsg">On a phone: take a picture or pick one from your gallery. On a computer: pick a file. It is resized automatically.</span></div>
      <div class="field"><label>Recipe — ingredients used per order <span class="muted">(this is what gets deducted)</span></label><div id="mRecipe">${Object.entries(m.recipe || {}).map(([k, v]) => recipeRow(k, v)).join("")}</div>
        <button type="button" class="link" id="mAddRow">+ add ingredient</button></div>
      <label class="check"><span>Price checked</span><input type="checkbox" id="mVer" ${m.verified === false ? "" : "checked"}></label>
      <label class="check"><span>Mark as sold out</span><input type="checkbox" id="mSold" ${m.soldOut ? "checked" : ""}></label>
      <label class="check"><span>Hide from the shop</span><input type="checkbox" id="mHide" ${m.hidden ? "checked" : ""}></label>
      <div style="display:flex;gap:8px;margin-top:14px">${id ? `<button class="btn btn-ghost danger" id="mDel">Delete</button>` : ""}<button class="btn btn-orange" style="flex:1" id="mSave">Save</button></div>`);
    $("#mImg").onchange = (e) => {
      if (e.target.value === "__custom") { const p = prompt("Photo file name (in assets/img/) or full https:// link:", "assets/img/"); if (p) { e.target.insertAdjacentHTML("afterbegin", `<option value="${esc(p)}">${esc(photoLabel(p))}</option>`); e.target.value = p; } else e.target.value = m.img; }
      $("#mPrev").src = e.target.value;
    };
    $("#mUpload").onclick = () => $("#mFile").click();
    $("#mFile").onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = ""; if (!f) return;
      const btn = $("#mUpload"), msg = $("#mUpMsg"); btn.disabled = true; btn.textContent = "Uploading…";
      try {
        const url = await PP.uploadPhoto(f, $("#mName").value || m.name);
        $("#mImg").insertAdjacentHTML("afterbegin", `<option value="${esc(url)}">${esc("New photo: " + f.name)}</option>`);
        $("#mImg").value = url; $("#mPrev").src = url;
        msg.textContent = "Photo uploaded. Press Save to use it.";
      } catch (err) { msg.textContent = "Upload failed: " + (err.message || err); }
      btn.disabled = false; btn.textContent = "📷 Add photo (phone or computer)";
    };
    $("#mAddRow").onclick = () => $("#mRecipe").insertAdjacentHTML("beforeend", recipeRow());
    $("#mRecipe").onclick = (e) => { if (e.target.matches("[data-rmrow]")) e.target.parentElement.remove(); };
    $("#mSave").onclick = async () => {
      const name = $("#mName").value.trim(); if (!name) return;
      const recipe = {}; $$(".recipe-row", $("#mRecipe")).forEach((r) => { const k = $("[data-rk]", r).value, v = num($("[data-rv]", r).value); if (v > 0) recipe[k] = (recipe[k] || 0) + v; });
      const data = { name, price: num($("#mPrice").value), cat: $("#mCat").value, badge: $("#mBadge").value.trim(), desc: $("#mDesc").value.trim(),
        img: $("#mImg").value, recipe, verified: $("#mVer").checked, soldOut: $("#mSold").checked, hidden: $("#mHide").checked };
      if (await run(() => PP.update((s) => { if (id) Object.assign(s.menu.find((x) => x.id === id), data); else s.menu.push({ id: slug(name, s.menu), ...data }); }), "Menu updated")) closeDlg();
    };
    if ($("#mDel")) $("#mDel").onclick = async () => { if (confirm(`Delete ${m.name} from the menu?`) && await run(() => PP.update((s) => (s.menu = s.menu.filter((x) => x.id !== id))), "Deleted")) closeDlg(); };
  }
  function addonDlg(id) {
    const a = S.addons.find((x) => x.id === id);
    dialog("Edit add-on", `
      <div class="form-grid"><div class="field"><label>Name</label><input class="input" id="aName" value="${esc(a.name)}"></div>
      <div class="field"><label>Price (₱)</label><input class="input" id="aPrice" type="number" step="any" value="${a.price}"></div></div>
      <label class="check"><span>Hide from the shop</span><input type="checkbox" id="aHide" ${a.hidden ? "checked" : ""}></label>
      <button class="btn btn-orange btn-block" style="margin-top:14px" id="aSave">Save</button>`);
    $("#aSave").onclick = async () => { if (await run(() => PP.update((s) => Object.assign(s.addons.find((x) => x.id === id), { name: $("#aName").value.trim() || a.name, price: num($("#aPrice").value), hidden: $("#aHide").checked, verified: true })), "Saved")) closeDlg(); };
  }

  /* ---------- SETTINGS ---------- */
  const fld = (id, label, val, type = "text", extra = "") => `<div class="field"><label for="${id}">${label}</label><input class="input" id="${id}" type="${type}" value="${esc(val ?? "")}" ${extra}></div>`;
  let storeMap, storeMarker;
  function renderSettings() {
    const b = S.business, st = S.settings, d = st.delivery || {};
    $("#bizFields").innerHTML = fld("bName", "Business name", b.name) + fld("bTag", "Tagline", b.tagline) + fld("bAddr", "Address", b.address) +
      `<div class="form-grid">${fld("bHours", "Hours text", b.hours)}${fld("bPhone", "Phone", b.phone)}${fld("bOpen", "Opens (24h, e.g. 16)", b.openHour, "number")}${fld("bClose", "Closes (24h, 24 = midnight)", b.closeHour, "number")}</div>` +
      fld("bFb", "Facebook link", b.facebook, "url") + `<div class="form-grid">${fld("bIg", "Instagram link", b.instagram, "url")}${fld("bIgH", "Instagram handle", b.instagramHandle)}</div>`;
    $("#setFields").innerHTML = `<div class="form-grid">${fld("sGc", "GCash number shown to customers", st.gcashNumber)}${fld("sGcFee", "GCash fee you pay (%)", st.gcashFeePct, "number", 'step="any"')}</div>
      <label class="check"><span>Accept orders when closed</span><input type="checkbox" id="sClosed" ${st.acceptOrdersWhenClosed ? "checked" : ""}></label><br>`;
    $("#delFields").innerHTML = `<div class="form-grid">${fld("dBase", "Base fee (₱)", d.baseFee, "number", 'step="any"')}${fld("dInc", "Km included in base", d.includedKm, "number", 'step="any"')}
      ${fld("dPer", "Price per extra km (₱)", d.perKm, "number", 'step="any"')}${fld("dMax", "Max delivery distance (km)", d.maxKm, "number", 'step="any"')}</div>
      ${fld("dRoad", "Road factor (straight-line km × this ≈ road km)", d.roadFactor, "number", 'step="0.05"')}
      <p class="muted small" id="dEx"></p>`;
    const ex = () => { const base = num($("#dBase").value), inc = num($("#dInc").value), per = num($("#dPer").value); $("#dEx").textContent = `Example: 3 km → ${money(base + per * Math.max(0, Math.ceil(3 - inc)))} · 5 km → ${money(base + per * Math.max(0, Math.ceil(5 - inc)))}`; };
    $("#delFields").oninput = ex; ex();
    $("#splitFields").innerHTML = st.payoutSplit.map((p) => `<div class="recipe-row" style="grid-template-columns:1fr 90px"><input class="input" data-sl="${p.id}" value="${esc(p.label)}"><input class="input" type="number" step="any" data-sp="${p.id}" value="${p.pct}"></div>`).join("");
    $("#staffFields").innerHTML = st.staff.map(staffRow).join("");
    $("#riderFields").innerHTML = riders().map(riderRow).join("");
    sumSplit();
    if (window.L) {
      if (storeMap) storeMap.remove();
      storeMap = L.map("storeMap").setView([st.store.lat, st.store.lng], 16);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(storeMap);
      storeMarker = L.marker([st.store.lat, st.store.lng], { draggable: true, icon: L.divIcon({ className: "pin-store", html: "<img src='assets/img/logo.png' alt=''>", iconSize: [34, 34] }) }).addTo(storeMap);
      storeMap.on("click", (e) => storeMarker.setLatLng(e.latlng));
      setTimeout(() => storeMap.invalidateSize(), 100);
    }
  }
  const staffRow = (s) => `<div class="recipe-row" data-staff="${esc(s.id)}"><input class="input" data-sn value="${esc(s.name)}" placeholder="Name"><input class="input" type="number" step="any" min="0" data-sw value="${s.weight}" title="Share weight (1 = equal)"><button type="button" class="icon-btn" data-rmrow aria-label="Remove">×</button></div>`;
  const riderRow = (r) => `<div class="recipe-row" style="grid-template-columns:1fr 1fr 1.3fr 36px" data-rider="${esc(r.id)}"><input class="input" data-rn value="${esc(r.name)}" placeholder="Name"><input class="input" data-rp value="${esc(r.phone || "")}" placeholder="09XX XXX XXXX"><input class="input" data-re value="${esc(r.username || PP.toUsername(r.email || ""))}" placeholder="username (e.g. rider1)" autocapitalize="none"><button type="button" class="icon-btn" data-rmrow aria-label="Remove">×</button></div>`;
  function sumSplit() { const t = $$("[data-sp]").reduce((a, i) => a + num(i.value), 0); $("#splitSum").textContent = `Total ${t}%`; $("#splitSum").style.color = t === 100 ? "var(--green)" : "var(--red)"; return t; }

  $("#bizForm").addEventListener("submit", (e) => {
    e.preventDefault();
    run(() => PP.update((s) => Object.assign(s.business, { name: $("#bName").value, tagline: $("#bTag").value, address: $("#bAddr").value, hours: $("#bHours").value, phone: $("#bPhone").value,
      openHour: num($("#bOpen").value), closeHour: num($("#bClose").value), facebook: $("#bFb").value, instagram: $("#bIg").value, instagramHandle: $("#bIgH").value })), "Business details saved");
  });
  $("#setForm").addEventListener("submit", (e) => {
    e.preventDefault();
    run(() => PP.update((s) => Object.assign(s.settings, { gcashNumber: $("#sGc").value, gcashFeePct: num($("#sGcFee").value), acceptOrdersWhenClosed: $("#sClosed").checked })), "Settings saved");
  });
  $("#delForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const ll = storeMarker ? storeMarker.getLatLng() : S.settings.store;
    run(() => PP.update((s) => {
      s.settings.delivery = { baseFee: num($("#dBase").value), includedKm: num($("#dInc").value), perKm: num($("#dPer").value), maxKm: num($("#dMax").value), roadFactor: num($("#dRoad").value) || 1.3 };
      s.settings.store = { lat: +(+ll.lat).toFixed(6), lng: +(+ll.lng).toFixed(6) };
    }), "Delivery settings saved");
  });
  $("#addRider").onclick = () => $("#riderFields").insertAdjacentHTML("beforeend", riderRow({ id: "r" + Date.now().toString(36), name: "", phone: "", email: "" }));
  $("#riderForm").addEventListener("click", (e) => { if (e.target.matches("[data-rmrow]")) e.target.parentElement.remove(); });
  $("#riderForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const list = $$("[data-rider]").map((r) => ({ id: r.dataset.rider, name: $("[data-rn]", r).value.trim(), phone: $("[data-rp]", r).value.trim(), username: PP.toUsername(PP.toEmail($("[data-re]", r).value)) })).filter((x) => x.name);
    run(() => PP.update((s) => (s.settings.riders = list)), "Riders saved");
  });
  $("#splitForm").addEventListener("input", (e) => { if (e.target.matches("[data-sp]")) sumSplit(); });
  $("#splitForm").addEventListener("click", (e) => { if (e.target.matches("[data-rmrow]")) e.target.parentElement.remove(); });
  $("#addStaff").onclick = () => $("#staffFields").insertAdjacentHTML("beforeend", staffRow({ id: "s" + Date.now().toString(36), name: "", weight: 1 }));
  $("#splitForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (sumSplit() !== 100) return toast("The split must add up to 100%");
    const split = S.settings.payoutSplit.map((p) => ({ ...p, label: $(`[data-sl="${p.id}"]`).value, pct: num($(`[data-sp="${p.id}"]`).value) }));
    const staff = $$("[data-staff]").map((r) => ({ id: r.dataset.staff, name: $("[data-sn]", r).value.trim(), weight: num($("[data-sw]", r).value) })).filter((x) => x.name);
    run(() => PP.update((s) => { s.settings.payoutSplit = split; s.settings.staff = staff; }), "Payout split saved");
  });

  $("#exportBtn").onclick = () => {
    const blob = new Blob([PP.exportJSON()], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `pepper-point-backup-${iso(new Date())}.json`; a.click();
  };
  $("#importFile").onchange = async (e) => { const f = e.target.files[0]; if (!f) return; if (confirm("Replace the menu, prices and ingredients with the ones in this backup? (Orders are not touched.)")) await run(async () => PP.importCatalog(await f.text()), "Menu restored"); e.target.value = ""; renderSettings(); };
  $("#resetCat").onclick = () => { if (confirm("Reload menu, prices AND stock levels from config.js? Orders and payouts are kept.")) run(() => PP.resetCatalog(), "Menu reloaded").then(renderSettings); };
  $("#resetAll").onclick = () => { if (prompt('This permanently deletes ALL orders, stock history and payouts in the database. Type DELETE to confirm.') === "DELETE") run(() => PP.resetActivity(), "All orders & history deleted").then(() => (known = new Set())); };

  /* ---------- dialog / toast ---------- */
  function dialog(title, html) { $("#dlgTitle").textContent = title; $("#dlgBody").innerHTML = html; $("#scrim").classList.add("show"); $("#dlg").classList.add("show"); const f = $("#dlgBody input, #dlgBody select, #dlgBody textarea"); if (f) f.focus(); }
  function closeDlg() { $("#scrim").classList.remove("show"); $("#dlg").classList.remove("show"); }
  let tt; function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), 3000); }

  /* ---------- events ---------- */
  document.addEventListener("click", (e) => {
    const t = e.target.closest("button, tr, .scrim");
    if (!t) return;
    if (t.matches("[data-close], .scrim")) return closeDlg();
    if (t.dataset.tab) return go(t.dataset.tab);
    if (t.dataset.goto) return go(t.dataset.goto);
    if (t.dataset.f) { orderFilter = t.dataset.f; return renderOrders(); }
    if (t.dataset.status) { if (t.dataset.status === "cancelled" && !confirm("Cancel this order? Its ingredients go back into stock.")) return; t.disabled = true; return run(() => PP.setStatus(t.dataset.id, t.dataset.status), `Order → ${STATUS[t.dataset.status]}`); }
    if (t.dataset.restock) return restockDlg(t.dataset.restock);
    if (t.dataset.count) return countDlg(t.dataset.count);
    if (t.dataset.editing) return ingDlg(t.dataset.editing);
    if (t.dataset.edititem) return itemDlg(t.dataset.edititem);
    if (t.dataset.editaddon) return addonDlg(t.dataset.editaddon);
    if (t.dataset.msg) return messageDlg(t.dataset.msg);
    if (t.dataset.delpay) { if (confirm("Remove this payout entry?")) run(() => PP.deletePayout(t.dataset.delpay)); return; }
    if (t.id === "manualOrder") return walkIn();
    if (t.id === "addIng") return ingDlg();
    if (t.id === "addItem") return itemDlg();
  });
  document.addEventListener("change", async (e) => {
    const sel = e.target.closest("[data-assign]");
    if (sel) {
      const ok = await run(() => PP.assignRider(sel.dataset.assign, sel.value), sel.value ? "Rider assigned — they'll see it on the rider page" : "Rider removed");
      if (ok && sel.value) messageDlg(sel.dataset.assign);
    }
  });
  $("#dashRange").addEventListener("change", renderDash);
  $("#stockSearch").addEventListener("input", renderStock);
  $("#pQuick").addEventListener("change", (e) => { setPayoutQuick(e.target.value); renderPayout(); });
  ["#pFrom", "#pTo"].forEach((s) => $(s).addEventListener("change", () => { $$("#pQuick input").forEach((i) => (i.checked = false)); renderPayout(); }));
  $("#payForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const amount = num($("#payAmt").value); if (amount <= 0) return toast("Enter an amount");
    if (await run(() => PP.recordPayout({ to: $("#payTo").value, amount, note: $("#payNote").value.trim() }), "Payout recorded")) { $("#payAmt").value = ""; $("#payNote").value = ""; }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDlg(); });

  /* ---------- live updates ---------- */
  function badges() {
    const n = S.orders.filter((o) => o.status === "new").length;
    const l = S.ingredients.filter((i) => i.stock <= i.low).length;
    const d = activeDeliveries().filter((o) => !o.rider).length;
    $("#newBadge").textContent = n; $("#newBadge").classList.toggle("hidden", !n);
    $("#lowBadge").textContent = l; $("#lowBadge").classList.toggle("hidden", !l);
    $("#delBadge").textContent = d; $("#delBadge").classList.toggle("hidden", !d);
    document.title = (n ? `(${n}) ` : "") + "Pepper Point · Admin";
  }
  function renderAll() {
    if (!started) return;
    S = PP.get();
    badges();
    const dlgOpen = $("#dlg").classList.contains("show");
    if (tab === "dash") renderDash();
    if (tab === "orders" && !(dlgOpen && false)) renderOrders();
    if (tab === "delivery") renderDeliveries();
    if (tab === "stock") renderStock();
    if (tab === "payout") renderPayout();
    if (tab === "menu") renderMenuTab();
  }
  PP.onChange((ev) => {
    if (!started) return;
    if (ev && ev.type === "error") return toast("⚠ Connection problem: " + ev.message);
    if (ev && ev.type === "live") { $("#liveDot").style.opacity = ev.status === "SUBSCRIBED" ? 1 : 0.4; return; }
    S = PP.get();
    const added = S.orders.filter((o) => !known.has(o.id));
    added.forEach((o) => { known.add(o.id); fresh.add(o.id); setTimeout(() => fresh.delete(o.id), 6000); });
    if (added.length) { beep(); toast(`🔔 New order ${added[0].no} — ${added[0].customer.name}${added[0].customer.type === "Delivery" ? " (delivery)" : ""}`); }
    $("#liveDot").classList.remove("pulse"); void $("#liveDot").offsetWidth; $("#liveDot").classList.add("pulse");
    if (ev && ev.type === "locations") { if (tab === "delivery") renderDeliveries(); return; }
    renderAll();
  });
  setInterval(() => { if (!$("#dlg").classList.contains("show")) renderAll(); }, 30000);

  start();
})();
