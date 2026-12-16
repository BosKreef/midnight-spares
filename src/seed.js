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

export function seedWorkers() {
  // Placeholder names – replace in Settings, or tap "Add my name".
  return [
    { id: "w-1", name: "Foreman – Team A" },
    { id: "w-2", name: "Foreman – Team B" },
    { id: "w-3", name: "Standby Crew" },
  ];
}

export function seedSettings() {
  return {
    companyName: "HSSE Consult & Trading",
    companyAddress: "10 Mikro Street, LHP\nBloemfontein",
    companyVatNo: "4920268523",
    tradingAs: "Midnight Spares",
    companyPhone: "",
    officeWhatsApp: "", // optional: number the slip is usually sent to
    slipPrefix: "MS",
    deviceCode: "", // e.g. "B" on a second phone → MS-2026-B001
    showPrices: true, // print prices on the PDF (can be switched off in Settings)
    vatRate: 15,
    pinHash: "", // empty = default PIN 2580 (protects Settings only)
    publishKey: "", // same as CATALOG_PUBLISH_KEY on Netlify
    autoLockMinutes: 15,
  };
}
