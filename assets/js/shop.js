/* PEPPER POINT — customer ordering page */
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
  };

  let S = PP.get();
  let cart = store.get("pp:cart", []);          // [{key,itemId,qty,addons,note}]
  let activeCat = null;
  let modalItem = null, modalQty = 1;
  let pin = store.get("pp:pin", null);          // {lat,lng} customer's delivery pin
  let map = null, marker = null;
  const money = (n) => PP.money(n);

  /* ---------- static info ---------- */
  function renderInfo() {
    const b = S.business;
    $("#tagline").textContent = `Made to order at our food truck in ${b.address.split(",").pop().trim()}. Order ahead for dine in, take out or delivery.`;
    $("#services").innerHTML = b.services.map((x) => `<span class="pill">${esc(x)}</span>`).join("");
    $("#fbLink").href = b.facebook;
    $("#msgLink").href = b.facebook;
    $("#year").textContent = new Date().getFullYear();
    $("#visitInfo").innerHTML = `
      <dt>Where</dt><dd>${esc(b.address)}${b.maps ? ` · <a href="${esc(b.maps)}" target="_blank" rel="noopener">Get directions ↗</a>` : ""}</dd>
      <dt>Hours</dt><dd>${esc(b.hours)}</dd>
      <dt>Call / text</dt><dd><a href="tel:${esc(b.phone.replace(/\s/g, ""))}">${esc(b.phone)}</a></dd>
      <dt>Instagram</dt><dd><a href="${esc(b.instagram)}" target="_blank" rel="noopener">${esc(b.instagramHandle)}</a></dd>
      <dt>Facebook</dt><dd><a href="${esc(b.facebook)}" target="_blank" rel="noopener">Pepper Point</a></dd>
      ${S.settings.delivery ? `<dt>Delivery</dt><dd>${money(S.settings.delivery.baseFee)} base${S.settings.delivery.includedKm ? ` (first ${S.settings.delivery.includedKm} km)` : ""} + ${money(S.settings.delivery.perKm)}/km · up to ${S.settings.delivery.maxKm} km</dd>` : ""}`;
    const open = PP.isOpen(S);
    const pill = $("#openPill");
    pill.className = "pill " + (open ? "open" : "closed");
    // Uses Settings → Opens / Closes, and the "Taking orders" switch
    const paused = S.settings.orderingOn === false, later = PP.laterSlots(S).length > 0;
    pill.className = "pill " + (open && !paused ? "open" : "closed");
    pill.lastElementChild.textContent = paused ? (later ? "Not taking orders now · order ahead" : "Not taking orders right now")
      : open ? `Open now · until ${PP.hourLabel(b.closeHour)}` : `Closed · opens ${PP.hourLabel(b.openHour)}${later ? " · order ahead" : ""}`;
  }

  /* ---------- menu ---------- */
  function renderMenu() {
    const cats = S.categories.filter((c) => S.menu.some((m) => m.cat === c.id && !m.hidden));
    $("#chips").innerHTML = `<button class="chip ${!activeCat ? "active" : ""}" data-cat="">All</button>` +
      cats.map((c) => `<button class="chip ${activeCat === c.id ? "active" : ""}" data-cat="${c.id}">${esc(c.label)}</button>`).join("");
    $("#menuList").innerHTML = cats.filter((c) => !activeCat || c.id === activeCat).map((c) => `
      <h3 class="cat-title" id="cat-${c.id}">${esc(c.label)}</h3>
      <div class="grid">${S.menu.filter((m) => m.cat === c.id && !m.hidden).map(card).join("")}</div>`).join("");
  }

  function card(m) {
    const left = PP.portionsLeft(S, m);
    const sold = m.soldOut || left < 1;
    const badge = sold ? `<span class="pill closed">Sold out</span>`
      : m.badge ? `<span class="pill orange">${esc(m.badge)}</span>`
      : left <= 3 ? `<span class="pill warn">Only ${left} left</span>` : "";
    return `
      <article class="card ${sold ? "soldout" : ""}">
        <div class="ph"><img src="${esc(m.img)}" alt="${esc(m.name)}" loading="lazy" style="object-position:${esc(m.imgPos || "center")}">${badge}</div>
        <div class="body">
          <h3>${esc(m.name)}</h3>
          <p>${esc(m.desc)}</p>
          <div class="row">
            <span class="price">${money(m.price)}</span>
            <button class="add-btn" data-item="${m.id}" ${sold ? "disabled" : ""} aria-label="Add ${esc(m.name)}">+</button>
          </div>
        </div>
      </article>`;
  }

  /* ---------- item modal ---------- */
  function addonsFor(m) {
    const drink = ["espresso", "oat", "syrup", "whipped"];
    return S.addons.filter((a) => !a.hidden && (m.cat === "drinks" ? drink.includes(a.id) : !drink.includes(a.id)));
  }
  function openItem(id) {
    modalItem = S.menu.find((m) => m.id === id);
    if (!modalItem) return;
    modalQty = 1;
    $("#imImg").src = modalItem.img; $("#imImg").alt = modalItem.name;
    $("#imImg").style.objectPosition = modalItem.imgPos || "center";
    $("#imTitle").textContent = modalItem.name;
    $("#imDesc").textContent = modalItem.desc;
    $("#imNote").value = "";
    const adds = addonsFor(modalItem);
    $("#imAddons").innerHTML = adds.length ? `<div class="small" style="font-weight:600;margin-bottom:4px">Add-ons</div>` +
      adds.map((a) => `<label class="check"><span>${esc(a.name)} <span class="muted">+${money(a.price)}</span></span>
        <input type="checkbox" value="${a.id}"></label>`).join("") : "";
    updateModalBtn();
    show("itemModal");
  }
  function updateModalBtn() {
    const addons = $$("#imAddons input:checked").map((i) => i.value);
    const unit = PP.lineUnitPrice(S, { itemId: modalItem.id, addons });
    $("#imQty").textContent = modalQty;
    $("#imAdd").textContent = `Add ${modalQty} · ${money(unit * modalQty)}`;
  }
  function addFromModal() {
    const addons = $$("#imAddons input:checked").map((i) => i.value).sort();
    const note = $("#imNote").value.trim();
    const key = [modalItem.id, addons.join("+"), note].join("|");
    const ex = cart.find((l) => l.key === key);
    if (ex) ex.qty += modalQty; else cart.push({ key, itemId: modalItem.id, qty: modalQty, addons, note });
    saveCart(); hideAll(); toast(`${modalItem.name} added`);
  }

  /* ---------- cart ---------- */
  function saveCart() { store.set("pp:cart", cart); renderCart(); }
  function cartTotal() { return cart.reduce((t, l) => t + PP.lineUnitPrice(S, l) * l.qty, 0); }

  function renderCart(step) {
    cart = cart.filter((l) => S.menu.some((m) => m.id === l.itemId));
    $("#cartCount").textContent = cart.reduce((t, l) => t + l.qty, 0);
    if (step === "checkout") return renderCheckout();
    $("#cartTitle").textContent = "Your order";
    if (!cart.length) {
      $("#cartBody").innerHTML = `<div style="text-align:center;padding:40px 10px">
        <img src="assets/img/logo.png" alt="" style="width:90px;margin:0 auto 12px;border-radius:50%">
        <p class="muted">Your cart is empty.<br>Pick something good from the menu.</p></div>`;
      $("#cartFoot").innerHTML = `<button class="btn btn-ghost btn-block" data-close>Browse menu</button>`;
      return;
    }
    $("#cartBody").innerHTML = cart.map((l, i) => {
      const m = S.menu.find((x) => x.id === l.itemId);
      const addNames = l.addons.map((a) => (S.addons.find((x) => x.id === a) || {}).name).filter(Boolean);
      return `<div class="cart-line">
        <img src="${esc(m.img)}" alt="">
        <div><div class="name">${esc(m.name)}</div>
          <div class="muted small">${addNames.length ? "+ " + esc(addNames.join(", ")) : ""}${l.note ? `<br>“${esc(l.note)}”` : ""}</div>
          <div class="qty" style="margin-top:6px"><button data-line="${i}" data-d="-1" aria-label="Less">−</button><span>${l.qty}</span><button data-line="${i}" data-d="1" aria-label="More">+</button></div>
        </div>
        <div class="price small">${money(PP.lineUnitPrice(S, l) * l.qty)}</div>
      </div>`;
    }).join("");
    const now = PP.canOrderNow(S), later = PP.laterSlots(S).length > 0, b = S.business;
    const why = S.settings.orderingOn === false ? "We're not taking orders right now." : `We're closed right now (open ${PP.hourLabel(b.openHour)}–${PP.hourLabel(b.closeHour)}).`;
    $("#cartFoot").innerHTML = `
      <div class="totals"><div class="grand"><span>Subtotal</span><span>${money(cartTotal())}</span></div></div>
      ${now ? "" : `<p class="small" style="color:var(--red);margin:0 0 10px">${why} ${later ? "You can order ahead for later." : "You can still look around."}</p>`}
      <button class="btn btn-orange btn-block" id="toCheckout" ${now || later ? "" : "disabled"}>${now ? "Checkout" : "Order for later"}</button>`;
  }

  function renderCheckout() {
    $("#cartTitle").textContent = "Checkout";
    const saved = store.get("pp:me", {});
    const canNow = PP.canOrderNow(S), days = PP.laterSlots(S);
    $("#cartBody").innerHTML = `
      <form id="checkoutForm" novalidate>
        <div class="field"><label>When?</label>
          <div class="seg">${canNow ? `<label><input type="radio" name="when" value="now" checked><span>As soon as possible</span></label>` : ""}
          ${days.length ? `<label><input type="radio" name="when" value="later" ${canNow ? "" : "checked"}><span>Order for later</span></label>` : ""}</div>
          <div id="laterBox" class="form-grid hidden" style="margin-top:8px">
            <select class="input" id="cDay" aria-label="Day">${days.map((d, i) => `<option value="${i}">${esc(d.label)}</option>`).join("")}</select>
            <select class="input" id="cTime" aria-label="Time"></select></div>
          <span class="muted small hidden" id="laterNote">${canNow ? "" : "We're closed right now, so your order will be scheduled. "}You can order up to ${S.settings.advanceDays || 3} days ahead.</span></div>
        <div class="field"><label>How do you want it?</label>
          <div class="seg">${S.business.services.map((s, i) => `<label><input type="radio" name="type" value="${esc(s)}" ${i === 1 ? "checked" : ""}><span>${esc(s)}</span></label>`).join("")}</div></div>
        <div class="field"><label for="cName">Name</label><input class="input" id="cName" name="name" required value="${esc(saved.name || "")}" autocomplete="name"></div>
        <div class="field"><label for="cPhone">Mobile number</label><input class="input" id="cPhone" name="phone" required inputmode="tel" placeholder="09XX XXX XXXX" value="${esc(saved.phone || "")}" autocomplete="tel"></div>
        <div id="addrField" class="hidden">
          <div class="field"><label>Delivery location</label>
            <div class="map-tools"><button type="button" class="btn btn-sm" id="locBtn">📍 Use my location</button>
              <input class="input" id="mapSearch" placeholder="or search a place / barangay"></div>
            <div id="map" class="map"></div>
            <span class="muted small">Drag the pin or tap the map to set the exact spot.</span>
            <div id="quote" class="quote"></div></div>
          <div class="field"><label for="cAddr">Address details</label><textarea class="input" id="cAddr" name="address" rows="2" placeholder="House no., street, barangay, landmark">${esc(saved.address || "")}</textarea></div>
        </div>
        <div class="field"><label>Payment</label>
          <div class="seg"><label><input type="radio" name="payment" value="Cash" checked><span>Cash</span></label>
          <label><input type="radio" name="payment" value="GCash"><span>GCash</span></label></div>
          <span class="muted small hidden" id="gcashNote">Send to GCash ${esc(S.settings.gcashNumber)} and show the receipt when you pick up / receive.</span></div>
        <div class="field"><label for="cNotes">Notes (optional)</label><input class="input" id="cNotes" name="notes" placeholder="Table no., special requests, etc."></div>
        <p class="small" id="formErr" style="color:var(--red);margin:0"></p>
      </form>`;
    $("#cartFoot").innerHTML = `
      <div class="totals"><div><span>Items</span><span>${money(cartTotal())}</span></div><div id="feeRow" class="hidden"><span>Delivery</span><span id="feeVal"></span></div></div>
      <div style="display:flex;gap:8px"><button class="btn btn-ghost" id="backToCart">Back</button>
      <button class="btn btn-orange" style="flex:1" id="placeBtn">Place order</button></div>`;
    const fillTimes = () => { const d = days[+$("#cDay").value]; $("#cTime").innerHTML = d ? d.slots.map((s) => `<option value="${s.iso}">${esc(s.label)}</option>`).join("") : ""; };
    if (days.length) { fillTimes(); $("#cDay").onchange = fillTimes; }
    $("#checkoutForm").addEventListener("change", syncCheckout);
    $("#locBtn").onclick = useMyLocation;
    $("#mapSearch").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); searchPlace(e.target.value); } });
    syncCheckout();
  }

  function quote() { return pin ? PP.deliveryQuote(pin.lat, pin.lng) : null; }
  function syncCheckout() {
    const type = $("input[name=type]:checked").value;
    const delivery = type === "Delivery";
    const w = $("input[name=when]:checked"), isLater = !!w && w.value === "later";
    $("#laterBox").classList.toggle("hidden", !isLater); $("#laterNote").classList.toggle("hidden", !isLater);
    $("#addrField").classList.toggle("hidden", !delivery);
    $("#gcashNote").classList.toggle("hidden", $("input[name=payment]:checked").value !== "GCash");
    if (delivery) ensureMap();
    const q = delivery ? quote() : null;
    $("#feeRow").classList.toggle("hidden", !delivery);
    $("#feeVal").textContent = q ? money(q.fee) : "pin location";
    $("#quote").innerHTML = !q ? `<span class="muted">Set your pin to see the delivery fee.</span>`
      : q.tooFar ? `<span style="color:var(--red)">About ${q.km} km away — outside our ${S.settings.delivery.maxKm} km delivery area. Try Take out?</span>`
      : `About <b>${q.km} km</b> away · delivery fee <b>${money(q.fee)}</b>`;
    $("#placeBtn").textContent = "Place order · " + money(cartTotal() + (q && !q.tooFar ? q.fee : 0));
  }

  /* ---------- delivery map (OpenStreetMap via Leaflet) ---------- */
  function ensureMap() {
    if (!window.L) { $("#map").innerHTML = `<p class="muted small" style="padding:10px">Map could not load. Please type your full address.</p>`; return; }
    if (map && document.body.contains(map.getContainer())) { setTimeout(() => map.invalidateSize(), 50); return; }
    const st = S.settings.store;
    const start = pin || st;
    map = L.map("map", { zoomControl: true }).setView([start.lat, start.lng], pin ? 16 : 14);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
    L.marker([st.lat, st.lng], { icon: L.divIcon({ className: "pin-store", html: "<img src='assets/img/logo.png' alt=''>", iconSize: [34, 34] }) }).addTo(map).bindTooltip("Pepper Point");
    marker = L.marker([start.lat, start.lng], { draggable: true, icon: L.divIcon({ className: "pin-me", html: "<span></span>", iconSize: [26, 26], iconAnchor: [13, 26] }) }).addTo(map);
    marker.on("dragend", () => setPin(marker.getLatLng()));
    map.on("click", (e) => setPin(e.latlng));
    setTimeout(() => map.invalidateSize(), 120);
  }
  function setPin(ll, zoom) {
    pin = { lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6) };
    store.set("pp:pin", pin);
    if (marker) marker.setLatLng([pin.lat, pin.lng]);
    if (map && zoom) map.setView([pin.lat, pin.lng], zoom);
    syncCheckout();
  }
  function useMyLocation() {
    if (!navigator.geolocation) return toast("Location is not available on this device");
    $("#locBtn").textContent = "Finding you…";
    navigator.geolocation.getCurrentPosition(
      (p) => { $("#locBtn").textContent = "📍 Use my location"; setPin({ lat: p.coords.latitude, lng: p.coords.longitude }, 17); },
      () => { $("#locBtn").textContent = "📍 Use my location"; toast("Couldn't get your location — drag the pin instead"); },
      { enableHighAccuracy: true, timeout: 12000 });
  }
  async function searchPlace(q) {
    if (!q.trim()) return;
    try {
      const st = S.settings.store;
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ph&viewbox=${st.lng - 0.3},${st.lat + 0.3},${st.lng + 0.3},${st.lat - 0.3}&q=${encodeURIComponent(q)}`;
      const r = await (await fetch(url, { headers: { "Accept-Language": "en" } })).json();
      if (r[0]) setPin({ lat: +r[0].lat, lng: +r[0].lon }, 16); else toast("Place not found — drag the pin instead");
    } catch { toast("Search failed — drag the pin instead"); }
  }

  async function placeOrder() {
    const f = $("#checkoutForm");
    const v = (n) => (f.elements[n] ? String(f.elements[n].value).trim() : "");
    const type = $("input[name=type]:checked").value;
    const customer = { name: v("name"), phone: v("phone"), type, address: type === "Delivery" ? v("address") : "",
      payment: $("input[name=payment]:checked").value, notes: v("notes") };
    const q = type === "Delivery" ? quote() : null;
    if (type === "Delivery" && pin) Object.assign(customer, { lat: pin.lat, lng: pin.lng });
    const w = $("input[name=when]:checked");
    if (w && w.value === "later") customer.scheduledFor = $("#cTime").value;
    const err = !w ? "Sorry, we can't take orders right now."
      : w.value === "later" && !customer.scheduledFor ? "Please pick a day and time."
      : !customer.name ? "Please enter your name."
      : !/^[0-9+\s-]{10,16}$/.test(customer.phone) ? "Please enter a valid mobile number."
      : type === "Delivery" && !q ? "Please set your delivery pin on the map."
      : q && q.tooFar ? "That location is outside our delivery area."
      : type === "Delivery" && customer.address.length < 6 ? "Please add your address details (house no., street, landmark)." : "";
    if (err) { $("#formErr").textContent = err; return; }
    const btn = $("#placeBtn"); btn.disabled = true; btn.textContent = "Sending order…";
    try {
      const order = await PP.placeOrder(customer, cart.map(({ itemId, qty, addons, note }) => ({ itemId, qty, addons, note })));
      store.set("pp:me", { name: customer.name, phone: customer.phone, address: customer.address });
      const mine = store.get("pp:myorders", []); mine.unshift(order.id); store.set("pp:myorders", mine.slice(0, 10));
      cart = []; saveCart(); hideAll(); openTrack(order.id, order);
    } catch (e) {
      $("#formErr").textContent = e.message.replace(/^.*?:\s(?=Sorry|Please|Your|That|An item|Too many|Invalid)/, "");
      btn.disabled = false; syncCheckout();
    }
  }

  /* ---------- tracking ---------- */
  const STEPS = [["new", "Received"], ["preparing", "Preparing"], ["ready", "Ready"], ["completed", "Completed"]];
  let trackId = null, trackOrder = null, trackTimer = null;
  async function openTrack(id, preloaded) {
    trackId = id || store.get("pp:myorders", [])[0] || null;
    trackOrder = preloaded || null;
    tRider = null; tFitted = false;
    show("track"); renderTrack(); renderLive();
    clearInterval(trackTimer);
    const tick = async () => { if (!trackId || !$("#track").classList.contains("show")) return clearInterval(trackTimer);
      try { trackOrder = await PP.fetchOrder(trackId); renderTrack(); await refreshRider(); } catch {} };
    if (!preloaded) tick();
    trackTimer = setInterval(tick, 8000);
  }

  /* live rider map: only while this delivery is on the way, and only this order's rider */
  let tMap = null, tLayer = null, tFitted = false, tRider = null;
  async function refreshRider() {
    const o = trackOrder;
    const want = o && o.customer.type === "Delivery" && o.riderState === "on_the_way" && !["completed", "cancelled"].includes(o.status);
    if (!want) tRider = null;
    else { try { tRider = await PP.fetchOrderRider(trackId); } catch { tRider = null; } }
    renderLive();
  }
  function renderLive() {
    const box = $("#trackLive"), map = $("#trackMap"), note = $("#trackLiveNote"), r = tRider;
    if (!r) { box.classList.add("hidden"); return; }
    box.classList.remove("hidden");
    if (!r.live) { note.textContent = `🛵 ${r.rider} is on the way. The live map will show here once their location comes in.`; map.classList.add("hidden"); return; }
    map.classList.remove("hidden");
    const mins = Math.round((Date.now() - new Date(r.at)) / 60000);
    note.innerHTML = `🛵 <b>${esc(r.rider)}</b> is on the way · location updated ${mins < 1 ? "just now" : `${mins} min ago`}`;
    if (!window.L) { map.innerHTML = `<p class="muted small" style="padding:10px">Map could not load (no internet?).</p>`; return; }
    if (!tMap) {
      tMap = L.map("trackMap", { zoomControl: true }).setView([r.lat, r.lng], 15);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(tMap);
      tLayer = L.layerGroup().addTo(tMap);
    }
    setTimeout(() => tMap.invalidateSize(), 60);
    tLayer.clearLayers();
    const pts = [[r.lat, r.lng]];
    L.marker([r.lat, r.lng], { icon: L.divIcon({ className: "pin-rider", html: "<span>🛵</span>", iconSize: [32, 32] }) })
      .addTo(tLayer).bindTooltip(esc(r.rider), { permanent: true, direction: "top", offset: [0, -14] });
    if (r.dest && r.dest.lat != null) {
      pts.push([r.dest.lat, r.dest.lng]);
      L.marker([r.dest.lat, r.dest.lng], { icon: L.divIcon({ className: "pin-drop", html: "<span></span>", iconSize: [26, 26], iconAnchor: [13, 26] }) })
        .addTo(tLayer).bindTooltip("You");
    }
    if (!tFitted) { tFitted = true; setTimeout(() => pts.length > 1 ? tMap.fitBounds(pts, { padding: [40, 40], maxZoom: 16 }) : tMap.setView(pts[0], 15), 80); }
    else if (!tMap.getBounds().contains(pts[0])) tMap.panTo(pts[0]);
  }
  function renderTrack() {
    const body = $("#trackBody");
    const o = trackOrder;
    if (!trackId) { body.innerHTML = `<p class="muted">No recent orders on this device yet.</p>`; return; }
    if (!o) { body.innerHTML = `<p class="muted">Loading your order…</p>`; return; }
    const idx = STEPS.findIndex((s) => s[0] === o.status);
    const label = o.status === "cancelled" ? "Cancelled" : STEPS[idx][1];
    const ready = o.status === "ready";
    const onWay = o.riderState === "on_the_way";
    body.innerHTML = `
      <p class="muted small" style="margin:0">Order number</p>
      <div style="display:flex;justify-content:space-between;align-items:center"><h3 style="font-size:30px">${esc(o.no)}</h3>
        <span class="pill ${o.status === "cancelled" ? "closed" : ready || onWay ? "open" : ""}">${onWay && o.status !== "completed" ? "On the way" : label}</span></div>
      <div class="status-steps">${STEPS.map((s, i) => `<div class="${i <= idx ? "on" : ""}"></div>`).join("")}</div>
      ${o.customer.scheduledFor ? `<p style="margin:0 0 8px"><b>🕒 Scheduled for ${esc(PP.whenLabel(o.customer.scheduledFor))}</b></p>` : ""}
      <p style="margin:0 0 12px">${o.status === "new" ? (o.customer.scheduledFor ? "We got your order! We'll prepare it in time for your schedule." : "We got your order! We'll start on it shortly.")
        : o.status === "preparing" ? "On the grill now 🔥"
        : onWay ? "Your rider is on the way 🛵"
        : ready ? (o.customer.type === "Delivery" ? "Ready — a rider will bring it shortly." : "Ready! Come grab it at the counter.")
        : o.status === "completed" ? "Enjoy your meal. Thank you!" : "This order was cancelled. Message us if this is a mistake."}</p>
      <div class="panel" style="padding:14px">
        ${o.lines.map((l) => `<div style="display:flex;justify-content:space-between;gap:8px"><span>${l.qty}× ${esc(l.name)}${l.addonNames.length ? ` <span class="muted small">+ ${esc(l.addonNames.join(", "))}</span>` : ""}</span><span>${money(l.total)}</span></div>`).join("")}
        ${o.deliveryFee ? `<div style="display:flex;justify-content:space-between"><span>Delivery${o.customer.km ? ` (${o.customer.km} km)` : ""}</span><span>${money(o.deliveryFee)}</span></div>` : ""}
        <div style="display:flex;justify-content:space-between;font-weight:700;margin-top:6px;border-top:1px solid var(--line);padding-top:6px"><span>Total · ${esc(o.customer.payment)}</span><span>${money(o.total)}</span></div>
      </div>
      <p class="muted small" style="margin-bottom:0">${esc(o.customer.type)} · ${esc(o.customer.name)} · this page updates by itself.</p>`;
  }

  /* ---------- ui plumbing ---------- */
  function show(id) { $("#scrim").classList.add("show"); $("#" + id).classList.add("show"); }
  function hideAll() { $("#scrim").classList.remove("show"); $$(".modal.show, .drawer.show").forEach((x) => x.classList.remove("show")); }
  let tt; function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), 2600); }

  document.addEventListener("click", (e) => {
    const t = e.target.closest("button, a, .scrim");
    if (!t) return;
    if (t.matches("[data-close], .scrim")) { e.preventDefault(); hideAll(); return; }
    if (t.dataset.open === "cart") { renderCart(); show("cart"); return; }
    if (t.dataset.open === "track") { e.preventDefault(); openTrack(); return; }
    if (t.dataset.item) { openItem(t.dataset.item); return; }
    if (t.dataset.cat !== undefined) { activeCat = t.dataset.cat || null; renderMenu(); document.getElementById("menu").scrollIntoView(); return; }
    if (t.dataset.q) { modalQty = Math.max(1, modalQty + Number(t.dataset.q)); updateModalBtn(); return; }
    if (t.id === "imAdd") { addFromModal(); return; }
    if (t.dataset.line) { const l = cart[t.dataset.line]; l.qty += Number(t.dataset.d); if (l.qty < 1) cart.splice(t.dataset.line, 1); saveCart(); return; }
    if (t.id === "toCheckout") { map = null; renderCart("checkout"); return; }
    if (t.id === "backToCart") { renderCart(); return; }
    if (t.id === "placeBtn") { placeOrder(); return; }
  });
  document.addEventListener("change", (e) => { if (e.target.closest("#imAddons")) updateModalBtn(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideAll(); });

  // stock & prices refresh every 20s (and when the page comes back into view)
  PP.onChange(() => {
    S = PP.get(); renderInfo();
    const scrollY = window.scrollY; renderMenu(); window.scrollTo(0, scrollY);
    if ($("#cart").classList.contains("show") && !$("#checkoutForm")) renderCart();
    $("#cartCount").textContent = cart.reduce((t, l) => t + l.qty, 0);
  });
  setInterval(renderInfo, 60000);

  // first load
  $("#menuList").innerHTML = `<p class="muted">Loading the menu…</p>`;
  PP.initShop().then((s) => { S = s; renderInfo(); renderMenu(); renderCart(); })
    .catch((e) => { console.error(e); renderInfo(); renderMenu(); renderCart();
      toast("Can't reach the order system right now — showing the menu only."); });
})();
