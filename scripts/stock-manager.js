/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

import { MODULE_ID, RARITY_KEYS } from "./store-constants.js";
import { queryDecrementStock, queryIncrementStock } from "./socket.js";

/**
 * StockManager - Manages the limited stock system and vendor gold reserve.
 * Uses Actor Flags on the configured Group / Party Actor to store stock data.
 * Stock writes are delegated to the GM via the query system (socket.js).
 * Players do NOT need Owner permission on the Party Actor.
 *
 * Data structure:
 * stock_<profile>: {
 *   version: number,
 *   items: {
 *     [sanitizedUuid]: { stockpile: { q: quantity, r: restockQuantity, u: unlimited } }
 *   },
 *   categoryDefaults: { [category]: { mundane, common, uncommon, rare, veryRare, legendary, artifact } }
 * }
 *
 * Note: UUIDs are sanitized (dots replaced with pipes) to avoid Foundry dot-path conflicts.
 * Ex: "Compendium.dnd5e.equipment24.Item.ABC123" -> "Compendium|dnd5e|equipment24|Item|ABC123"
 */

export class StockManager {
    /**
     * Sanitizes a UUID for use as an object key (replaces dots with pipes).
     * @param {string} uuid - Original UUID
     * @returns {string} Sanitized UUID
     */
    static sanitizeKey(uuid) {
        return uuid.replace(/\./g, "|");
    }

    /**
     * Restores the original UUID from a sanitized key.
     * @param {string} key - Sanitized key
     * @returns {string} Original UUID
     */
    static unsanitizeKey(key) {
        return key.replace(/\|/g, ".");
    }

    /**
     * Returns the active stock namespace key for the current profile.
     * Namespaces stock data per-profile so multiple profiles on the same
     * Party Actor don't collide in a single flag bucket.
     * @returns {string} e.g. "stock_Default", "stock_Blacksmith"
     */
    static getStockKey() {
        const profile = game.settings.get(MODULE_ID, "currentProfile") || "Default";
        const safeProfile = profile.replace(/[^a-zA-Z0-9_-]/g, "_");
        return `stock_${safeProfile}`;
    }

    /**
     * Returns the configured Group / Party Actor used to store stock flags.
     * @returns {Actor|null}
     */
    static getStoreActor() {
        const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
        if (!partyActorId) return null;

        const actor = game.actors.get(partyActorId);
        if (!actor) return null;

        return actor;
    }

    /**
     * Initializes stock data on the Party Actor for the active profile if absent.
     * @returns {Promise<boolean>} Success
     */
    static async initializeStockData() {
        const actor = this.getStoreActor();
        if (!actor) return false;

        if (!game.user.isGM) return false;

        const stockKey = this.getStockKey();
        const existingStock = actor.getFlag(MODULE_ID, stockKey);
        if (!existingStock) {
            try {
                await actor.setFlag(MODULE_ID, stockKey, {
                    version: 1,
                    items: {},
                    categoryDefaults: this._getDefaultCategorySettings()
                });
                console.log(`${MODULE_ID} | Stock data initialized for profile "${stockKey}"`);
            } catch (err) {
                console.error(`${MODULE_ID} | Error initializing stock data:`, err);
                return false;
            }
        }

        return true;
    }

    /**
     * Checks whether the limited stock system is enabled.
     * @returns {boolean}
     */
    static isStockEnabled() {
        return game.settings.get(MODULE_ID, "stockEnabled") ?? false;
    }

    /**
     * Returns the full sanitized stock map (`{ [sanitizedUuid]: { stockpile } }`) for
     * the active profile so callers can read stock once per render instead of per item.
     * @returns {Object}
     */
    static getStockMap() {
        if (!this.isStockEnabled()) return {};

        const actor = this.getStoreActor();
        if (!actor) return {};

        return actor.getFlag(MODULE_ID, `${this.getStockKey()}.items`) || {};
    }

    /**
     * Gets the current stock quantity for an item.
     * @param {string} itemUuid - Item UUID
     * @returns {number|null} Quantity (null = unlimited)
     */
    static getStock(itemUuid) {
        if (!this.isStockEnabled()) return null;

        const stockData = this.getStockMap();
        const key = this.sanitizeKey(itemUuid);
        const itemStock = stockData[key];

        if (!itemStock?.stockpile || itemStock.stockpile.u) return null;
        return itemStock.stockpile.q ?? 0;
    }

    /**
     * Checks whether an item is explicitly marked as unlimited stock.
     * @param {string} itemUuid - Item UUID
     * @returns {boolean} True if unlimited (u: true)
     */
    static isUnlimited(itemUuid) {
        if (!this.isStockEnabled()) return false;

        const stockData = this.getStockMap();
        const key = this.sanitizeKey(itemUuid);
        const itemStock = stockData[key];

        return itemStock?.stockpile?.u === true;
    }

