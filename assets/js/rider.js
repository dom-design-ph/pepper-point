/* PEPPER POINT — rider page (open this on the rider's phone and keep it open while on shift) */
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (n) => PP.money(n);
  let S, me = null, known = null, freshIds = new Set(), map, layer, myMarker, watchId = null, lastSent = 0, wakeLock = null;

  async function start() {
    if (!PP.configured) { $("#err").textContent = "Database not connected yet."; return; }
    if (await PP.session()) enter();
  }
  $("#lockForm").addEventListener("submit", async (e) => {
    e.preventDefault(); $("#err").textContent = ""; $("#signInBtn").disabled = true;
    try { await PP.signIn($("#email").value.trim(), $("#pw").value); $("#pw").value = ""; enter(); }
    catch (err) { $("#err").textContent = /invalid/i.test(err.message) ? "Wrong email or password" : err.message; }
    $("#signInBtn").disabled = false;
  });
  $("#logout").onclick = async () => { stopSharing(); await PP.signOut(); location.reload(); };

  async function enter() {
    $("#lock").remove();
    try { await PP.initStaff(); }
    catch (e) {
      $("#jobs").innerHTML = `<p style="color:var(--red)">${e.message === "NOT_STAFF" ? "This account isn't set up as staff yet (or was turned off). Ask the owner or manager." : esc(e.message)}</p>`;
      if (e.message === "NOT_STAFF") await PP.signOut();
      return;
    }
    S = PP.get();
    const acc = PP.me();
    if (acc && acc.role !== "rider") { location.replace("admin.html"); return; }   // owner / manager / cashier use the staff dashboard
    const isMe = (r) => acc && r.id === acc.id;
    me = (S.settings.riders || []).find(isMe) || null;
    $("#who").textContent = me ? me.name : (acc ? acc.name : "");
    known = new Set(myJobs().map((o) => o.id));
    render();
    PP.onChange(() => {
      S = PP.get();
      if (!me) me = (S.settings.riders || []).find(isMe) || null;
      const jobs = myJobs();
      const added = jobs.filter((o) => !known.has(o.id));
      added.forEach((o) => { known.add(o.id); freshIds.add(o.id); setTimeout(() => freshIds.delete(o.id), 15000); });
      if (added.length) alertNew(added[0]);
      render();
    });
  }

  const myJobs = () => (me ? S.orders.filter((o) => o.rider === me.id && !["completed", "cancelled"].includes(o.status)) : [])
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  function render() {
    if (!me) {
      $("#jobs").innerHTML = `<div class="panel"><h3>Almost there</h3><p class="muted">Your account isn't set up as a rider yet. Ask the owner or manager to check it in <b>Staff</b>.</p></div>`;
      return;
    }
    const jobs = myJobs();
    renderMap(jobs);
    const doneToday = S.orders.filter((o) => o.rider === me.id && o.status === "completed" && new Date(o.createdAt).toDateString() === new Date().toDateString());
    const fees = doneToday.reduce((t, o) => t + (o.deliveryFee || 0), 0);
    $("#jobs").innerHTML = (jobs.length ? jobs.map(job).join("") : `<div class="panel" style="text-align:center"><h3>No deliveries right now</h3><p class="muted">Keep this page open — it will ring when one is assigned to you.</p></div>`)
      + `<p class="muted small" style="text-align:center">Today: ${doneToday.length} delivered · ${money(fees)} in delivery fees</p>`;
  }

  function job(o) {
    const c = o.customer;
    const kitchen = o.status === "ready" ? "✅ Food is ready for pick-up" : o.status === "preparing" ? "🍳 Still being prepared" : "🕒 Just received";
    return `<article class="job ${freshIds.has(o.id) ? "new" : ""}">
      <div style="display:flex;justify-content:space-between;align-items:baseline"><h3>${esc(o.no)}</h3><span class="tag ${o.riderState === "on_the_way" ? "ready" : ""}">${o.riderState === "on_the_way" ? "On the way" : "Assigned"}</span></div>
      <p class="muted small" style="margin:2px 0 10px">${kitchen}</p>
      <div><b>${esc(c.name)}</b> · <a href="tel:${esc(c.phone)}">${esc(c.phone)}</a></div>
      <div>📍 ${esc(c.address || "No address details")}${c.km ? ` <span class="muted">· ~${c.km} km</span>` : ""}</div>
      ${c.scheduledFor ? `<div><b>🕒 Deliver on ${esc(PP.whenLabel(c.scheduledFor))}</b></div>` : ""}
      ${c.notes ? `<div class="muted">📝 ${esc(c.notes)}</div>` : ""}
      <ul style="margin:8px 0;padding-left:18px">${o.lines.map((l) => `<li>${l.qty}× ${esc(l.name)}${l.addonNames.length ? ` <span class="muted">+ ${esc(l.addonNames.join(", "))}</span>` : ""}</li>`).join("")}</ul>
      <div class="collect ${c.payment === "GCash" ? "paid" : ""}">${c.payment === "GCash" ? `GCash — check the receipt · ${money(o.total)}` : `Collect cash: ${money(o.total)}`}</div>
      <div class="big">
        ${c.lat ? `<a class="btn btn-orange" href="${PP.mapsLink(c.lat, c.lng)}" target="_blank" rel="noopener">🧭 Navigate</a>` : `<span></span>`}
        <a class="btn" href="tel:${esc(c.phone)}">📞 Call customer</a>
        ${o.riderState === "on_the_way"
          ? `<button class="btn btn-orange" style="grid-column:1/-1;background:var(--green)" data-done="${o.id}">✓ Delivered &amp; paid</button>`
          : `<button class="btn btn-ghost" style="grid-column:1/-1" data-go="${o.id}">🛵 Picked up — on the way</button>`}
      </div>
    </article>`;
  }

  function renderMap(jobs) {
    if (!window.L) return;
    const st = S.settings.store;
    if (!map) {
      map = L.map("rMap", { zoomControl: false }).setView([st.lat, st.lng], 14);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
      layer = L.layerGroup().addTo(map);
    }
    layer.clearLayers();
    const pts = [[st.lat, st.lng]];
    L.marker([st.lat, st.lng], { icon: L.divIcon({ className: "pin-store", html: "<img src='assets/img/logo.png' alt=''>", iconSize: [34, 34] }) }).addTo(layer);
    jobs.filter((o) => o.customer.lat).forEach((o) => {
      pts.push([o.customer.lat, o.customer.lng]);
      L.marker([o.customer.lat, o.customer.lng], { icon: L.divIcon({ className: "pin-drop", html: "<span></span>", iconSize: [26, 26], iconAnchor: [13, 26] }) })
        .addTo(layer).bindTooltip(o.no, { permanent: true, direction: "top", offset: [0, -24] });
    });
    if (myMarker) pts.push([myMarker.getLatLng().lat, myMarker.getLatLng().lng]);
    if (pts.length > 1) map.fitBounds(pts, { padding: [30, 30], maxZoom: 16 });
  }

  /* ---------- alerts ---------- */
  let actx;
  function ring() {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.2, 0.4, 0.9, 1.1, 1.3].forEach((t, i) => {
        const o = actx.createOscillator(), g = actx.createGain();
        o.frequency.value = i % 2 ? 988 : 784;
        g.gain.setValueAtTime(0.0001, actx.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.4, actx.currentTime + t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + t + 0.18);
        o.connect(g).connect(actx.destination); o.start(actx.currentTime + t); o.stop(actx.currentTime + t + 0.2);
      });
    } catch {}
  }
  function alertNew(o) {
    ring();
    if (navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 600]);
    toast(`🛵 New delivery ${o.no} — ${o.customer.address || o.customer.name}`);
    try {
      if ("Notification" in window && Notification.permission === "granted")
        new Notification(`New delivery ${o.no}`, { body: `${o.customer.name} · ${o.customer.address || ""} · ${o.customer.payment === "GCash" ? "GCash" : "Collect " + money(o.total)}`, icon: "assets/img/logo.png", tag: o.id });
    } catch {}
  }
  $("#notifyBtn").onclick = async () => {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)(); // unlock sound on phones
    if ("Notification" in window && Notification.permission === "default") await Notification.requestPermission();
    try { if ("wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen"); } catch {}
    $("#notifyBtn").textContent = "🔔 Alerts on"; $("#notifyBtn").classList.add("on"); ring();
    toast("Alerts on. Keep this page open on your phone.");
  };
  document.addEventListener("visibilitychange", async () => { if (wakeLock && document.visibilityState === "visible") { try { wakeLock = await navigator.wakeLock.request("screen"); } catch {} } });

  /* ---------- live location ---------- */
  $("#shareBtn").onclick = () => (watchId === null ? startSharing() : stopSharing());
  function startSharing() {
    if (!me) return toast("Ask the owner to add you as a rider first");
    if (!navigator.geolocation) return toast("Location not available on this phone");
    watchId = navigator.geolocation.watchPosition((p) => {
      const { latitude: lat, longitude: lng } = p.coords;
      if (window.L && map) {
        if (!myMarker) myMarker = L.marker([lat, lng], { icon: L.divIcon({ className: "pin-rider", html: "<span>🛵</span>", iconSize: [32, 32] }) }).addTo(map);
        else myMarker.setLatLng([lat, lng]);
      }
      if (Date.now() - lastSent > 15000) { lastSent = Date.now(); PP.shareLocation(me.id, lat, lng).catch(() => {}); }
    }, () => { toast("Location permission denied"); stopSharing(); }, { enableHighAccuracy: true, maximumAge: 10000 });
    $("#shareBtn").textContent = "📍 Sharing location"; $("#shareBtn").classList.add("on");
  }
  function stopSharing() {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    if (me) PP.stopSharing(me.id).catch(() => {});
    if (myMarker && map) { map.removeLayer(myMarker); myMarker = null; }
    $("#shareBtn").textContent = "📍 Share my location"; $("#shareBtn").classList.remove("on");
  }

  /* ---------- actions ---------- */
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    try {
      if (b.dataset.go) { b.disabled = true; await PP.setRiderState(b.dataset.go, "on_the_way"); toast("Customer can see you're on the way"); if (watchId === null) startSharing(); }
      if (b.dataset.done) { if (!confirm("Mark as delivered and paid?")) return; b.disabled = true; await PP.setRiderState(b.dataset.done, "delivered"); toast("Delivered ✓"); }
    } catch (err) { toast("⚠ " + err.message); b.disabled = false; }
  });

  let tt; function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), 3500); }
  start();
})();
