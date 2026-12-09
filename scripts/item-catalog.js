/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

/**
 * Compendium document cache and name-indexed store catalog builder.
 *
 * `CompendiumCache` memoizes `pack.getDocuments()` calls per session and invalidates
 * automatically whenever a compendium pack or compendium item document changes,
 * eliminating redundant IndexedDB round-trips on tab switches and re-renders.
 *
 * `buildStoreCatalogIndex` builds a name-indexed catalog across all configured packs
 * (default D&D 5e packs + custom categories + custom tab) for the sell tab.
 * Hidden items are included by design — store visibility does not affect sellability.
 */

import {
    getDefaultCompendiumPacks,
    getValidItemTypes,
    getBundleQuantity,
    itemPriceToCp,
    normalizePriceCp
} from "./store-utils.js";
import { cleanDescriptionString } from "./item-display.js";

// ---------------------------------------------------------------
// Compendium Document Cache
// ---------------------------------------------------------------

const _packCache = new Map();
let _cacheHooksRegistered = false;

function _ensureCacheHooks() {
    if (_cacheHooksRegistered || typeof Hooks === "undefined") return;
    _cacheHooksRegistered = true;

    Hooks.on("updateCompendium", (pack) => {
        if (pack?.collection) _packCache.delete(pack.collection);
    });
    Hooks.on("createItem", (doc) => {
        if (doc?.pack) _packCache.delete(doc.pack);
    });
    Hooks.on("updateItem", (doc) => {
        if (doc?.pack) _packCache.delete(doc.pack);
    });
    Hooks.on("deleteItem", (doc) => {
        if (doc?.pack) _packCache.delete(doc.pack);
    });
}

/**
 * Clears cached compendium documents for a single pack or all packs.
 * @param {string|null} [packId=null] - Pack collection ID, or null to clear everything
 */
export function clearCompendiumCache(packId = null) {
    if (packId) {
        _packCache.delete(packId);
    } else {
        _packCache.clear();
    }
}

/**
 * Session-level cache for Foundry compendium `getDocuments()` queries.
 */
export const CompendiumCache = {
    /**
     * Fetches and caches all documents in the given compendium pack.
     * Returns an empty array if the pack does not exist or fails to load.
     * @param {string} packId - Compendium collection ID (e.g. "dnd5e.equipment24")
     * @returns {Promise<Array<Item>>}
     */
    async getPackDocuments(packId) {
        if (!packId || typeof game === "undefined" || !game?.packs) return [];
        _ensureCacheHooks();

        if (_packCache.has(packId)) {
            return _packCache.get(packId);
        }

        const pack = game.packs.get(packId);
        if (!pack) return [];

        try {
            const docs = await pack.getDocuments();
            _packCache.set(packId, docs);
            return docs;
        } catch {
            return [];
        }
    },

    clearCompendiumCache
};

// ---------------------------------------------------------------
// Sell Catalog Index Builder
// ---------------------------------------------------------------

/**
 * @param {Object} opts
 * @param {number} opts.priceMod - Global price modifier (percentage / 100)
 * @param {Object} opts.priceOverrides - Manual price overrides (in integer cp), keyed by item name
 * @param {boolean} opts.useDefaultCompendiums - Whether default system compendiums are active
 * @param {Array} opts.customCompendiums - Custom per-category compendium config objects
 * @param {Array} opts.customTabCompendiums - Custom tab compendium pack IDs
 * @returns {Promise<Map<string, {basePrice: number, bundleQty: number, unitBasePrice: number, img: string, uuid: string, description: string}>>}
 */
export async function buildStoreCatalogIndex({
    priceMod,
    priceOverrides,
    useDefaultCompendiums,
    customCompendiums,
    customTabCompendiums
}) {
    const catalog = new Map();
    const seenNames = new Set();
    const validTypes = getValidItemTypes();

    const addDocToCatalog = (doc, isCustom = false) => {
        if (!validTypes.includes(doc.type)) return;
        if (seenNames.has(doc.name)) return;
        seenNames.add(doc.name);

        let basePrice = normalizePriceCp(Math.ceil(itemPriceToCp(doc) * priceMod), { rounding: "ceil" });
        if (priceOverrides.hasOwnProperty(doc.name)) basePrice = priceOverrides[doc.name];

        const bundleQty = getBundleQuantity(doc);
        const unitBasePrice = bundleQty > 1 ? Math.floor(basePrice / bundleQty) : basePrice;

        const rawDesc = isCustom
            ? String(
                foundry.utils.getProperty(doc, "system.description.value")
                || foundry.utils.getProperty(doc, "system.description")
                || ""
            )
            : String(doc.system?.description?.value ?? doc.system?.description ?? "");

        catalog.set(doc.name, {
            basePrice,
            bundleQty,
            unitBasePrice,
            img: doc.img,
            uuid: doc.uuid,
            description: cleanDescriptionString(rawDesc)
        });
    };

    // --- Default D&D 5e system compendiums (auto-detected 2024 vs 2014) ---
    if (useDefaultCompendiums) {
        const defaultPackIds = [...new Set(getDefaultCompendiumPacks())];
        const results = await Promise.all(
            defaultPackIds.map(id => CompendiumCache.getPackDocuments(id))
        );
        for (const docs of results) {
            for (const doc of docs) addDocToCatalog(doc, false);
        }
    }

    // --- Custom category compendiums + custom tab compendiums ---
    const customCategoryPackIds = (customCompendiums || [])
        .filter(c => c?.pack)
        .map(c => c.pack);
    const customTabPackIds = (customTabCompendiums || [])
        .filter(p => p?.trim());
    const allCustomPackIds = [...new Set([...customCategoryPackIds, ...customTabPackIds])];

    const customResults = await Promise.all(
        allCustomPackIds.map(id => CompendiumCache.getPackDocuments(id))
    );
    for (const docs of customResults) {
        for (const doc of docs) addDocToCatalog(doc, true);
    }

    return catalog;
}