    /**
     * Sets stock quantity for a single item (GM only).
     * @param {string} itemUuid - Item UUID
     * @param {number} quantity - Quantity
     * @param {boolean} [unlimited=false] - If true, ignores quantity
     * @returns {Promise<boolean>} Success
     */
    static async setStock(itemUuid, quantity, unlimited = false) {
        if (!game.user.isGM) {
            console.warn(`${MODULE_ID} | Only GM can set stock`);
            return false;
        }

        const actor = this.getStoreActor();
        if (!actor) return false;

        try {
            const key = this.sanitizeKey(itemUuid);
            const stockKey = this.getStockKey();
            const stockItems = foundry.utils.deepClone(actor.getFlag(MODULE_ID, `${stockKey}.items`) || {});
            const existingRestock = stockItems[key]?.stockpile?.r;

            stockItems[key] = {
                stockpile: {
                    q: unlimited ? null : Math.max(0, quantity),
                    r: existingRestock ?? (unlimited ? 0 : Math.max(0, quantity)),
                    u: unlimited
                }
            };

            await actor.setFlag(MODULE_ID, `${stockKey}.items`, stockItems);
            return true;
        } catch (err) {
            console.error(`${MODULE_ID} | Error setting stock for "${itemUuid}":`, err);
            return false;
        }
    }

    /**
     * Decrements stock for an item via GM query to avoid race conditions.
     * @param {string} itemUuid - Item UUID
     * @param {number} [amount=1] - Quantity to decrement
     * @returns {Promise<boolean>} Whether the decrement succeeded
     */
    static async decrementStock(itemUuid, amount = 1) {
        if (!this.isStockEnabled()) return true;
        const actor = this.getStoreActor();
        if (!actor) return true;

        const result = await queryDecrementStock(itemUuid, amount);
        return result.ok;
    }

    /**
     * Increments stock for an item via GM query to avoid race conditions.
     * @param {string} itemUuid - Item UUID
     * @param {number} [amount=1] - Quantity to increment
     * @returns {Promise<boolean>} Whether the increment succeeded
     */
    static async incrementStock(itemUuid, amount = 1) {
        if (!this.isStockEnabled()) return true;
        const actor = this.getStoreActor();
        if (!actor) return true;

        const result = await queryIncrementStock(itemUuid, amount);
        return result.ok;
    }

    /**
     * Bulk sets stock for all catalog entries matching a category and rarity (GM only).
     * Performs a single atomic actor update.
     * @param {string} categoryKey - Standard category key
     * @param {string} rarity - Rarity key from RARITY_KEYS
     * @param {number} quantity - Stock quantity
     * @param {boolean} [unlimited=false] - Whether items are unlimited
     * @param {Array<{uuid: string, categoryKey: string, rarity: string}>} [catalogEntries=[]]
     * @returns {Promise<boolean>} Success
     */
    static async bulkSetCategoryStock(categoryKey, rarity, quantity, unlimited = false, catalogEntries = []) {
        if (!game.user.isGM) return false;

        const actor = this.getStoreActor();
        if (!actor) return false;

        try {
            const stockKey = this.getStockKey();
            const stockItems = foundry.utils.deepClone(actor.getFlag(MODULE_ID, `${stockKey}.items`) || {});
            let hasUpdates = false;

            for (const entry of catalogEntries) {
                if (!entry?.uuid) continue;
                if (entry.categoryKey !== categoryKey) continue;
                if (rarity && entry.rarity !== rarity) continue;

                const key = this.sanitizeKey(entry.uuid);
                const existingRestock = stockItems[key]?.stockpile?.r;

                stockItems[key] = {
                    stockpile: {
                        q: unlimited ? null : Math.max(0, quantity),
                        r: existingRestock ?? (unlimited ? 0 : Math.max(0, quantity)),
                        u: unlimited
                    }
                };
                hasUpdates = true;
            }

            if (hasUpdates) {
                const version = actor.getFlag(MODULE_ID, `${stockKey}.version`) || 1;
                await actor.update({
                    [`flags.${MODULE_ID}.${stockKey}.items`]: stockItems,
                    [`flags.${MODULE_ID}.${stockKey}.version`]: version + 1
                });
            }
            return true;
        } catch (err) {
            console.error(`${MODULE_ID} | Error in bulk set for ${categoryKey} rarity ${rarity}:`, err);
            return false;
        }
    }

