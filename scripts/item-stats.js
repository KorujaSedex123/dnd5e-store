/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

/**
 * Pure helpers for extracting D&D 5e (6.1.2) weapon and armor stats from item
 * documents and formatting them for inventory summaries, tooltips, and comparison.
 *
 * These functions read `doc.system`, `CONFIG.DND5E`, and `game.i18n` but never
 * `this` — they are safe to import and call from anywhere once Foundry's
 * `init` hook has fired.
 */

import { MODULE_ID, RARITY_CONFIG } from "./store-constants.js";
import { getItemRarity, isArmorItem } from "./store-utils.js";
import { cleanDescription, cleanDescriptionString, parseDamageTypes, configLabel } from "./item-display.js";

/**
 * Normalizes a Foundry Set, Array, or iterable into an Array.
 * @param {Set|Array|null|undefined} collection
 * @returns {Array}
 */
function _toArray(collection) {
    if (!collection) return [];
    if (Array.isArray(collection)) return collection;
    if (collection instanceof Set) return [...collection];
    return Array.from(collection);
}

/**
 * Checks whether a Set/Array of property keys contains `key`.
 * @param {Set|Array|null|undefined} properties
 * @param {string} key
 * @returns {boolean}
 */
function _hasProp(properties, key) {
    if (!properties) return false;
    if (typeof properties.has === "function") return properties.has(key);
    if (Array.isArray(properties)) return properties.includes(key);
    return false;
}

/**
 * Formats a D&D 5e damage part (`system.damage.base` or `system.damage.versatile`)
 * into a clean dice formula string (e.g. "1d8+1").
 * @param {Object|null|undefined} part - Damage part data
 * @param {Object} [opts]
 * @param {number|null} [opts.fallbackNumber] - Fallback dice count (for versatile)
 * @param {number} [opts.magicalBonus=0] - Weapon magical bonus
 * @returns {string}
 */
function _formatDamageFormula(part, { fallbackNumber = null, magicalBonus = 0 } = {}) {
    if (!part) return "";
    if (part.custom?.enabled) {
        return String(part.custom.formula || "Custom").trim();
    }

    const num = part.number ?? fallbackNumber;
    const denom = part.denomination;
    if (num && denom) {
        let formula = `${num}d${denom}`;
        const rawBonus = part.bonus !== null && part.bonus !== undefined ? String(part.bonus).trim() : "";
        let bonusNum = 0;
        let bonusExpr = "";

        if (rawBonus && !/^@\w+$/.test(rawBonus)) {
            if (/^[+-]?\d+$/.test(rawBonus)) {
                bonusNum = parseInt(rawBonus, 10);
            } else {
                bonusExpr = rawBonus.startsWith("+") || rawBonus.startsWith("-") ? rawBonus : `+${rawBonus}`;
            }
        }

        if (magicalBonus && !bonusExpr) {
            bonusNum += magicalBonus;
        }

        if (bonusExpr) {
            formula += bonusExpr;
        } else if (bonusNum > 0) {
            formula += `+${bonusNum}`;
        } else if (bonusNum < 0) {
            formula += `${bonusNum}`;
        }
        return formula;
    }

    if (part.formula) {
        const cleaned = String(part.formula).replace(/\s*[+-]\s*@mod\b/gi, "").trim();
        return cleaned;
    }

    return "";
}

/**
 * Resolves weapon range display text and comparable numeric range value.
 * @param {Object} system - `doc.system`
 * @returns {{ range: string, rangeNumeric: number }}
 */
