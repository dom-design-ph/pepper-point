/* =====================================================================
   PEPPER POINT — DATA LAYER (Supabase)
   ---------------------------------------------------------------------
   Shop (customers): reads the menu + stock, places orders, tracks one
   order by its id. Customers can never read other people's orders.
   Dashboard (staff, signed in): reads and edits everything, live.
   All money/stock maths for orders runs inside the database
   (see supabase/schema.sql → place_order) so prices can't be tampered with.
   ===================================================================== */
(function () {
  const cfg = window.PP_SUPABASE || {};
  const configured = cfg.url && !/PASTE_/.test(cfg.url) && cfg.anonKey && !/PASTE_/.test(cfg.anonKey);
  const sb = configured ? window.supabase.createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true, storageKey: "pp-auth" } }) : null;

  const listeners = new Set();
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const D = window.PP_DEFAULTS;
  const PUBLIC_SETTINGS = ["currency", "store", "delivery", "gcashNumber", "acceptOrdersWhenClosed"];

  let S = { ...clone(D), orders: [], movements: [], payouts: [] };
  let staff = false;
  let channel = null;

  const emit = (ev) => listeners.forEach((fn) => { try { fn(ev || { type: "change" }); } catch (e) { console.error(e); } });
  const fail = (error) => { if (error) throw new Error(error.message || String(error)); };

  /* ---------- mapping rows ⇄ app objects ---------- */
  const mapOrder = (r) => ({ id: r.id, no: r.no, createdAt: r.created_at, status: r.status, customer: r.customer, lines: r.lines,
    subtotal: +r.subtotal, deliveryFee: +r.delivery_fee, total: +r.total, cost: +r.cost, usage: r.usage, history: r.history,
    rider: r.rider, riderState: r.rider_state });
  const mapMove = (r) => ({ id: r.id, at: r.at, ing: r.ing, qty: +r.qty, reason: r.reason, ref: r.ref });
  const mapPay = (r) => ({ id: r.id, at: r.at, to: r.to_key, amount: +r.amount, note: r.note });
  const mapIng = (r) => ({ id: r.id, name: r.name, unit: r.unit, stock: +r.stock, low: +r.low, cost: +r.cost, sort: r.sort });

  function applyCatalog(data, priv) {
    if (!data) return;
    S.business = data.business || D.business;
    S.categories = data.categories || D.categories;
    S.menu = data.menu || D.menu;
    S.addons = data.addons || D.addons;
    S.settings = { ...D.settings, ...(data.settings || {}), ...(priv || {}) };
    delete S.settings.adminPin;
  }

  /* ---------- loading ---------- */
  async function loadPublic() {
    const [cat, ing] = await Promise.all([
      sb.from("catalog").select("data").eq("id", 1).maybeSingle(),
      sb.from("ingredients").select("id, stock")
    ]);
    fail(cat.error); fail(ing.error);
    applyCatalog(cat.data && cat.data.data);
    const stock = {}; (ing.data || []).forEach((r) => (stock[r.id] = +r.stock));
    // customers only get stock numbers; keep names/units from defaults for display
    const known = new Map(D.ingredients.map((i) => [i.id, i]));
    S.ingredients = Object.keys(stock).map((id) => ({ ...(known.get(id) || { id, name: id, unit: "", low: 0, cost: 0 }), stock: stock[id] }));
    S.ready = !!(cat.data);
  }

  async function loadStaff() {
    const since = new Date(); since.setDate(since.getDate() - 120);
    const [cat, priv, ing, ord, mov, pay, loc] = await Promise.all([
      sb.from("catalog").select("data").eq("id", 1).maybeSingle(),
      sb.from("private_settings").select("data").eq("id", 1).maybeSingle(),
      sb.from("ingredients").select("*").order("sort").order("name"),
      sb.from("orders").select("*").gte("created_at", since.toISOString()).order("created_at", { ascending: false }).limit(2000),
      sb.from("movements").select("*").order("at", { ascending: false }).limit(400),
      sb.from("payouts").select("*").order("at", { ascending: false }).limit(1000),
      sb.from("rider_locations").select("*")
    ]);
    [cat, priv, ing, ord, mov, pay, loc].forEach((r) => fail(r.error));
    S.riderLocations = (loc.data || []).map((r) => ({ rider: r.rider_id, lat: r.lat, lng: r.lng, at: r.at }));
    if (!cat.data) { await seed(); return loadStaff(); }   // first sign-in: copy config.js into the database
    applyCatalog(cat.data.data, priv.data && priv.data.data);
    S.ingredients = ing.data.map(mapIng);
    S.orders = ord.data.map(mapOrder);
    S.movements = mov.data.map(mapMove);
    S.payouts = pay.data.map(mapPay);
    S.ready = true;
  }

  async function seed() {
    await writeCatalog(clone(D));
    const rows = D.ingredients.map((i, n) => ({ id: i.id, name: i.name, unit: i.unit, stock: i.stock, low: i.low, cost: i.cost, sort: n }));
    const r = await sb.from("ingredients").upsert(rows); fail(r.error);
  }

  async function writeCatalog(src) {
    const pub = {}; PUBLIC_SETTINGS.forEach((k) => (pub[k] = src.settings[k]));
    const priv = { gcashFeePct: src.settings.gcashFeePct, payoutSplit: src.settings.payoutSplit, staff: src.settings.staff, riders: src.settings.riders || [] };
    const a = await sb.from("catalog").upsert({ id: 1, data: { business: src.business, categories: src.categories, menu: src.menu, addons: src.addons, settings: pub }, updated_at: new Date().toISOString() });
    fail(a.error);
    const b = await sb.from("private_settings").upsert({ id: 1, data: priv, updated_at: new Date().toISOString() });
    fail(b.error);
  }

  async function reload(ev) {
    try { staff ? await loadStaff() : await loadPublic(); emit(ev); }
    catch (e) { console.error("Reload failed", e); emit({ type: "error", message: e.message }); }
  }

  let t; const reloadSoon = (ev) => { clearTimeout(t); t = setTimeout(() => reload(ev), 250); };
  async function refreshLocations() {
    const r = await sb.from("rider_locations").select("*");
    if (r.error) return;
    S.riderLocations = r.data.map((x) => ({ rider: x.rider_id, lat: x.lat, lng: x.lng, at: x.at }));
    emit({ type: "locations" });
  }

  function subscribeStaff() {
    if (channel) sb.removeChannel(channel);
    channel = sb.channel("pp-staff");
    ["orders", "ingredients", "movements", "payouts", "catalog", "private_settings", "rider_locations"].forEach((table) =>
      channel.on("postgres_changes", { event: "*", schema: "public", table }, (p) => {
        if (table === "rider_locations") return refreshLocations();
        reloadSoon({ type: table === "orders" && p.eventType === "INSERT" ? "order:new" : "change", table });
      }));
    channel.subscribe((status) => emit({ type: "live", status }));
  }

  /* ---------- pure helpers (same maths as the database) ---------- */
  function ingMap() { const m = {}; S.ingredients.forEach((i) => (m[i.id] = i)); return m; }
  function usageFor(s, lines) {
    const use = {};
    const add = (recipe, n) => Object.entries(recipe || {}).forEach(([k, v]) => (use[k] = (use[k] || 0) + v * n));
    lines.forEach((l) => {
      const item = s.menu.find((m) => m.id === l.itemId);
      if (item) add(item.recipe, l.qty);
      (l.addons || []).forEach((aid) => { const a = s.addons.find((x) => x.id === aid); if (a) add(a.recipe, l.qty); });
    });
    return use;
  }
  function costOf(s, use) { const m = ingMap(); return Object.entries(use).reduce((t, [k, v]) => t + (m[k] ? m[k].cost * v : 0), 0); }
  function portionsLeft(s, item) {
    const m = ingMap(); let min = Infinity;
    Object.entries(item.recipe || {}).forEach(([k, v]) => { if (m[k] && v > 0) min = Math.min(min, Math.floor(m[k].stock / v)); });
    return min === Infinity ? 99 : min;
  }

  /* ---------- public API ---------- */
  const PP = {
    configured,
    get: () => S,
    isStaff: () => staff,
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    usageFor, costOf, portionsLeft,

    money(n) {
      const c = (S.settings && S.settings.currency) || "₱";
      const v = Math.round((+n || 0) * 100) / 100; const dec = Number.isInteger(v) ? 0 : 2;
      return c + v.toLocaleString("en-PH", { minimumFractionDigits: dec, maximumFractionDigits: dec });
    },
    isOpen(s, d = new Date()) {
      const b = (s || S).business; const h = d.getHours() + d.getMinutes() / 60;
      return b.closeHour > b.openHour ? h >= b.openHour && h < b.closeHour : h >= b.openHour || h < b.closeHour;
    },
    lineUnitPrice(s, line) {
      const item = s.menu.find((m) => m.id === line.itemId);
      return (item ? item.price : 0) + (line.addons || []).reduce((t, aid) => t + ((s.addons.find((a) => a.id === aid) || {}).price || 0), 0);
    },

    /* shop */
    async initShop() {
      if (!sb) throw new Error("Database not connected yet (see assets/js/supabase-config.js).");
      await loadPublic();
      setInterval(() => { if (document.visibilityState === "visible") reload({ type: "poll" }); }, 20000);
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reload({ type: "poll" }); });
      return S;
    },
    async placeOrder(customer, lines) {
      const { data, error } = await sb.rpc("place_order", { p_customer: customer, p_lines: lines });
      fail(error); reload({ type: "order:placed" }); return data;
    },
    async fetchOrder(id) {
      const { data, error } = await sb.rpc("get_order", { p_id: id }); fail(error); return data;
    },

    /* staff */
    async session() { if (!sb) return null; const { data } = await sb.auth.getSession(); return data.session; },
    // Staff/riders sign in with a plain username ("owner", "rider1"). Behind the scenes the
    // account is <username>@pepperpoint.local (create it like that in Supabase → Authentication → Users).
    USER_DOMAIN: "pepperpoint.local",
    toEmail(u) { u = String(u || "").trim().toLowerCase(); return u.includes("@") ? u : `${u.replace(/\s+/g, "")}@${PP.USER_DOMAIN}`; },
    toUsername(email) { return String(email || "").toLowerCase().replace("@" + PP.USER_DOMAIN, ""); },
    async signIn(username, password) { const { error } = await sb.auth.signInWithPassword({ email: PP.toEmail(username), password }); fail(error); },
    async signOut() { await sb.auth.signOut(); },
    async initStaff() {
      staff = true; await loadStaff(); subscribeStaff();
      setInterval(() => reload({ type: "poll" }), 60000); // safety net if live updates drop
      return S;
    },
    async setStatus(orderId, status) { const r = await sb.rpc("set_order_status", { p_id: orderId, p_status: status }); fail(r.error); await reload({ type: "order:status" }); },
    async restock(ingId, qty, unitCost) { const r = await sb.rpc("adjust_stock", { p_ing: ingId, p_delta: qty, p_reason: "restock", p_cost: unitCost || null }); fail(r.error); await reload({ type: "stock" }); },
    async setStock(ingId, value, note) { const r = await sb.rpc("set_stock", { p_ing: ingId, p_value: value, p_reason: note || "count adjust" }); fail(r.error); await reload({ type: "stock" }); },

    // Edit menu / settings / ingredient details (not stock) — mutator edits a copy of the data
    async update(mutator) {
      const s = clone(S); mutator(s);
      await writeCatalog(s);
      const before = new Set(S.ingredients.map((i) => i.id));
      const after = new Set(s.ingredients.map((i) => i.id));
      const rows = s.ingredients.map((i, n) => ({ id: i.id, name: i.name, unit: i.unit, low: i.low, cost: i.cost, sort: n, ...(before.has(i.id) ? {} : { stock: i.stock || 0 }) }));
      const existing = rows.filter((r) => before.has(r.id)), added = rows.filter((r) => !before.has(r.id));
      for (const r of existing) { const { id, ...rest } = r; const u = await sb.from("ingredients").update(rest).eq("id", id); fail(u.error); }
      if (added.length) { const u = await sb.from("ingredients").insert(added); fail(u.error); }
      const removed = [...before].filter((id) => !after.has(id));
      if (removed.length) { const u = await sb.from("ingredients").delete().in("id", removed); fail(u.error); }
      await reload({ type: "edit" });
    },
    async recordPayout(e) { const r = await sb.from("payouts").insert({ to_key: e.to, amount: e.amount, note: e.note || null }); fail(r.error); await reload({ type: "payout" }); },
    async deletePayout(id) { const r = await sb.from("payouts").delete().eq("id", id); fail(r.error); await reload({ type: "payout" }); },
    exportJSON() { return JSON.stringify({ exportedAt: new Date().toISOString(), ...S }, null, 2); },
    async importCatalog(text) {
      const d = JSON.parse(text); if (!d.menu || !d.ingredients) throw new Error("Not a Pepper Point backup file.");
      await PP.update((s) => { s.business = d.business; s.categories = d.categories; s.menu = d.menu; s.addons = d.addons; s.settings = { ...s.settings, ...d.settings }; s.ingredients = d.ingredients; });
    },
    async resetCatalog() {
      await writeCatalog(clone(D));
      const rows = D.ingredients.map((i, n) => ({ id: i.id, name: i.name, unit: i.unit, stock: i.stock, low: i.low, cost: i.cost, sort: n }));
      const r = await sb.from("ingredients").upsert(rows); fail(r.error);
      await reload({ type: "reset" });
    },
    async resetActivity() { const r = await sb.rpc("reset_activity"); fail(r.error); await reload({ type: "reset" }); },

    /* delivery */
    // Same formula as the database (place_order). Returns { km, fee, tooFar }.
    deliveryQuote(lat, lng) {
      const st = S.settings.store || {}, d = S.settings.delivery || {};
      if (lat == null || lng == null || st.lat == null) return null;
      const rad = (x) => (x * Math.PI) / 180;
      const a = Math.sin(rad(lat - st.lat) / 2) ** 2 + Math.cos(rad(st.lat)) * Math.cos(rad(lat)) * Math.sin(rad(lng - st.lng) / 2) ** 2;
      const km = Math.round(2 * 6371 * Math.asin(Math.sqrt(a)) * (d.roadFactor || 1.3) * 10) / 10;
      const fee = Math.round((d.baseFee || 0) + (d.perKm || 0) * Math.max(0, Math.ceil(km - (d.includedKm || 0))));
      return { km, fee, tooFar: d.maxKm ? km > d.maxKm : false };
    },
    mapsLink: (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`,
    async assignRider(orderId, riderId) {
      const r = await sb.from("orders").update({ rider: riderId || null, rider_state: riderId ? "assigned" : null }).eq("id", orderId);
      fail(r.error); await reload({ type: "rider" });
    },
    async setRiderState(orderId, state) {
      const r = await sb.from("orders").update({ rider_state: state }).eq("id", orderId); fail(r.error);
      if (state === "delivered") await PP.setStatus(orderId, "completed"); else await reload({ type: "rider" });
    },
    async shareLocation(riderId, lat, lng) {
      const r = await sb.from("rider_locations").upsert({ rider_id: riderId, lat, lng, at: new Date().toISOString() }); fail(r.error);
    },
    async stopSharing(riderId) { await sb.from("rider_locations").delete().eq("rider_id", riderId); },
    async userEmail() { const s = await PP.session(); return s && s.user && s.user.email; }
  };

  window.PP = PP;
})();
