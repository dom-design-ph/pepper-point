/* =====================================================================
   PEPPER POINT — DATA LAYER (Supabase)
   ---------------------------------------------------------------------
   Shop (customers): reads the menu + stock, places orders, tracks one
   order by its id. Customers can never read other people's orders.
   Dashboard / rider page (signed in): reads and edits everything, live.
   All money/stock maths for orders runs inside the database
   (see supabase/schema.sql → place_order) so prices can't be tampered with.

   DATA-SAVING DESIGN (keeps us inside Supabase's free 5 GB/month transfer):
   • Staff screens download the last 31 days once, then only apply the
     single rows that change (sent live by Supabase Realtime).
   • Older orders are only downloaded when a date range needs them.
   • The shop checks a tiny "stock + last-updated" response every 30 s and
     re-downloads the menu only when it actually changed.
   ===================================================================== */
(function () {
  const cfg = window.PP_SUPABASE || {};
  const configured = cfg.url && !/PASTE_/.test(cfg.url) && cfg.anonKey && !/PASTE_/.test(cfg.anonKey);
  const sb = configured ? window.supabase.createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true, storageKey: "pp-auth" } }) : null;

  const WINDOW_DAYS = 31;          // staff screens keep this many days of orders in memory
  const MOVES_KEEP = 300;          // stock-movement rows kept in memory
  const SHOP_POLL_MS = 30000;      // shop stock check
  const STAFF_POLL_MS = 180000;    // safety net if live updates drop
  const ACTIVE = ["new", "preparing", "ready"];

  const listeners = new Set();
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const D = window.PP_DEFAULTS;
  const PUBLIC_SETTINGS = ["currency", "store", "delivery", "gcashNumber", "acceptOrdersWhenClosed", "orderingOn", "advanceOrders", "advanceDays"];

  let S = { ...clone(D), orders: [], movements: [], payouts: [], riderLocations: [] };
  let staff = false;
  let channel = null;
  let catData = null, privData = null, catUpdatedAt = null;
  let staffList = [], me = null;   // staff accounts (owner / manager / cashier / rider) and the signed-in one
  const mapStaff = (r) => ({ id: r.id, userId: r.user_id, username: r.username, name: r.name, role: r.role, phone: r.phone || "", active: r.active, createdAt: r.created_at });
  // record who did what (the database fills in the name/role of the signed-in account)
  const logAct = (action, details) => (sb ? sb.rpc("log_activity", { p_action: action, p_details: details || null }).then(() => {}, () => {}) : Promise.resolve());
  let loadedFrom = null;           // Date: orders older than this are not in memory yet

  const fail = (error) => { if (error) throw new Error(error.message || String(error)); };
  const emitNow = (ev) => listeners.forEach((fn) => { try { fn(ev || { type: "change" }); } catch (e) { console.error(e); } });
  // Many rows change at once when an order is placed (order + ~8 stock rows + ~8 movements):
  // group them into one screen refresh.
  let emitTimer = null, pendingType = null;
  function emit(type) {
    if (type === "order:new" || !pendingType) pendingType = type || "change";
    clearTimeout(emitTimer);
    emitTimer = setTimeout(() => { const t = pendingType; pendingType = null; emitNow({ type: t }); }, 120);
  }

  /* ---------- mapping rows ⇄ app objects ---------- */
  const mapOrder = (r) => ({ id: r.id, no: r.no, createdAt: r.created_at, status: r.status, customer: r.customer, lines: r.lines,
    subtotal: +r.subtotal, deliveryFee: +r.delivery_fee, total: +r.total, cost: +r.cost, usage: r.usage, history: r.history,
    rider: r.rider, riderState: r.rider_state });
  const mapMove = (r) => ({ id: r.id, at: r.at, ing: r.ing, qty: +r.qty, reason: r.reason, ref: r.ref });
  const mapPay = (r) => ({ id: r.id, at: r.at, to: r.to_key, amount: +r.amount, note: r.note });
  const mapIng = (r) => ({ id: r.id, name: r.name, unit: r.unit, stock: +r.stock, low: +r.low, cost: +r.cost, sort: r.sort });
  const mapLoc = (r) => ({ rider: r.rider_id, lat: r.lat, lng: r.lng, at: r.at });

  function applyCatalog() {
    const data = catData || {};
    S.business = data.business || D.business;
    S.categories = data.categories || D.categories;
    S.menu = data.menu || D.menu;
    S.addons = data.addons || D.addons;
    S.settings = { ...D.settings, ...(data.settings || {}), ...(privData || {}) };
    delete S.settings.adminPin;
    // riders now come from the staff accounts (kept as settings.riders so older code keeps working)
    if (staffList.length) S.settings.riders = staffList.filter((s) => s.role === "rider" && s.active).map((s) => ({ id: s.id, name: s.name, phone: s.phone, username: s.username }));
    S.staff = staffList;
  }
  async function loadStaffList() {
    const r = await sb.from("staff").select("*").order("created_at"); fail(r.error);
    staffList = r.data.map(mapStaff);
    const sess = await sb.auth.getSession(), uid = sess.data.session && sess.data.session.user.id;
    me = staffList.find((s) => s.userId === uid && s.active) || null;
    applyCatalog();
  }

  /* ---------- in-memory merge helpers ---------- */
  function upsertOrder(o) {
    const i = S.orders.findIndex((x) => x.id === o.id);
    if (i >= 0) S.orders[i] = o; else S.orders.push(o);
    S.orders.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }
  function upsertBy(list, row, key = "id") { const i = list.findIndex((x) => x[key] === row[key]); if (i >= 0) list[i] = row; else list.push(row); }
  function addMoves(rows) {
    const have = new Set(S.movements.map((m) => m.id));
    rows.forEach((m) => { if (!have.has(m.id)) S.movements.push(m); });
    S.movements.sort((a, b) => b.id - a.id);
    S.movements = S.movements.slice(0, MOVES_KEEP);
  }
  const maxMoveId = () => S.movements.reduce((m, x) => Math.max(m, x.id), 0);
  const sortIngredients = () => S.ingredients.sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));

  /* ---------- shop loading ---------- */
  async function loadShopCatalog() {
    const r = await sb.from("catalog").select("data, updated_at").eq("id", 1).maybeSingle(); fail(r.error);
    catData = r.data && r.data.data; catUpdatedAt = r.data && r.data.updated_at;
    applyCatalog(); S.ready = !!r.data;
  }
  async function loadShopStock() {
    const r = await sb.from("ingredients").select("id, stock"); fail(r.error);
    const known = new Map(D.ingredients.map((i) => [i.id, i]));
    S.ingredients = r.data.map((x) => ({ ...(known.get(x.id) || { id: x.id, name: x.id, unit: "", low: 0, cost: 0 }), stock: +x.stock }));
  }
  async function shopPoll() {
    try {
      const [c] = await Promise.all([sb.from("catalog").select("updated_at").eq("id", 1).maybeSingle(), loadShopStock()]);
      if (c.data && c.data.updated_at !== catUpdatedAt) await loadShopCatalog();   // menu changed → fetch it
      emitNow({ type: "poll" });
    } catch (e) { console.warn("Shop refresh failed", e); }
  }

  /* ---------- staff loading ---------- */
  async function loadStaff() {
    const since = new Date(); since.setDate(since.getDate() - WINDOW_DAYS); since.setHours(0, 0, 0, 0);
    const payFrom = new Date(); payFrom.setDate(payFrom.getDate() - 400);
    const [cat, priv, ing, recent, active, mov, pay, loc] = await Promise.all([
      sb.from("catalog").select("data, updated_at").eq("id", 1).maybeSingle(),
      sb.from("private_settings").select("data").eq("id", 1).maybeSingle(),
      sb.from("ingredients").select("*"),
      sb.from("orders").select("*").gte("created_at", since.toISOString()).order("created_at", { ascending: false }).limit(3000),
      sb.from("orders").select("*").in("status", ACTIVE),
      sb.from("movements").select("*").order("id", { ascending: false }).limit(MOVES_KEEP),
      sb.from("payouts").select("*").gte("at", payFrom.toISOString()).order("at", { ascending: false }).limit(2000),
      sb.from("rider_locations").select("*")
    ]);
    [cat, priv, ing, recent, active, mov, pay, loc].forEach((r) => fail(r.error));
    await loadStaffList();
    if (!me) throw new Error("NOT_STAFF");
    if (!cat.data) { if (me.role !== "owner") throw new Error("The shop isn't set up yet. Ask the owner to sign in first."); await seed(); return loadStaff(); }   // first sign-in: copy config.js into the database
    catData = cat.data.data; catUpdatedAt = cat.data.updated_at; privData = priv.data && priv.data.data;
    applyCatalog();
    S.ingredients = ing.data.map(mapIng); sortIngredients();
    S.orders = []; [...recent.data, ...active.data].map(mapOrder).forEach(upsertOrder);
    S.movements = []; addMoves(mov.data.map(mapMove));
    S.payouts = pay.data.map(mapPay);
    S.riderLocations = loc.data.map(mapLoc);
    loadedFrom = since;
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
    const data = { business: src.business, categories: src.categories, menu: src.menu, addons: src.addons, settings: pub };
    const now = new Date().toISOString();
    const a = await sb.from("catalog").upsert({ id: 1, data, updated_at: now }); fail(a.error);
    const b = await sb.from("private_settings").upsert({ id: 1, data: priv, updated_at: now }); fail(b.error);
    catData = data; privData = priv; catUpdatedAt = now; applyCatalog();
  }

  // Small refresh after this device changes something (or as a safety net):
  // stock (25 small rows), new stock movements, and only the orders we name.
  async function syncLight(orderIds = []) {
    const jobs = [
      sb.from("ingredients").select("*"),
      sb.from("movements").select("*").gt("id", maxMoveId()).order("id", { ascending: false }).limit(MOVES_KEEP)
    ];
    if (orderIds.length) jobs.push(sb.from("orders").select("*").in("id", orderIds));
    const [ing, mov, ord] = await Promise.all(jobs);
    fail(ing.error); fail(mov.error);
    S.ingredients = ing.data.map(mapIng); sortIngredients();
    addMoves(mov.data.map(mapMove));
    if (ord) { fail(ord.error); ord.data.map(mapOrder).forEach(upsertOrder); }
    emit("change");
  }

  async function staffSafetyPoll() {
    try {
      const shownActive = S.orders.filter((o) => ACTIVE.includes(o.status)).map((o) => o.id);
      const [act] = await Promise.all([sb.from("orders").select("*").in("status", ACTIVE)]);
      fail(act.error);
      const now = new Set(act.data.map((r) => r.id));
      act.data.map(mapOrder).forEach(upsertOrder);
      const moved = shownActive.filter((id) => !now.has(id));   // finished/cancelled elsewhere
      await syncLight(moved);
    } catch (e) { console.warn("Safety refresh failed", e); }
  }

  function subscribeStaff() {
    if (channel) sb.removeChannel(channel);
    channel = sb.channel("pp-staff");
    const on = (table, fn) => channel.on("postgres_changes", { event: "*", schema: "public", table }, (p) => { try { fn(p); } catch (e) { console.error(e); } });
    on("orders", (p) => {
      if (p.eventType === "DELETE") { S.orders = S.orders.filter((o) => o.id !== (p.old && p.old.id)); return emit("change"); }
      upsertOrder(mapOrder(p.new)); emit(p.eventType === "INSERT" ? "order:new" : "change");
    });
    on("ingredients", (p) => {
      if (p.eventType === "DELETE") S.ingredients = S.ingredients.filter((i) => i.id !== (p.old && p.old.id));
      else { upsertBy(S.ingredients, mapIng(p.new)); sortIngredients(); }
      emit("change");
    });
    on("movements", (p) => {
      if (p.eventType === "INSERT") addMoves([mapMove(p.new)]);
      else if (p.eventType === "DELETE") S.movements = S.movements.filter((m) => m.id !== (p.old && p.old.id));
      emit("change");
    });
    on("payouts", (p) => {
      if (p.eventType === "DELETE") S.payouts = S.payouts.filter((x) => x.id !== (p.old && p.old.id));
      else { upsertBy(S.payouts, mapPay(p.new)); S.payouts.sort((a, b) => (a.at < b.at ? 1 : -1)); }
      emit("change");
    });
    on("catalog", (p) => { if (p.new && p.new.data) { catData = p.new.data; catUpdatedAt = p.new.updated_at; applyCatalog(); emit("change"); } });
    on("private_settings", (p) => { if (p.new && p.new.data) { privData = p.new.data; applyCatalog(); emit("change"); } });
    on("staff", () => { loadStaffList().then(() => emit("change"), () => {}); });
    on("rider_locations", (p) => {
      if (p.eventType === "DELETE") S.riderLocations = S.riderLocations.filter((l) => l.rider !== (p.old && p.old.rider_id));
      else upsertBy(S.riderLocations, mapLoc(p.new), "rider");
      emitNow({ type: "locations" });
    });
    let wasLive = false;
    channel.subscribe((status) => {
      emitNow({ type: "live", status });
      if (status === "SUBSCRIBED") { if (wasLive) staffSafetyPoll(); wasLive = true; }   // reconnected → catch up once
    });
  }

  async function fullReload(type) {
    try { await loadStaff(); emitNow({ type: type || "reset" }); }
    catch (e) { console.error("Reload failed", e); emitNow({ type: "error", message: e.message }); }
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
    loadedFrom: () => loadedFrom,

    money(n) {
      const c = (S.settings && S.settings.currency) || "₱";
      const v = Math.round((+n || 0) * 100) / 100; const dec = Number.isInteger(v) ? 0 : 2;
      return c + v.toLocaleString("en-PH", { minimumFractionDigits: dec, maximumFractionDigits: dec });
    },
    isOpen(s, d = new Date()) {
      const b = (s || S).business; const h = d.getHours() + d.getMinutes() / 60;
      return b.closeHour > b.openHour ? h >= b.openHour && h < b.closeHour : h >= b.openHour || h < b.closeHour;
    },
    // 16 → "4PM", 24 or 0 → "12AM", 16.5 → "4:30PM"
    hourLabel(h) { h = ((Number(h) % 24) + 24) % 24; const m = Math.round((h % 1) * 60); const hh = Math.floor(h); return `${hh % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""}${hh < 12 ? "AM" : "PM"}`; },
    // Can a customer order for right now? (store open, or "accept when closed", and ordering not paused)
    canOrderNow(s) { s = s || S; return s.settings.orderingOn !== false && (PP.isOpen(s) || !!s.settings.acceptOrdersWhenClosed); },
    // Times a customer can pick for an advance order: every 30 min inside opening hours,
    // from 30 min from now up to `advanceDays` days ahead. Returns [{ label, slots: [{ iso, label }] }].
    laterSlots(s, now = new Date()) {
      s = s || S; const st = s.settings, b = s.business;
      if (st.advanceOrders === false) return [];
      const days = Math.max(0, Math.min(3, Math.floor(+st.advanceDays || 0)));
      const open = +b.openHour * 60, close = (+b.closeHour <= +b.openHour ? +b.closeHour + 24 : +b.closeHour) * 60;
      const earliest = now.getTime() + 30 * 60000, latest = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days + 1).getTime();
      const byDay = new Map();
      for (let d = -1; d <= days; d++) {             // d = -1 catches after-midnight hours of last night's opening
        const base = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d);
        for (let m = Math.ceil(open / 30) * 30; m <= close - 30; m += 30) {
          const t = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 0, m);
          if (t.getTime() < earliest || t.getTime() >= latest) continue;
          const key = t.toDateString();
          if (!byDay.has(key)) byDay.set(key, []);
          byDay.get(key).push({ iso: t.toISOString(), label: PP.hourLabel(t.getHours() + t.getMinutes() / 60), t });
        }
      }
      const today = now.toDateString(), tmr = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toDateString();
      return [...byDay.entries()].map(([key, slots]) => {
        slots.sort((a, b) => a.t - b.t);
        const nice = slots[0].t.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
        return { label: key === today ? `Today · ${nice}` : key === tmr ? `Tomorrow · ${nice}` : nice, slots: slots.map(({ iso, label }) => ({ iso, label })) };
      });
    },
    // "Sat, Dec 13 · 5:30PM"
    whenLabel(iso) { const t = new Date(iso); return `${t.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} · ${PP.hourLabel(t.getHours() + t.getMinutes() / 60)}`; },
    lineUnitPrice(s, line) {
      const item = s.menu.find((m) => m.id === line.itemId);
      return (item ? item.price : 0) + (line.addons || []).reduce((t, aid) => t + ((s.addons.find((a) => a.id === aid) || {}).price || 0), 0);
    },

    /* shop */
    async initShop() {
      if (!sb) throw new Error("Database not connected yet (see assets/js/supabase-config.js).");
      await Promise.all([loadShopCatalog(), loadShopStock()]);
      setInterval(() => { if (document.visibilityState === "visible") shopPoll(); }, SHOP_POLL_MS);
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") shopPoll(); });
      return S;
    },
    async placeOrder(customer, lines) {
      const { data, error } = await sb.rpc("place_order", { p_customer: customer, p_lines: lines });
      fail(error);
      if (staff) { logAct("Walk-in order", `${data.no} · ${PP.money(data.total)}`); syncLight([data.id]); } else shopPoll();
      return data;
    },
    async fetchOrder(id) { const { data, error } = await sb.rpc("get_order", { p_id: id }); fail(error); return data; },
    async fetchOrderRider(id) { const { data, error } = await sb.rpc("get_order_rider", { p_id: id }); fail(error); return data; },

    /* sign-in */
    async session() { if (!sb) return null; const { data } = await sb.auth.getSession(); return data.session; },
    // Staff/riders sign in with a plain username ("owner", "rider1"). Behind the scenes the
    // account is <username>@pepperpoint.local (create it like that in Supabase → Authentication → Users).
    USER_DOMAIN: "pepperpoint.local",
    toEmail(u) { u = String(u || "").trim().toLowerCase(); return u.includes("@") ? u : `${u.replace(/\s+/g, "")}@${PP.USER_DOMAIN}`; },
    toUsername(email) { return String(email || "").toLowerCase().replace("@" + PP.USER_DOMAIN, ""); },
    async signIn(username, password) { const { error } = await sb.auth.signInWithPassword({ email: PP.toEmail(username), password }); fail(error); },
    async signOut() { await sb.auth.signOut(); },
    async userEmail() { const s = await PP.session(); return s && s.user && s.user.email; },

    /* menu photos: picked from the computer/phone, shrunk in the browser, saved in the
       public Supabase Storage bucket "menu-photos". Returns the photo's public link. */
    PHOTO_BUCKET: "menu-photos",
    async uploadPhoto(file, name) {
      if (!file || !/^image\//.test(file.type)) throw new Error("Please choose a photo (JPG, PNG or WEBP).");
      const bmp = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("That photo can't be opened. Try a JPG or PNG.")); i.src = URL.createObjectURL(file); });
      const k = Math.min(1, 1200 / Math.max(bmp.naturalWidth, bmp.naturalHeight));
      const c = document.createElement("canvas"); c.width = Math.round(bmp.naturalWidth * k); c.height = Math.round(bmp.naturalHeight * k);
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height); URL.revokeObjectURL(bmp.src);
      const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.85));
      const base = String(name || "item").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "item";
      const path = `menu/${base}-${Date.now()}.jpg`;
      const up = await sb.storage.from(PP.PHOTO_BUCKET).upload(path, blob, { contentType: "image/jpeg", cacheControl: "31536000", upsert: false }); fail(up.error);
      return sb.storage.from(PP.PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;
    },

    /* staff */
    async initStaff() {
      staff = true; await loadStaff(); subscribeStaff();
      setInterval(staffSafetyPoll, STAFF_POLL_MS);
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") staffSafetyPoll(); });
      return S;
    },
    // Load older orders only when a report needs them (e.g. Payouts for last month)
    async ensureRange(from) {
      if (!staff || !loadedFrom || from >= loadedFrom) return false;
      const r = await sb.from("orders").select("*").gte("created_at", from.toISOString()).lt("created_at", loadedFrom.toISOString())
        .order("created_at", { ascending: false }).limit(10000);
      fail(r.error);
      r.data.map(mapOrder).forEach(upsertOrder);
      loadedFrom = from; emitNow({ type: "change" });
      return true;
    },
    async setStatus(orderId, status) { const r = await sb.rpc("set_order_status", { p_id: orderId, p_status: status }); fail(r.error); await syncLight([orderId]); },
    async restock(ingId, qty, unitCost) { const r = await sb.rpc("adjust_stock", { p_ing: ingId, p_delta: qty, p_reason: "restock", p_cost: unitCost || null }); fail(r.error); await syncLight(); },
    async setStock(ingId, value, note) { const r = await sb.rpc("set_stock", { p_ing: ingId, p_value: value, p_reason: note || "count adjust" }); fail(r.error); await syncLight(); },

    /* roles & staff accounts */
    me: () => me,
    role: () => (me ? me.role : null),
    can(what) {
      const r = me ? me.role : null;
      const rules = {
        overview: ["owner", "manager"], orders: ["owner", "manager", "cashier"], delivery: ["owner", "manager", "cashier"],
        stock: ["owner", "manager", "cashier"], editIngredients: ["owner", "manager"], menu: ["owner", "manager", "cashier"],
        editMenu: ["owner", "manager"], payout: ["owner"], reports: ["owner", "manager"], activity: ["owner", "manager"],
        staff: ["owner", "manager"], settings: ["owner"], ordering: ["owner", "manager", "cashier"], costs: ["owner", "manager"]
      };
      return !!r && (rules[what] || []).includes(r);
    },
    async staffAdmin(action, body) {
      const { data, error } = await sb.functions.invoke("staff-admin", { body: { action, ...body } });
      if (error) {
        let msg = error.message;
        try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch {}
        throw new Error(msg);
      }
      if (data && data.error) throw new Error(data.error);
      await loadStaffList(); emit("change");
      return data;
    },
    async loadActivity(from, to) {
      const r = await sb.from("activity").select("*").gte("at", from.toISOString()).lte("at", to.toISOString()).order("at", { ascending: false }).limit(5000);
      fail(r.error); return r.data;
    },
    log: logAct,
    async loadMovements(from, to) {
      const r = await sb.from("movements").select("*").gte("at", from.toISOString()).lte("at", to.toISOString()).order("at").limit(20000);
      fail(r.error); return r.data.map(mapMove);
    },
    async setAvailable(itemId, available) { const r = await sb.rpc("set_item_available", { p_item: itemId, p_available: !!available }); fail(r.error); },
    async setOrdering(on) { const r = await sb.rpc("set_ordering", { p_on: !!on }); fail(r.error); },

    // Edit menu / settings / ingredient details (not stock) — mutator edits a copy of the data.
    // note = what changed, for the activity log. Managers can only change the menu, add-ons and ingredients.
    async update(mutator, note) {
      const s = clone(S); mutator(s);
      if (me && me.role === "owner") { await writeCatalog(s); logAct(/menu|item|add-on|price/i.test(note || "") ? "Menu" : "Settings", note || "Saved changes"); }
      else {
        const r = await sb.rpc("save_menu", { p_menu: s.menu, p_addons: s.addons, p_categories: s.categories, p_note: note || "Menu updated" }); fail(r.error);
        catData = { ...catData, menu: s.menu, addons: s.addons, categories: s.categories }; applyCatalog();
      }
      const before = new Set(S.ingredients.map((i) => i.id));
      const after = new Set(s.ingredients.map((i) => i.id));
      const old = new Map(S.ingredients.map((i) => [i.id, i]));
      const rows = s.ingredients.map((i, n) => ({ id: i.id, name: i.name, unit: i.unit, low: i.low, cost: i.cost, sort: n, ...(before.has(i.id) ? {} : { stock: i.stock || 0 }) }));
      const changed = rows.filter((r) => { const o = old.get(r.id); return o && (o.name !== r.name || o.unit !== r.unit || o.low !== r.low || o.cost !== r.cost || o.sort !== r.sort); });
      const added = rows.filter((r) => !before.has(r.id));
      for (const r of changed) { const { id, ...rest } = r; const u = await sb.from("ingredients").update(rest).eq("id", id); fail(u.error); }
      if (added.length) { const u = await sb.from("ingredients").insert(added); fail(u.error); }
      const removed = [...before].filter((id) => !after.has(id));
      if (removed.length) { const u = await sb.from("ingredients").delete().in("id", removed); fail(u.error); }
      if (changed.length || added.length || removed.length) await syncLight(); else emit("change");
    },
    async recordPayout(e) {
      const r = await sb.from("payouts").insert({ to_key: e.to, amount: e.amount, note: e.note || null }).select().single(); fail(r.error);
      logAct("Payout", `${PP.money(e.amount)} to ${e.to}${e.note ? " · " + e.note : ""}`);
      upsertBy(S.payouts, mapPay(r.data)); S.payouts.sort((a, b) => (a.at < b.at ? 1 : -1)); emit("change");
    },
    async deletePayout(id) { const p = S.payouts.find((x) => x.id === id); const r = await sb.from("payouts").delete().eq("id", id); fail(r.error); if (p) logAct("Payout deleted", `${PP.money(p.amount)} to ${p.to}`); S.payouts = S.payouts.filter((p) => p.id !== id); emit("change"); },
    exportJSON() { return JSON.stringify({ exportedAt: new Date().toISOString(), ...S }, null, 2); },
    async importCatalog(text) {
      const d = JSON.parse(text); if (!d.menu || !d.ingredients) throw new Error("Not a Pepper Point backup file.");
      await PP.update((s) => { s.business = d.business; s.categories = d.categories; s.menu = d.menu; s.addons = d.addons; s.settings = { ...s.settings, ...d.settings }; s.ingredients = d.ingredients; });
    },
    async resetCatalog() {
      await writeCatalog(clone(D));
      const rows = D.ingredients.map((i, n) => ({ id: i.id, name: i.name, unit: i.unit, stock: i.stock, low: i.low, cost: i.cost, sort: n }));
      const r = await sb.from("ingredients").upsert(rows); fail(r.error);
      await fullReload("reset");
    },
    async resetActivity() { const r = await sb.rpc("reset_activity"); fail(r.error); await fullReload("reset"); },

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
      const r = await sb.from("orders").update({ rider: riderId || null, rider_state: riderId ? "assigned" : null }).eq("id", orderId).select().single();
      fail(r.error); upsertOrder(mapOrder(r.data)); emit("change");
      const rd = staffList.find((x) => x.id === riderId);
      logAct("Order " + r.data.no, riderId ? `Assigned to ${rd ? rd.name : riderId}` : "Rider removed");
    },
    async setRiderState(orderId, state) {
      const r = await sb.from("orders").update({ rider_state: state }).eq("id", orderId).select().single(); fail(r.error);
      upsertOrder(mapOrder(r.data));
      if (state === "on_the_way") logAct("Order " + r.data.no, "Picked up — on the way");
      if (state === "delivered") await PP.setStatus(orderId, "completed"); else emit("change");
    },
    async shareLocation(riderId, lat, lng) {
      const r = await sb.from("rider_locations").upsert({ rider_id: riderId, lat, lng, at: new Date().toISOString() }); fail(r.error);
    },
    async stopSharing(riderId) { await sb.from("rider_locations").delete().eq("rider_id", riderId); }
  };

  window.PP = PP;
})();