function _resolveWeaponRange(system) {
    const rangeObj = system.range || {};
    const props = system.properties;
    const isRangedType = String(system.type?.value ?? "").endsWith("R");
    const unitsCfg = (typeof CONFIG !== "undefined" ? CONFIG?.DND5E?.movementUnits : null) || {};
    const unitRaw = rangeObj.units || "ft";
    const unitLabel = configLabel(unitsCfg, unitRaw, "abbreviation") || unitRaw;

    const normal = Number(rangeObj.value) || 0;
    const long = Number(rangeObj.long) || 0;

    if (isRangedType || (normal > 0 && !_hasProp(props, "thr") && !String(system.type?.value ?? "").endsWith("M"))) {
        if (normal > 0) {
            const range = long > 0 ? `${normal}/${long} ${unitLabel}` : `${normal} ${unitLabel}`;
            return { range, rangeNumeric: normal };
        }
        return { range: "", rangeNumeric: 0 };
    }

    const reach = Number(rangeObj.reach) || (_hasProp(props, "rch") ? 10 : 5);
    const reachText = `Reach ${reach} ${unitLabel}`;
    if (normal > 0) {
        const thrownText = long > 0 ? `${normal}/${long} ${unitLabel}` : `${normal} ${unitLabel}`;
        return { range: `${reachText} (${thrownText})`, rangeNumeric: Math.max(reach, normal) };
    }
    return { range: reachText, rangeNumeric: reach };
}

/**
 * Resolves the weapon's attack ability keys (e.g. `["str"]`, `["str", "dex"]`, `["dex"]`).
 * Exported for reuse in recommendation matching (`store-app.js`).
 * @param {Item} doc - Weapon item document
 * @returns {string[]} Lowercase ability keys
 */
export function getWeaponAbilityKeys(doc) {
    const system = doc?.system;
    if (!system) return [];

    const avail = _toArray(system.availableAbilities).map(a => String(a).toLowerCase()).filter(Boolean);
    if (avail.length > 0) return avail;

    if (system.ability && typeof system.ability === "string") {
        return [system.ability.toLowerCase()];
    }

    if (_hasProp(system.properties, "fin")) return ["str", "dex"];
    if (String(system.type?.value ?? "").endsWith("R")) return ["dex"];
    return ["str"];
}

/**
 * Extracts localized property descriptors from `doc.system.properties`.
 * @param {Set|Array|null|undefined} properties
 * @returns {Array<{ name: string, description: string }>}
 */
function _extractItemFeatures(properties) {
    const propCfg = (typeof CONFIG !== "undefined" ? CONFIG?.DND5E?.itemProperties : null) || {};
    const features = [];
    for (const propKey of _toArray(properties)) {
        const entry = propCfg[propKey];
        if (!entry) continue;
        const name = configLabel(propCfg, propKey, "label");
        const rawDesc = typeof entry === "object" && entry.description
            ? ((typeof game !== "undefined" && game?.i18n?.localize) ? game.i18n.localize(entry.description) : entry.description)
            : "";
        const description = cleanDescriptionString(rawDesc);
        if (name) features.push({ name, description });
    }
    return features;
}

/**
 * Generates the weapon summary string used in the store inventory row.
 * @param {Item} doc - The weapon item document
 * @returns {string}
 */
export function getWeaponSummary(doc) {
    try {
        if (doc?.type !== "weapon") return "";
        const system = doc.system || {};

        const weaponTypesCfg = (typeof CONFIG !== "undefined" ? CONFIG?.DND5E?.weaponTypes : null) || {};
        const masteriesCfg = (typeof CONFIG !== "undefined" ? CONFIG?.DND5E?.weaponMasteries : null) || {};

        const weaponType = configLabel(weaponTypesCfg, system.type?.value);
        const { range } = _resolveWeaponRange(system);

        const base = system.damage?.base;
        const magicalBonus = Number(system.magicalBonus) || 0;
        const formula = _formatDamageFormula(base, { magicalBonus });
        const damageTypeAbbr = parseDamageTypes(base?.types, true);
        let damageSection = formula;
        if (formula && damageTypeAbbr) damageSection = `${formula} (${damageTypeAbbr})`;

        const mastery = system.mastery ? configLabel(masteriesCfg, system.mastery) : "";

        const parts = [weaponType, range, damageSection, mastery];
        return parts.filter(p => p && String(p).trim() !== "").join(" - ");
    } catch (err) {
        console.error(`${MODULE_ID} | Error generating weapon summary for ${doc?.name}:`, err);
        return "";
    }
}

