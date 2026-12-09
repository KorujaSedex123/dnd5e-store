/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

/**
 * Pure helpers for sanitizing item descriptions, localizing D&D 5e config entries,
 * and parsing damage strings. Extracted from `store-app.js` to keep the main class
 * focused on rendering and event handling.
 *
 * Foundry globals (`game`, `CONFIG`) are guarded so these helpers are safe to call
 * in any context once Foundry's `init` hook has fired (and in Node tests).
 */

/**
 * Cleans unsafe HTML from a description for tooltip display and truncates
 * the result to 300 characters.
 *
 * Note: intentionally distinct from {@link cleanDescriptionString}, which
 * does not truncate.
 *
 * @param {string} html - The raw HTML description
 * @returns {string}
 */
export function cleanDescription(html) {
    if (!html) return "";
    return String(html)
        .replace(/<(?!\/?(?:p|br)\b)[^>]*>/gi, "")
        .trim()
        .substring(0, 300);
}

/**
 * Cleans a description string by removing unsafe HTML, preserving the full
 * length. Used for catalog/tooltip data where truncation is unwanted.
 *
 * Note: intentionally distinct from {@link cleanDescription}, which truncates.
 *
 * @param {string} descString - The raw description string
 * @returns {string}
 */
export function cleanDescriptionString(descString) {
    if (!descString) return "";
    return String(descString)
        .replace(/<(?!\/?(?:p|br)\b)[^>]*>/gi, "")
        .trim();
}

/**
 * Localized text of a D&D 5e config entry (`CONFIG.DND5E.*`), handling both
 * plain string entries (e.g. `weaponTypes`, `armorTypes`) and object entries
 * (e.g. `damageTypes`, `itemProperties`, `abilities`).
 *
 * @param {Object|null|undefined} config - The config table, keyed by id
 * @param {string|null|undefined} id - The stored id
 * @param {string} [key="label"] - Property to read when the entry is an object
 * @returns {string} Localized text, or "" when id is empty
 */
export function configLabel(config, id, key = "label") {
    if (!id) return "";
    const entry = config?.[id];
    const localize = (text) => (typeof game !== "undefined" && game?.i18n?.localize)
        ? game.i18n.localize(text)
        : String(text);

    if (typeof entry === "string") {
        return localize(entry);
    }
    if (entry && typeof entry === "object") {
        const text = entry[key] ?? entry.label;
        if (text) return localize(text);
    }
    return String(id);
}

/**
 * Formats the damage types of a D&D 5e weapon damage part (a Set or Array of
 * damage type ids such as `slashing`, `fire`) using `CONFIG.DND5E.damageTypes`.
 *
 * @param {Set<string>|Array<string>|null|undefined} typeSet - Damage type ids
 * @param {boolean} [abbreviated=false] - If true, returns short uppercase abbreviations
 * @returns {string} Slash-separated damage type string
 */
export function parseDamageTypes(typeSet, abbreviated = false) {
    const types = (typeof CONFIG !== "undefined" ? CONFIG?.DND5E?.damageTypes : null) || {};
    return Array.from(typeSet ?? [])
        .map(id => {
            const label = configLabel(types, id, "label");
            if (!label) return "";
            if (!abbreviated) return label;
            const trimmed = label.trim();
            return (trimmed.length <= 4 ? trimmed : trimmed.slice(0, 3)).toUpperCase();
        })
        .filter(Boolean)
        .join("/");
}

/**
 * Parses a damage display string (e.g. "1d8+2 (Slashing)", "2d6 - 1", "1d10")
 * and returns the average expected damage as a comparable numeric value.
 *
 * @param {string} damageStr - The damage string
 * @returns {number|null} Average damage, or null when not parseable
 */
export function parseDamageValue(damageStr) {
    if (!damageStr || damageStr === "Custom") return null;
    const cleanStr = String(damageStr).replace(/\s*\([^)]*\)\s*$/, "").trim();
    const match = cleanStr.match(/^(\d*)d(\d+)(?:\s*([+-])\s*(\d+))?$/i);
    if (!match) return null;
    const numDice = parseInt(match[1]) || 1;
    const dieSize = parseInt(match[2]);
    const sign = match[3] === "-" ? -1 : 1;
    const bonus = match[4] ? sign * parseInt(match[4]) : 0;
    return numDice * ((dieSize + 1) / 2) + bonus;
}
