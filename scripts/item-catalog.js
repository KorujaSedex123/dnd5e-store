/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

/**
 * Builds a name-indexed catalog of every store item across the configured
 * compendiums (default D&D 5e system packs + custom categories + custom tab).
 * Used by the sell tab to validate and price the player's inventory.
 *
 * Hidden items are included by design — store visibility does not affect
 * sellability. Extracted from `store-app.js` as a pure async function that
 * takes all inputs explicitly.
 */

import {
    getDefaultCompendiumPacks,
    getValidItemTypes,
    itemPriceToCp,
    normalizePriceCp
} from "./store-utils.js";
import { cleanDescriptionString } from "./item-display.js";

/**
 * @param {Object} opts
 * @param {number} opts.priceMod - Global price modifier (percentage / 100)
 * @param {Object} opts.priceOverrides - Manual price overrides (in integer cp), keyed by item name
 * @param {boolean} opts.useDefaultCompendiums - Whether default system compendiums are active
 * @param {Array} opts.customCompendiums - Custom per-category compendium config objects
 * @param {Array} opts.customTabCompendiums - Custom tab compendium pack IDs
 * @returns {Promise<Map<string, {basePrice: number, img: string, uuid: string, description: string}>>}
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

    // --- Default D&D 5e system compendiums (auto-detected 2024 vs 2014) ---
    if (useDefaultCompendiums) {
        const defaultPackIds = [...new Set(getDefaultCompendiumPacks())];
        const results = await Promise.all(
            defaultPackIds.map(id => game.packs.get(id)?.getDocuments() ?? Promise.resolve([]))
        );
        for (const docs of results) {
            for (const doc of docs) {
                if (!validTypes.includes(doc.type)) continue;
                if (seenNames.has(doc.name)) continue;
                seenNames.add(doc.name);

                let basePrice = normalizePriceCp(Math.ceil(itemPriceToCp(doc) * priceMod), { rounding: "ceil" });
                if (priceOverrides.hasOwnProperty(doc.name)) basePrice = priceOverrides[doc.name];

                const rawDesc = String(doc.system?.description?.value ?? doc.system?.description ?? "");
                catalog.set(doc.name, {
                    basePrice,
                    img: doc.img,
                    uuid: doc.uuid,
                    description: cleanDescriptionString(rawDesc)
                });
            }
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
        allCustomPackIds.map(id => game.packs.get(id)?.getDocuments() ?? Promise.resolve([]))
    );
    for (const docs of customResults) {
        for (const doc of docs) {
            if (!validTypes.includes(doc.type)) continue;
            if (seenNames.has(doc.name)) continue;
            seenNames.add(doc.name);

            let basePrice = normalizePriceCp(Math.ceil(itemPriceToCp(doc) * priceMod), { rounding: "ceil" });
            if (priceOverrides.hasOwnProperty(doc.name)) basePrice = priceOverrides[doc.name];

            const rawDescCustom = String(
                foundry.utils.getProperty(doc, "system.description.value")
                || foundry.utils.getProperty(doc, "system.description")
                || ""
            );
            catalog.set(doc.name, {
                basePrice,
                img: doc.img,
                uuid: doc.uuid,
                description: cleanDescriptionString(rawDescCustom)
            });
        }
    }

    return catalog;
}
