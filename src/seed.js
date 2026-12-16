// Starter data. Everything here can be edited in Office → Settings.
import products from "./data/products.json";
import categories from "./data/categories.json";

// Real catalogue exported from Odyssey (106 products, 14 categories).
// Codes that are booked most often on burst call-outs start on the "Quick Spares" strip.
const QUICK_CODES = [
  "HD110100160006", // 110mm HDPE pipe 6m
  "EFC110", // 110mm electrofusion coupling
  "VJCRE080", // 80mm VJ coupling
  "VJCRE100A", // 100mm VJ coupling
  "VJCRE150", // 150mm VJ coupling
  "VJRAFE100", // 100 VJ flange adaptor
  "SADP110025R", // 110x1 saddle
  "COMC020", // 20mm compression coupling
  "COMC025", // 25mm compression coupling
  "VBV015", // 15mm ball valve
  "GASFFRT100", // 100mm gasket
  "GBN16065WS", // M16x65 bolt set
];

export const CATEGORY_ICONS = {
  "Bolt Sets": "🔩",
  "Compression Adaptors": "🔧",
  Couplings: "🔗",
  "Distance Pieces": "📏",
  Elbows: "↪️",
  "Flange Adaptors": "⭕",
  Gaskets: "⚫",
  Hydrants: "🚒",
  Nipples: "🔹",
  Pipes: "🟫",
  Reducers: "🔻",
  Saddles: "🧷",
  Tees: "⊤",
  Valves: "🚰",
};

export function seedCatalog() {
  return products.map((p) => ({
    code: p.code,
    name: p.name,
    category: p.category,
    barcode: p.barcode || "",
    costExcl: p.costExcl,
    priceIncl: p.priceIncl, // selling price incl. VAT (from Odyssey)
    stock: p.stock,
    quick: QUICK_CODES.includes(p.code),
    active: true,
  }));
}

export function seedCategories() {
  return [...categories];
}

export function seedDepartments() {
  return [
    { id: "dep-emergency", name: "Emergency Call-Outs", icon: "🚨" },
    { id: "dep-routine", name: "Routine Maintenance", icon: "🛠️" },
    { id: "dep-pipework", name: "Pipework & Reticulation", icon: "🟫" },
    { id: "dep-install", name: "Site Installations", icon: "🏗️" },
    { id: "dep-valves", name: "Valves & Hydrants", icon: "🚰" },
    { id: "dep-connections", name: "Connections & Meters", icon: "🔗" },
  ];
}

export function seedWorkers() {
  // Placeholder crew – replace in Office → Settings → Crew, or tap "Add my name" on Step 1.
  return [
    { id: "w-1", name: "Foreman – Team A" },
    { id: "w-2", name: "Foreman – Team B" },
    { id: "w-3", name: "Standby Crew" },
  ];
}

export function seedClients() {
  // Placeholder clients – edit or delete in Office → Settings → Clients.
  return [
    { id: "c-1", name: "Local Municipality – Water Services", email: "", phone: "", vatNo: "", address: "", sites: ["Main Reservoir", "Pump Station 2", "Township Reticulation"] },
    { id: "c-2", name: "Riverside Estate HOA", email: "", phone: "", vatNo: "", address: "", sites: ["Gate 1", "Gate 2", "Clubhouse"] },
    { id: "c-3", name: "Greenfields Farm", email: "", phone: "", vatNo: "", address: "", sites: ["Irrigation Line", "Borehole 1"] },
    { id: "c-4", name: "Industrial Park Body Corporate", email: "", phone: "", vatNo: "", address: "", sites: ["Unit 12", "Main Line"] },
  ];
}

export function seedSettings() {
  return {
    companyName: "Ruvan Construction",
    tradingAs: "Midnight Spares",
    companyAddress: "",
    companyPhone: "",
    companyEmail: "",
    companyVatNo: "",
    bankDetails: "",
    invoiceTerms: "Payment due within 30 days of invoice date.",
    vatRate: 15,
    jobPrefix: "MS",
    deviceCode: "", // e.g. "B" on a second phone → MS-2026-B001 (stops two phones making the same number offline)
    invoicePrefix: "INV",
    officeEmail: "",
    officeWhatsApp: "",
    showPricesToCrew: false,
    combineInvoiceLines: true,
    callOutFee: 0,
    pinHash: "", // empty = default PIN 2580
    labourRate: 0, // per hour, excl. VAT – used by "Labour from job cards" on invoices
    publishKey: "", // same as CATALOG_PUBLISH_KEY on Netlify – lets this phone publish the parts list
    syncEnabled: false,
    syncKey: "",
    autoLockMinutes: 30,
  };
}
