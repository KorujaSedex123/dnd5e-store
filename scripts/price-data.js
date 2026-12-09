/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

/**
 * Fallback pricing by D&D 5e magic item rarity (in integer copper pieces).
 * Used when an item has neither a store price flag nor a native system.price value.
 * Values follow the 2024 DMG magic item crafting/pricing guidelines (halved for consumables).
 */
export const RARITY_FALLBACK_PRICES_CP = {
    common:    10000,    // 100 gp
    uncommon:  40000,    // 400 gp
    rare:      400000,   // 4,000 gp
    veryRare:  4000000,  // 40,000 gp
    legendary: 20000000, // 200,000 gp
    artifact:  0
};

/**
 * Returns the fallback price in integer copper pieces for an item based on rarity and type.
 * Consumables are priced at half the standard rarity price.
 * Returns 0 for mundane, artifact, or unrecognized rarities.
 * @param {string} rarity - D&D 5e rarity key
 * @param {string} [itemType] - Foundry Item type (e.g., "consumable")
 * @returns {number} Fallback price in integer cp
 */
export function getRarityFallbackPriceCp(rarity, itemType) {
    if (!rarity || rarity === "mundane" || rarity === "artifact") return 0;
    const base = RARITY_FALLBACK_PRICES_CP[rarity];
    if (!base) return 0;
    return itemType === "consumable" ? Math.floor(base / 2) : base;
}