/**
 * Generates the armor/shield summary string used in the store inventory row.
 * @param {Item} doc - The armor/shield item document
 * @returns {string}
 */
export function getArmorSummary(doc) {
    try {
        if (!isArmorItem(doc)) return "";
        const system = doc.system || {};

        const armorTypesCfg = (typeof CONFIG !== "undefined" ? CONFIG?.DND5E?.armorTypes : null) || {};
        const equipTypesCfg = (typeof CONFIG !== "undefined" ? CONFIG?.DND5E?.equipmentTypes : null) || {};
        const typeVal = system.type?.value;
        const armorType = armorTypesCfg[typeVal]
            ? configLabel(armorTypesCfg, typeVal)
            : configLabel(equipTypesCfg, typeVal);

        const baseAc = Number(system.armor?.value) || 0;
        const magicalBonus = Number(system.armor?.magicalBonus) || Number(system.magicalBonus) || 0;
        const isShield = typeVal === "shield";
        let acPart = isShield ? `AC +${baseAc}` : `AC ${baseAc}`;
        if (magicalBonus > 0) acPart += ` (+${magicalBonus})`;

        const stealthPart = _hasProp(system.properties, "stealthDisadvantage") ? "Stealth Disadv." : "";

        const parts = [armorType, acPart, stealthPart];
        return parts.filter(p => p && String(p).trim() !== "").join(" - ");
    } catch (err) {
        console.error(`${MODULE_ID} | Error generating armor summary for ${doc?.name}:`, err);
        return "";
    }
}

/**
 * Extracts structured weapon stats from a D&D 5e weapon document.
 * @param {Item} doc - The weapon item document
 * @returns {Object}
 */
export function extractWeaponStats(doc) {
    try {
        const system = doc?.system || {};
        const weaponTypesCfg = (typeof CONFIG !== "undefined" ? CONFIG?.DND5E?.weaponTypes : null) || {};
        const masteriesCfg = (typeof CONFIG !== "undefined" ? CONFIG?.DND5E?.weaponMasteries : null) || {};
        const abilitiesCfg = (typeof CONFIG !== "undefined" ? CONFIG?.DND5E?.abilities : null) || {};

        const weaponType = configLabel(weaponTypesCfg, system.type?.value);
        const abilityKeys = getWeaponAbilityKeys(doc);
        const ability = abilityKeys
            .map(ab => (configLabel(abilitiesCfg, ab, "abbreviation") || ab).toUpperCase())
            .join(" / ");

        const { range, rangeNumeric } = _resolveWeaponRange(system);

        const base = system.damage?.base;
        const magicalBonus = Number(system.magicalBonus) || 0;
        const formula = _formatDamageFormula(base, { magicalBonus });
        const damageType = parseDamageTypes(base?.types, false);
        const damageDisplay = formula
            ? (damageType ? `${formula} (${damageType})` : formula)
            : "";

        let versatileDisplay = "";
        if (_hasProp(system.properties, "ver") && system.damage?.versatile) {
            const vFormula = _formatDamageFormula(system.damage.versatile, {
                fallbackNumber: base?.number ?? 1,
                magicalBonus
            });
            if (vFormula) versatileDisplay = vFormula;
        }

        const mastery = system.mastery ? configLabel(masteriesCfg, system.mastery) : "";
        const features = _extractItemFeatures(system.properties);

        return {
            weaponType,
            ability,
            range,
            rangeNumeric,
            damageDisplay,
            damageType,
            versatileDisplay,
            mastery,
            features
        };
    } catch (err) {
        console.error(`${MODULE_ID} | Error extracting weapon stats:`, err);
        return {};
    }
}

/**
 * Extracts structured armor/shield stats from a D&D 5e equipment document.
 * @param {Item} doc - The armor/shield item document
 * @returns {Object}
 */
