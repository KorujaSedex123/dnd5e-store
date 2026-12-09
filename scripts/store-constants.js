/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

/**
 * Shared constants for the D&D 5e Store module.
 * Centralizes category definitions, rarity metadata, type mappings, shop presets,
 * and export keys to avoid duplication across multiple application files.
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
    "Magic & Loot": ["equipment", "loot", "container", "tool"]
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

/** Non-shop D&D 5e system compendiums always excluded from custom compendium selection */
export const NON_SHOP_SYSTEM_PACKS = [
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

/**
 * Returns the system compendiums to exclude from custom compendium selection
 * for the active D&D 5e rules version, so only the active ruleset's default shop packs
 * plus non-shop packs are excluded.
 * @param {"modern"|"legacy"} [rulesVersion="modern"]
 * @returns {string[]}
 */
export function getExcludedSystemPacks(rulesVersion = "modern") {
    const activeDefaults = rulesVersion === "legacy"
        ? ["dnd5e.items", "dnd5e.tradegoods"]
        : ["dnd5e.equipment24"];
    return [...activeDefaults, ...NON_SHOP_SYSTEM_PACKS];
}

/** Legacy full list of excluded system compendiums (kept for compatibility) */
export const EXCLUDED_SYSTEM_PACKS = [
    "dnd5e.items",
    "dnd5e.tradegoods",
    "dnd5e.equipment24",
    ...NON_SHOP_SYSTEM_PACKS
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

function _rarityFilter(...enabled) {
    const set = new Set(enabled);
    const map = {};
    for (const key of RARITY_KEYS) {
        map[key] = set.has(key);
    }
    return map;
}

/** Built-in starter D&D 5e shop presets for quick profile setup */
export const SHOP_PRESETS = {
    "Blacksmith": {
        storeName: "The Iron Anvil — Blacksmith",
        vendorName: "Tordek Ironforge",
        vendorDescription: "Master smith dealing in finely tempered weapons, shields, and armor.",
        hiddenCategories: {
            "Consumables": true,
            "Gear & Tools": true,
            "Magic & Loot": true,
            "CustomTab": true
        },
        allowedRarities: {
            "Weapons": _rarityFilter("mundane", "common", "uncommon"),
            "Armor & Shields": _rarityFilter("mundane", "common", "uncommon")
        },
        priceModifier: 100,
        sellRatio: 0.5,
        useDefaultCompendiums: true
    },
    "Apothecary": {
        storeName: "The Amber Vial — Apothecary",
        vendorName: "Mira Willowherb",
        vendorDescription: "Alchemist & herbalist stocking healing draughts, antitoxins, oils, and rare concoctions.",
        hiddenCategories: {
            "Weapons": true,
            "Armor & Shields": true,
            "Gear & Tools": true,
            "Magic & Loot": true,
            "CustomTab": true
        },
        allowedRarities: {
            "Consumables": _rarityFilter("mundane", "common", "uncommon", "rare")
        },
        priceModifier: 100,
        sellRatio: 0.5,
        useDefaultCompendiums: true
    },
    "General Store": {
        storeName: "Crossroads Outfitter — General Store",
        vendorName: "Bramwell Goodbarrel",
        vendorDescription: "Everyday adventuring gear, packs, tools, rations, and travel supplies.",
        hiddenCategories: {
            "Magic & Loot": true
        },
        allowedRarities: {
            "Weapons": _rarityFilter("mundane"),
            "Armor & Shields": _rarityFilter("mundane"),
            "Consumables": _rarityFilter("mundane", "common"),
            "Gear & Tools": _rarityFilter("mundane", "common")
        },
        priceModifier: 100,
        sellRatio: 0.5,
        useDefaultCompendiums: true
    },
    "Tavern & Inn": {
        storeName: "The Gilded Flagon — Tavern & Inn",
        vendorName: "Marta Copperkettle",
        vendorDescription: "Warm beds, hearty meals, ale, and local services for weary travelers.",
        hiddenCategories: {
            "Weapons": true,
            "Armor & Shields": true,
            "Consumables": true,
            "Gear & Tools": true,
            "Magic & Loot": true
        },
        allowedRarities: {},
        priceModifier: 100,
        sellRatio: 0.4,
        useDefaultCompendiums: false
    },
    "Arcane Emporium": {
        storeName: "The Astral Curio — Arcane Emporium",
        vendorName: "Archmage Vaelen",
        vendorDescription: "Enchanted relics, wondrous items, spell scrolls, and rare magical arms.",
        hiddenCategories: {
            "Gear & Tools": true,
            "CustomTab": true
        },
        allowedRarities: {
            "Weapons": _rarityFilter("common", "uncommon", "rare", "veryRare"),
            "Armor & Shields": _rarityFilter("common", "uncommon", "rare", "veryRare"),
            "Consumables": _rarityFilter("common", "uncommon", "rare", "veryRare"),
            "Magic & Loot": _rarityFilter("common", "uncommon", "rare", "veryRare", "legendary")
        },
        priceModifier: 115,
        sellRatio: 0.5,
        useDefaultCompendiums: true
    }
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
    "stackPurchases",
    "chatPrivacy", "chatMessageStyle",
    "vendorName", "vendorDescription", "vendorImage", "vendorActorId",
    "vendorGoldEnabled", "vendorGoldReserve",
    "vendorRelationships", "vendorRelationLevels",
    "vendorCharismaEnabled", "vendorCharismaModifier", "vendorCharismaSource",
    "negotiationsEnabled"
];

/** Settings keys saved and restored per merchant profile */
export const PROFILE_SETTINGS = EXPORTABLE_SETTINGS.filter(
    key => key !== "chatPrivacy" && key !== "chatMessageStyle"
);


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
