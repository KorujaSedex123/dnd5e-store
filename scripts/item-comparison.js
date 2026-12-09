/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

/**
 * Helpers for comparing a store item against the actor's currently-equipped
 * counterpart. Powers the comparison tooltip in the store UI.
 *
 * These functions are pure (no `this` access) and operate on Foundry document
 * references and the plain-object outputs of `item-stats.js`.
 */

import { isArmorItem } from "./store-utils.js";
import { parseDamageValue } from "./item-display.js";
import { formatItemForComparison } from "./item-stats.js";

/**
 * Checks if a category supports item comparison.
 * @param {string} categoryId - The category ID
 * @returns {boolean}
 */
export function isComparableCategory(categoryId) {
    return ["weapons", "armor"].includes(categoryId);
}

/**
 * Gets the currently equipped item for a given category on an actor.
 * Uses `storeDoc` to match melee vs ranged weapons and shields vs body armor.
 * @param {Actor} actor - The actor to check
 * @param {string} category - The category ID ("weapons" | "armor")
 * @param {Item|null} [storeDoc=null] - Optional store item for finer matching
 * @returns {Item|null}
 */
export function getEquippedItem(actor, category, storeDoc = null) {
    if (!actor) return null;

    switch (category) {
        case "weapons": {
            const equippedWeapons = actor.items.filter(x => x.type === "weapon" && x.system?.equipped);
            if (equippedWeapons.length === 0) return null;

            if (storeDoc) {
                const storeIsRanged = String(storeDoc.system?.type?.value ?? "").endsWith("R");
                const sameKind = equippedWeapons.find(
                    x => String(x.system?.type?.value ?? "").endsWith("R") === storeIsRanged
                );
                if (sameKind) return sameKind;
            }
            return equippedWeapons[0];
        }
        case "armor": {
            const storeIsShield = storeDoc?.system?.type?.value === "shield";
            if (storeIsShield) {
                return actor.items.find(
                    x => isArmorItem(x) && x.system?.equipped && x.system?.type?.value === "shield"
                ) ?? null;
            }
            return actor.items.find(
                x => isArmorItem(x) && x.system?.equipped && x.system?.type?.value !== "shield"
            ) ?? null;
        }
        default:
            return null;
    }
}

/**
 * Compares features/properties between equipped and store item, marking gained/lost
 * features. Mutates `storeItem` in place (adds `lostFeatures` and sets
 * `isGained` on each entry of `storeItem.features`).
 *
 * @param {Object} equipped - Equipped item descriptor from formatItemForComparison
 * @param {Object} storeItem - Store item descriptor from formatItemForComparison
 */
export function compareFeatures(equipped, storeItem) {
    if (equipped.features && equipped.features.length > 0) {
        const storeFeatureNames = (storeItem.features || []).map(f => f.name.toLowerCase());
        storeItem.lostFeatures = equipped.features
            .filter(f => !storeFeatureNames.includes(f.name.toLowerCase()));
    }
    if (storeItem.features && storeItem.features.length > 0) {
        const equippedFeatureNames = (equipped.features || []).map(f => f.name.toLowerCase());
        storeItem.features.forEach(f => {
            f.isGained = !equippedFeatureNames.includes(f.name.toLowerCase());
        });
    }
}

/**
 * Adds comparison indicators (up/down arrows) to the store item. Mutates
 * `storeItem` in place by setting `*Compare` fields ("up" / "down") on the
 * stats that differ from the equipped counterpart.
 *
 * @param {Object} equipped - Equipped item descriptor from formatItemForComparison
 * @param {Object} storeItem - Store item descriptor from formatItemForComparison
 */
export function addComparisonIndicators(equipped, storeItem) {
    if (storeItem.isWeapon && equipped.isWeapon) {
        if (equipped.rangeNumeric > 0 && storeItem.rangeNumeric > 0) {
            if (storeItem.rangeNumeric > equipped.rangeNumeric) storeItem.rangeCompare = "up";
            else if (storeItem.rangeNumeric < equipped.rangeNumeric) storeItem.rangeCompare = "down";
        }

        const equippedDamage = parseDamageValue(equipped.damageDisplay);
        const storeDamage = parseDamageValue(storeItem.damageDisplay);
        if (equippedDamage !== null && storeDamage !== null) {
            if (storeDamage > equippedDamage) storeItem.damageCompare = "up";
            else if (storeDamage < equippedDamage) storeItem.damageCompare = "down";
        }

        compareFeatures(equipped, storeItem);
    } else if (!storeItem.isWeapon && !equipped.isWeapon) {
        const equippedAc = equipped.effectiveAc ?? equipped.acValue;
        const storeAc = storeItem.effectiveAc ?? storeItem.acValue;
        if (storeAc > equippedAc) storeItem.acCompare = "up";
        else if (storeAc < equippedAc) storeItem.acCompare = "down";

        if (equipped.stealthDisadvantage !== storeItem.stealthDisadvantage) {
            storeItem.stealthCompare = storeItem.stealthDisadvantage ? "down" : "up";
        }

        compareFeatures(equipped, storeItem);
    }
}

/**
 * Builds comparison data for the tooltip.
 * @param {string} storeItemUuid - UUID of the store item
 * @param {string} category - The category ID
 * @param {Actor} actor - The player's actor
 * @returns {Promise<Object|null>}
 */
export async function buildComparisonData(storeItemUuid, category, actor) {
    const storeDoc = await fromUuid(storeItemUuid);
    if (!storeDoc) return null;

    const equippedItem = getEquippedItem(actor, category, storeDoc);
    const equipped = formatItemForComparison(equippedItem, actor);
    const storeItem = formatItemForComparison(storeDoc, actor);

    if (equipped && storeItem) addComparisonIndicators(equipped, storeItem);

    return { equipped, storeItem, hasEquipped: !!equippedItem };
}