    /**
     * Batch applies stock defaults across all catalog entries in a single actor update.
     * @param {Object} categoryDefaults - Default quantities by category and rarity
     * @param {Array<{uuid: string, categoryKey: string, rarity: string}>} [catalogEntries=[]]
     * @param {Function|null} [progressCallback=null] - Optional progress callback (current, total)
     * @returns {Promise<number>} Number of items updated
     */
    static async batchApplyDefaults(categoryDefaults, catalogEntries = [], progressCallback = null) {
        if (!game.user.isGM) return 0;

        const actor = this.getStoreActor();
        if (!actor) return 0;

        const entries = Array.isArray(catalogEntries) ? catalogEntries : [];
        const totalItems = entries.length;
        const stockItems = {};
        let processedCount = 0;
        let updatedCount = 0;

        for (const entry of entries) {
            const defaults = categoryDefaults?.[entry?.categoryKey];
            if (defaults && entry?.uuid) {
                const rarityKey = RARITY_KEYS.includes(entry.rarity) ? entry.rarity : "mundane";
                const qty = Math.max(0, Number(defaults[rarityKey]) || 0);
                const key = this.sanitizeKey(entry.uuid);
                stockItems[key] = {
                    stockpile: { q: qty, r: qty, u: false }
                };
                updatedCount++;
            }

            processedCount++;
            if (progressCallback) {
                progressCallback(processedCount, totalItems);
            }
        }

        // Single atomic actor update with all items
        try {
            const stockKey = this.getStockKey();
            const version = actor.getFlag(MODULE_ID, `${stockKey}.version`) || 1;
            await actor.update({
                [`flags.${MODULE_ID}.${stockKey}.items`]: stockItems,
                [`flags.${MODULE_ID}.${stockKey}.categoryDefaults`]: categoryDefaults,
                [`flags.${MODULE_ID}.${stockKey}.version`]: version + 1
            });

            return updatedCount;
        } catch (err) {
            console.error(`${MODULE_ID} | Error in batch apply defaults:`, err);
            return 0;
        }
    }

    /**
     * Resets all stock quantities back to their restock values (full restock) - GM only.
     */
    static async resetAllStock() {
        if (!game.user.isGM) return;

        const actor = this.getStoreActor();
        if (!actor) return;

        try {
            const stockKey = this.getStockKey();
            const stockData = foundry.utils.deepClone(actor.getFlag(MODULE_ID, `${stockKey}.items`) || {});
            let hasChanges = false;

            for (const [key, itemStock] of Object.entries(stockData)) {
                if (!itemStock.stockpile?.u) {
                    stockData[key].stockpile.q = itemStock.stockpile?.r || 0;
                    hasChanges = true;
                }
            }

            if (hasChanges) {
                const version = actor.getFlag(MODULE_ID, `${stockKey}.version`) || 1;
                await actor.update({
                    [`flags.${MODULE_ID}.${stockKey}.items`]: stockData,
                    [`flags.${MODULE_ID}.${stockKey}.version`]: version + 1
                });
            }
        } catch (err) {
            console.error(`${MODULE_ID} | Error during full restock:`, err);
        }
    }

    /**
     * Clears the orphaned stock flag bucket for a deleted profile on the Party Actor (GM only).
     * @param {string} profileName
     * @returns {Promise<boolean>}
     */
    static async clearProfileStock(profileName) {
        if (!game.user.isGM || !profileName) return false;

        const actor = this.getStoreActor();
        if (!actor) return false;

        try {
            const safeProfile = String(profileName).replace(/[^a-zA-Z0-9_-]/g, "_");
            const stockKey = `stock_${safeProfile}`;
            await actor.unsetFlag(MODULE_ID, stockKey);
            return true;
        } catch (err) {
            console.error(`${MODULE_ID} | Error clearing stock for profile "${profileName}":`, err);
            return false;
        }
    }

    /**
     * Returns the current vendor gold reserve in integer copper pieces.
     * @returns {number}
     */
    static getVendorReserve() {
        return Math.max(0, Number(game.settings.get(MODULE_ID, "vendorGoldReserve")) || 0);
    }

    /**
     * Adjusts the vendor gold reserve by `deltaCp` (clamped >= 0) - GM only.
     * @param {number} deltaCp - Amount in cp to add (positive) or subtract (negative)
     * @returns {Promise<number>} Updated reserve in integer cp
     */
    static async adjustVendorReserve(deltaCp) {
        if (!game.user.isGM) return this.getVendorReserve();
        const current = this.getVendorReserve();
        const delta = Math.round(Number(deltaCp) || 0);
        const next = Math.max(0, current + delta);
        await game.settings.set(MODULE_ID, "vendorGoldReserve", next);
        return next;
    }

    /**
     * Returns default stock quantities per D&D 5e store category and rarity.
     * @private
     */
    static _getDefaultCategorySettings() {
        return {
            "Weapons":         { mundane: 10, common: 8,  uncommon: 4,  rare: 2, veryRare: 1, legendary: 1, artifact: 0 },
            "Armor & Shields": { mundane: 8,  common: 6,  uncommon: 3,  rare: 2, veryRare: 1, legendary: 1, artifact: 0 },
            "Consumables":     { mundane: 20, common: 15, uncommon: 10, rare: 5, veryRare: 2, legendary: 1, artifact: 0 },
            "Gear & Tools":    { mundane: 15, common: 10, uncommon: 5,  rare: 2, veryRare: 1, legendary: 1, artifact: 0 },
            "Magic & Loot":    { mundane: 10, common: 8,  uncommon: 4,  rare: 2, veryRare: 1, legendary: 1, artifact: 0 }
        };
    }
}
