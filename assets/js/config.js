/* =====================================================================
   PEPPER POINT — STARTING DATA  (edit this file to change the defaults)
   ---------------------------------------------------------------------
   Everything here can ALSO be edited from the admin page (admin.html).
   Admin edits are saved in the browser and override these defaults.
   Admin > Settings > "Reset to defaults" reloads what is in this file.

   ⚠ Prices marked  verified:false  were read from a small photo of the
     menu board or are placeholders — please check them.
   ⚠ Ingredient stock levels and unit costs are SAMPLE numbers.
     Replace them with your real ones so the payout maths is right.
   ===================================================================== */

window.PP_DEFAULTS = {
  business: {
    name: "Pepper Point",
    tagline: "Fresh-grilled burgers, rice meals & espresso.",
    est: "2021",
    address: "98 Azucena St. cor. Jasmin, Zaballero, Lucena City",
    maps: "https://maps.app.goo.gl/mVwB48LYW9nQcxUt6",
    hours: "Open everyday · 4PM – 12AM",
    openHour: 16,      // 24h clock — 16 = 4PM
    closeHour: 24,     // 24 = midnight
    phone: "+63 968 273 5027",
    facebook: "https://www.facebook.com/pepper.point.2025",
    instagram: "https://www.instagram.com/pepperpoint.lc",
    instagramHandle: "@pepperpoint.lc",
    services: ["Dine in", "Take out", "Delivery"]
  },

  settings: {
    currency: "₱",
    // Store pin from Google Maps: https://maps.app.goo.gl/mVwB48LYW9nQcxUt6
    store: { lat: 13.945722, lng: 121.611837 },
    // Delivery fee = baseFee + perKm × (km beyond includedKm, rounded up). km = straight line × roadFactor.
    delivery: { baseFee: 30, includedKm: 1, perKm: 10, maxKm: 8, roadFactor: 1.3 },
    gcashNumber: "09XX XXX XXXX",// shown to customers who pick GCash
    gcashFeePct: 0,              // % fee you lose on GCash payments (if any)
    acceptOrdersWhenClosed: false,
    orderingOn: true,            // false = online ordering paused (staff switch on the Overview / Settings)
    advanceOrders: true,         // customers may schedule an order for later
    advanceDays: 3,              // ...up to this many days ahead (max 3)
    // Suggested payout split (of profit after ingredient cost). Must add to 100.
    payoutSplit: [
      { id: "ops",     label: "Operating reserve (rent, gas, utilities)", pct: 20 },
      { id: "staff",   label: "Staff pool",                               pct: 25 },
      { id: "owner",   label: "Owner payout",                             pct: 45 },
      { id: "savings", label: "Savings / emergency fund",                 pct: 10 }
    ],
    staff: [
      { id: "s1", name: "Staff 1", weight: 1 },
      { id: "s2", name: "Staff 2", weight: 1 }
    ],
    // Riders: username must match the rider's sign-in account
    // (Supabase → Authentication → Users → Add user: rider1@pepperpoint.local)
    riders: [
      { id: "r1", name: "Rider 1", phone: "09XX XXX XXXX", username: "rider1" }
    ]
  },

  categories: [
    { id: "burgers",  label: "Burgers" },
    { id: "rice",     label: "Rice Meals" },
    { id: "solo",     label: "Solo Orders" },
    { id: "alacarte", label: "Ala Carte" },
    { id: "drinks",   label: "Drinks" }
  ],

  /* recipe = ingredients used for ONE order of the item (see ingredients below) */
  menu: [
    { id: "classic-burger", cat: "burgers", name: "Classic Burger", price: 137, verified: true,
      desc: "Fresh-grilled beef patty, cheese, lettuce and house sauce.",
      img: "assets/img/flame-burger.jpg",
      recipe: { bun: 1, beef_patty: 1, cheese: 1, lettuce: 15, house_sauce: 20, box: 1 } },
    { id: "cheese-overload", cat: "burgers", name: "Cheese Overload", price: 149, verified: true,
      desc: "Double the cheese, melted over a juicy grilled patty.",
      img: "assets/img/flame-burger.jpg",
      recipe: { bun: 1, beef_patty: 1, cheese: 3, lettuce: 15, house_sauce: 20, box: 1 } },
    { id: "hickory-bbq", cat: "burgers", name: "Hickory BBQ", price: 148, verified: false,
      desc: "Smoky hickory BBQ glaze, cheese and crisp lettuce.",
      img: "assets/img/grill-patties.jpg",
      recipe: { bun: 1, beef_patty: 1, cheese: 1, lettuce: 15, bbq_sauce: 25, box: 1 } },
    { id: "pp-wrecker", cat: "burgers", name: "PP Wrecker", price: 209, verified: false, badge: "Best seller",
      desc: "Our best seller. Double patty, bacon, cheese — built to wreck your hunger.",
      img: "assets/img/pp-wrecker-poster.jpg", imgPos: "center 62%",
      recipe: { bun: 1, beef_patty: 2, cheese: 2, bacon: 2, lettuce: 20, house_sauce: 25, box: 1 } },
    { id: "chicken-burger", cat: "burgers", name: "Chicken Burger", price: 137, verified: true,
      desc: "Crispy chicken fillet, lettuce and house sauce.",
      img: "assets/img/chicken-rice-bowl.jpg",
      recipe: { bun: 1, chicken_patty: 1, lettuce: 15, house_sauce: 20, box: 1 } },
    { id: "mini-dunks", cat: "burgers", name: "Mini Dunks", price: 179, verified: false,
      desc: "Bite-size sliders made for sharing and dunking.",
      img: "assets/img/grill-patties.jpg",
      recipe: { bun: 3, beef_patty: 1.5, cheese: 2, house_sauce: 30, box: 1 } },
    { id: "chic-bites", cat: "burgers", name: "Chic Bites", price: 189, verified: false,
      desc: "Crispy chicken bites with your choice of dip.",
      img: "assets/img/chicken-rice-bowl.jpg",
      recipe: { chicken_tenders: 5, house_sauce: 30, box: 1 } },

    { id: "ultimate-pp-steak", cat: "rice", name: "Ultimate PP Steak", price: 149, verified: true,
      desc: "Grilled PP steak with rice, egg and gravy.",
      img: "assets/img/grill-patties.jpg",
      recipe: { steak: 1, rice: 1, egg: 1, gravy: 40, box: 1 } },
    { id: "2pc-pp-steak", cat: "rice", name: "2pcs PP Steak", price: 199, verified: true,
      desc: "Two grilled PP steaks with rice and gravy.",
      img: "assets/img/grill-patties.jpg",
      recipe: { steak: 2, rice: 1, egg: 1, gravy: 50, box: 1 } },
    { id: "chicken-fingers", cat: "rice", name: "Chicken Fingers", price: 119, verified: true,
      desc: "Crumbed chicken fingers on garlic rice with dip.",
      img: "assets/img/chicken-rice-bowl.jpg",
      recipe: { chicken_tenders: 3, rice: 1, house_sauce: 25, box: 1 } },
    { id: "4pc-wings-rice", cat: "rice", name: "4pcs Chicken Wings", price: 144, verified: true,
      desc: "Four glazed wings, rice and creamy garlic dip.",
      img: "assets/img/wings-rice.jpg",
      recipe: { chicken_wings: 4, rice: 1, house_sauce: 25, box: 1 } },

    { id: "chic-n-fries", cat: "solo", name: "Chic n Fries", price: 144, verified: true,
      desc: "Crispy chicken tenders with a side of fries.",
      img: "assets/img/chicken-rice-bowl.jpg",
      recipe: { chicken_tenders: 3, fries: 120, house_sauce: 25, box: 1 } },
    { id: "mac-n-chic", cat: "solo", name: "Mac n Chic", price: 154, verified: true,
      desc: "Creamy mac & cheese topped with crispy chicken.",
      img: "assets/img/chicken-rice-bowl.jpg",
      recipe: { chicken_tenders: 2, mac: 150, cheese: 1, box: 1 } },

    { id: "flavored-fries", cat: "alacarte", name: "Flavored Fries", price: 85, verified: false,
      desc: "Golden fries tossed in your choice of flavor.",
      img: "assets/img/grill-patties.jpg",
      recipe: { fries: 180, box: 1 } },
    { id: "chicken-tenders", cat: "alacarte", name: "Chicken Tenders", price: 199, verified: false,
      desc: "Crispy, juicy tenders with dip.",
      img: "assets/img/chicken-rice-bowl.jpg",
      recipe: { chicken_tenders: 6, house_sauce: 30, box: 1 } },
    { id: "12pc-wings", cat: "alacarte", name: "12pcs Chicken Wings", price: 319, verified: false,
      desc: "A full dozen glazed wings — good for sharing.",
      img: "assets/img/wings-rice.jpg",
      recipe: { chicken_wings: 12, house_sauce: 50, box: 1 } },

    { id: "matcha-frappe", cat: "drinks", name: "Matcha Frappe", price: 129, verified: true,
      desc: "Blended matcha with milk and whipped cream.",
      img: "assets/img/matcha-series.jpg",
      recipe: { matcha: 6, milk: 180, syrup: 20, whipped: 30, cup: 1 } },
    { id: "matcha-latte", cat: "drinks", name: "Matcha Latte", price: 119, verified: true,
      desc: "Iced matcha over milk. One sip, full calm energy.",
      img: "assets/img/matcha-caramel-duo.jpg",
      recipe: { matcha: 5, milk: 200, syrup: 15, cup: 1 } },
    { id: "caramel-frappe", cat: "drinks", name: "Caramel Frappe", price: 129, verified: false,
      desc: "Blended coffee, caramel drizzle, whipped cream.",
      img: "assets/img/caramel-frappe.jpg",
      recipe: { espresso: 1, milk: 180, caramel: 25, whipped: 30, cup: 1 } },
    { id: "iced-caramel-latte", cat: "drinks", name: "Iced Caramel Latte", price: 119, verified: false,
      desc: "Espresso, milk and caramel over ice.",
      img: "assets/img/drinks-lineup.jpg",
      recipe: { espresso: 2, milk: 200, caramel: 20, cup: 1 } }
  ],

  /* Add-ons customers can tick on any item */
  addons: [
    { id: "rice",     name: "Extra rice",      price: 20, recipe: { rice: 1 } },
    { id: "egg",      name: "Egg",             price: 15, recipe: { egg: 1 } },
    { id: "bacon",    name: "Bacon",           price: 20, recipe: { bacon: 1 } },
    { id: "cheese",   name: "Cheese slice",    price: 20, recipe: { cheese: 1 } },
    { id: "sauce",    name: "Extra sauce",     price: 30, verified: false, recipe: { house_sauce: 30 } },
    { id: "gravy",    name: "Gravy",           price: 20, recipe: { gravy: 40 } },
    { id: "espresso", name: "Espresso shot",   price: 25, recipe: { espresso: 1 } },
    { id: "oat",      name: "Sub oat milk",    price: 25, recipe: { oat_milk: 180 } },
    { id: "syrup",    name: "Sugar syrup",     price: 15, recipe: { syrup: 15 } },
    { id: "whipped",  name: "Whipped cream",   price: 20, recipe: { whipped: 30 } }
  ],

  /* stock = what you have now · low = warn me at · cost = what 1 unit costs you (₱) */
  ingredients: [
    { id: "bun",             name: "Burger buns",        unit: "pcs",   stock: 60,    low: 15,   cost: 12 },
    { id: "beef_patty",      name: "Beef patties",       unit: "pcs",   stock: 60,    low: 15,   cost: 35 },
    { id: "chicken_patty",   name: "Chicken fillets",    unit: "pcs",   stock: 30,    low: 8,    cost: 30 },
    { id: "steak",           name: "PP steak",           unit: "pcs",   stock: 40,    low: 8,    cost: 45 },
    { id: "chicken_wings",   name: "Chicken wings",      unit: "pcs",   stock: 120,   low: 24,   cost: 14 },
    { id: "chicken_tenders", name: "Chicken tenders",    unit: "pcs",   stock: 90,    low: 18,   cost: 16 },
    { id: "cheese",          name: "Cheese slices",      unit: "slice", stock: 100,   low: 20,   cost: 6 },
    { id: "bacon",           name: "Bacon",              unit: "strip", stock: 40,    low: 10,   cost: 12 },
    { id: "egg",             name: "Eggs",               unit: "pcs",   stock: 60,    low: 12,   cost: 9 },
    { id: "rice",            name: "Rice",               unit: "cup",   stock: 80,    low: 15,   cost: 8 },
    { id: "fries",           name: "Fries",              unit: "g",     stock: 10000, low: 2000, cost: 0.18 },
    { id: "mac",             name: "Mac & cheese base",  unit: "g",     stock: 3000,  low: 500,  cost: 0.2 },
    { id: "lettuce",         name: "Lettuce",            unit: "g",     stock: 2000,  low: 300,  cost: 0.15 },
    { id: "house_sauce",     name: "House / garlic dip", unit: "ml",    stock: 3000,  low: 400,  cost: 0.1 },
    { id: "bbq_sauce",       name: "Hickory BBQ sauce",  unit: "ml",    stock: 2000,  low: 300,  cost: 0.12 },
    { id: "gravy",           name: "Gravy",              unit: "ml",    stock: 3000,  low: 500,  cost: 0.08 },
    { id: "espresso",        name: "Espresso shots",     unit: "shot",  stock: 200,   low: 40,   cost: 12 },
    { id: "milk",            name: "Fresh milk",         unit: "ml",    stock: 12000, low: 2000, cost: 0.1 },
    { id: "oat_milk",        name: "Oat milk",           unit: "ml",    stock: 4000,  low: 1000, cost: 0.25 },
    { id: "matcha",          name: "Matcha powder",      unit: "g",     stock: 800,   low: 150,  cost: 1.8 },
    { id: "caramel",         name: "Caramel sauce",      unit: "ml",    stock: 1500,  low: 300,  cost: 0.3 },
    { id: "syrup",           name: "Sugar syrup",        unit: "ml",    stock: 2000,  low: 300,  cost: 0.15 },
    { id: "whipped",         name: "Whipped cream",      unit: "ml",    stock: 2000,  low: 400,  cost: 0.2 },
    { id: "cup",             name: "Cups + lids",        unit: "pcs",   stock: 300,   low: 50,   cost: 6 },
    { id: "box",             name: "Food boxes / bags",  unit: "pcs",   stock: 300,   low: 50,   cost: 7 }
  ]
};