export function extractArmorStats(doc) {
    try {
        const system = doc?.system || {};
        const armorTypesCfg = (typeof CONFIG !== "undefined" ? CONFIG?.DND5E?.armorTypes : null) || {};
        const equipTypesCfg = (typeof CONFIG !== "undefined" ? CONFIG?.DND5E?.equipmentTypes : null) || {};
        const typeVal = system.type?.value;
        const armorType = armorTypesCfg[typeVal]
            ? configLabel(armorTypesCfg, typeVal)
            : configLabel(equipTypesCfg, typeVal);

        const baseAc = Number(system.armor?.value) || 0;
        const magicalBonus = Number(system.armor?.magicalBonus) || Number(system.magicalBonus) || 0;
        const acValue = baseAc + magicalBonus;
        const isShield = typeVal === "shield";
        const acDisplay = isShield ? `+${acValue}` : `${acValue}`;

        const rawDex = system.armor?.dex;
        let maxDex = null;
        if (rawDex !== null && rawDex !== undefined && rawDex !== "") {
            const dexNum = Number(rawDex);
            if (Number.isFinite(dexNum)) {
                maxDex = dexNum > 0 ? `+${dexNum}` : String(dexNum);
            }
        }

        const minStrength = Number(system.strength) > 0 ? Number(system.strength) : null;
        const stealthDisadvantage = _hasProp(system.properties, "stealthDisadvantage");
        const features = _extractItemFeatures(system.properties);

        return {
            armorType,
            acValue,
            acDisplay,
            maxDex,
            minStrength,
            stealthDisadvantage,
            features
        };
    } catch (err) {
        console.error(`${MODULE_ID} | Error extracting armor stats:`, err);
        return {
            armorType: "",
            acValue: 0,
            acDisplay: "0",
            maxDex: null,
            minStrength: null,
            stealthDisadvantage: false,
            features: []
        };
    }
}

/**
 * Formats an item for comparison display (used by the comparison tooltip).
 * @param {Item} item - The item to format
 * @returns {Object|null}
 */
export function formatItemForComparison(item) {
    if (!item) return null;
    const isWeapon = item.type === "weapon";
    const rarity = getItemRarity(item);
    const rarityLabel = RARITY_CONFIG[rarity]?.label ?? rarity;
    const rawDesc = item.system?.description?.value ?? item.system?.description ?? "";

    const base = {
        name: item.name,
        img: item.img,
        rarity,
        rarityLabel,
        description: cleanDescription(rawDesc),
        isWeapon
    };
    if (isWeapon) return { ...base, ...extractWeaponStats(item) };
    return { ...base, ...extractArmorStats(item) };
}

/**
 * Builds the full tooltip HTML for an item, merging the text description and
 * any weapon/armor properties into a single string safe for `data-item-desc`.
 * Uses only tags permitted by the tooltip sanitizer: <p>, <br>, <hr>, <strong>.
 *
 * @param {Item} doc - The item document
 * @param {string} cleanDesc - Pre-cleaned description HTML
 * @returns {string} Combined tooltip HTML, or empty string if nothing to show
 */
export function buildTooltipContent(doc, cleanDesc) {
    let features = [];
    if (doc?.type === "weapon") {
        features = extractWeaponStats(doc).features || [];
    } else if (isArmorItem(doc)) {
        features = extractArmorStats(doc).features || [];
    }

    if (features.length === 0) return cleanDesc;

    const withDesc = features.filter(f => f.description);
    const withoutDesc = features.filter(f => !f.description);

    const blocks = [];
    if (withoutDesc.length > 0) {
        blocks.push(`<p><strong>Properties:</strong> ${withoutDesc.map(f => f.name).join(", ")}</p>`);
    }
    for (const f of withDesc) {
        blocks.push(`<p><strong>${f.name}:</strong> ${f.description}</p>`);
    }

    const featuresHtml = blocks.join("");
    if (cleanDesc) return `${cleanDesc}<hr>${featuresHtml}`;
    return featuresHtml;
}
