/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

/**
 * Shared constants for the D&D 5e Store module.
 * Centralizes category definitions, rarity metadata, type mappings, and export keys
 * to avoid duplication across multiple application files.
 */

export const MODULE_ID = "dnd5e-store";

/**
 * Sell tab definition — prepended to the category list for non-GM players.
 * Uses an icon-only display to preserve the existing tab layout width.
 */
export const SELL_TAB = {
    id: "sell",
    label: "My Inventory",
    icon: "fa-sack-dollar",
    iconOnly: true
};

/**
 * Party inventory tab definition — prepended right after the sell tab for
 * non-GM players when a Party (Group) Actor is configured. Icon-only, same square
 * layout as SELL_TAB. Shows the Party Actor's items and lets players sell
 * them directly, mirroring the personal "My Inventory" tab.
 */
export const PARTY_SELL_TAB = {
    id: "party-sell",
    label: "Party Inventory",
    icon: "fa-users",
    iconOnly: true
};

/** D&D 5e equipment subtypes considered armor or shields */
export const ARMOR_EQUIPMENT_TYPES = ["light", "medium", "heavy", "natural", "shield"];

/** Standard store categories with their display labels and data keys */
export const STANDARD_CATEGORIES = [
    { id: "weapons", label: "Weapons", key: "Weapons" },
    { id: "armor", label: "Armor & Shields", key: "Armor & Shields" },
    { id: "consumables", label: "Consumables", key: "Consumables" },
    { id: "gear", label: "Gear & Tools", key: "Gear & Tools" },
    { id: "magic", label: "Magic & Loot", key: "Magic & Loot" }
];

/** Maps category keys to the D&D 5e Foundry item types expected in that category */
export const CATEGORY_ITEM_TYPES = {
    "Weapons": ["weapon"],
    "Armor & Shields": ["equipment"],
    "Consumables": ["consumable"],
    "Gear & Tools": ["equipment", "tool", "container", "loot"],
    "Magic & Loot": ["equipment", "loot"]
};

/** Base valid item types for store display */
export const VALID_ITEM_TYPES = ["weapon", "equipment", "consumable", "tool", "loot", "container"];

/** Ordered D&D 5e rarity keys used for filtering, grouping, and stock defaults */
export const RARITY_KEYS = ["mundane", "common", "uncommon", "rare", "veryRare", "legendary", "artifact"];

/** Metadata for each D&D 5e rarity bucket */
export const RARITY_CONFIG = {
    mundane:   { key: "mundane",   label: "Mundane",   short: "M",  order: 0 },
    common:    { key: "common",    label: "Common",    short: "C",  order: 1 },
    uncommon:  { key: "uncommon",  label: "Uncommon",  short: "U",  order: 2 },
    rare:      { key: "rare",      label: "Rare",      short: "R",  order: 3 },
    veryRare:  { key: "veryRare",  label: "Very Rare", short: "VR", order: 4 },
    legendary: { key: "legendary", label: "Legendary", short: "L",  order: 5 },
    artifact:  { key: "artifact",  label: "Artifact",  short: "A",  order: 6 }
};

/** Default allowed rarities map (all enabled) */
export const DEFAULT_ALLOWED_RARITIES = {
    mundane: true,
    common: true,
    uncommon: true,
    rare: true,
    veryRare: true,
    legendary: true,
    artifact: true
};

/** System compendiums excluded from custom compendium selection (already used by default tabs or non-item packs) */
export const EXCLUDED_SYSTEM_PACKS = [
    "dnd5e.items",
    "dnd5e.tradegoods",
    "dnd5e.equipment24",
    "dnd5e.spells",
    "dnd5e.spells24",
    "dnd5e.backgrounds",
    "dnd5e.classes",
    "dnd5e.classes24",
    "dnd5e.subclasses",
    "dnd5e.classfeatures",
    "dnd5e.races",
    "dnd5e.origins24",
    "dnd5e.feats24",
    "dnd5e.monsterfeatures",
    "dnd5e.monsterfeatures24"
];

/** Icon mapping for category cards in config UI */
export const CATEGORY_ICONS = {
    "Weapons": "fa-sword",
    "Armor & Shields": "fa-shield-halved",
    "Consumables": "fa-flask-round-potion",
    "Gear & Tools": "fa-toolbox",
    "Magic & Loot": "fa-gem",
    "CustomTab": "fa-store"
};

/** Settings keys included in profile save/load and import/export */
export const EXPORTABLE_SETTINGS = [
    "storeName", "priceModifier", "allowedRarities", "hiddenCategories",
    "customCompendiums", "priceOverrides", "saleDiscount", "saleItems",
    "hiddenItems", "blockedSaleItems", "blockedPurchaseItems", "lockedItems",
    "epicItems", "epicIcon", "epicColor", "epicLabel", "epicEffect",
    "partyActorId", "customTabName", "customTabCompendiums", "customTabRarityGroup",
    "useDefaultCompendiums", "sellRatio", "stockEnabled", "showStockQuantity", "randomizerSettings",
    "currencyMode", "singleCurrency", "includeElectrum", "useRarityFallbackPrices",
    "chatPrivacy", "chatMessageStyle",
    "vendorName", "vendorDescription", "vendorImage", "vendorRelationships", "vendorRelationLevels",
    "vendorCharismaEnabled", "vendorCharismaModifier", "vendorCharismaSource",
    "negotiationsEnabled"
];

/** Settings stored as objects (used for merge logic during import) */
export const OBJECT_SETTINGS = [
    "allowedRarities", "hiddenCategories", "priceOverrides", "saleItems",
    "hiddenItems", "blockedSaleItems", "blockedPurchaseItems", "lockedItems",
    "epicItems", "randomizerSettings"
];

/** Settings stored as arrays (used for merge logic during import) */
export const ARRAY_SETTINGS = ["customCompendiums", "customTabCompendiums"];

/** Vendor relationship levels with labels and price direction metadata */
export const VENDOR_RELATION_LEVELS = [
    { level: -2, label: "Hostile",     direction: "up"   },
    { level: -1, label: "Distrustful", direction: "up"   },
    { level:  0, label: "Neutral",     direction: "none" },
    { level:  1, label: "Friendly",    direction: "down" },
    { level:  2, label: "Allied",      direction: "down" },
];

/** Flag keys for per-item store metadata stored in flags.dnd5e-store.* */
export const STORE_FLAGS = {
    price:  "price",
    rarity: "rarity",
    header: "header"
};

/** Flag key for the active negotiation state stored on the Party Actor */
export const NEGOTIATION_FLAG_KEY = "negotiation";

/**
 * Negotiation stage identifiers.
 * Represent the current turn in the buy/sell bargaining flow.
 */
export const NEGOTIATION_STAGES = Object.freeze({
    PENDING_GM:       "pending_gm",
    PENDING_PLAYER:   "pending_player",
    PENDING_GM_FINAL: "pending_gm_final",
    ACCEPTED:         "accepted",
    CANCELLED:        "cancelled"
});
