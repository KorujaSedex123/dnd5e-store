/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

/**
 * Pure helpers for vendor relationship and Charisma/Persuasion pricing math.
 *
 * Sign conventions:
 *  - Positive relation level → buyer gets a discount → multiplier < 1.
 *  - Negative relation level → buyer pays more → multiplier > 1.
 *  - Positive Charisma/Persuasion score → discount → charismaMultiplier < 1.
 *  - Negative Charisma/Persuasion score → markup → charismaMultiplier > 1.
 *
 * These helpers only return numbers and `{text, className}` badge descriptors.
 * They never touch the DOM.
 */

const NEUTRAL_BADGE = { text: "—", className: "effect-neutral" };

/**
 * Reads an actor's negotiation score for vendor pricing.
 * Uses Persuasion total when `source === "per"`, otherwise Charisma modifier.
 * @param {Actor} actor - D&D 5e character actor
 * @param {"cha"|"per"} [source="cha"] - Ability/skill source
 * @returns {number}
 */
export function getActorNegotiationScore(actor, source = "cha") {
    if (source === "per") {
        return actor?.system?.skills?.per?.total ?? 0;
    }
    return actor?.system?.abilities?.cha?.mod ?? 0;
}

/**
 * Multiplier applied to a base price by the relation level.
 * @param {number} level - Relation level (negative, zero, or positive)
 * @param {number} pct - Configured percentage for that level (e.g. 25 for 25%)
 * @returns {number}
 */
export function getRelationMultiplier(level, pct) {
    if (level < 0) return 1 + pct / 100;
    if (level > 0) return 1 - pct / 100;
    return 1;
}

/**
 * Multiplier applied to a base price by an actor's Charisma modifier or Persuasion total.
 * Clamped to `[minMultiplier, maxMultiplier]` so extreme scores cannot produce free or negative prices.
 * @param {number} charismaValue - The actor's negotiation score
 * @param {number} modifierPct - The configured "% per point" modifier
 * @param {object} [options]
 * @param {number} [options.minMultiplier=0.1] - Minimum multiplier floor
 * @param {number} [options.maxMultiplier=3.0] - Maximum multiplier ceiling
 * @returns {number}
 */
export function getCharismaMultiplier(charismaValue, modifierPct, { minMultiplier = 0.1, maxMultiplier = 3.0 } = {}) {
    const charismaPctRaw = charismaValue * modifierPct;
    const raw = 1 - charismaPctRaw / 100;
    return Math.min(maxMultiplier, Math.max(minMultiplier, raw));
}

/**
 * Renders the relation-effect badge for the vendor relationships table.
 * @param {number} level - Relation level
 * @param {number} pct - Configured percentage for that level
 * @returns {{text: string, className: string}}
 */
export function formatRelationBadge(level, pct) {
    if (level < 0) return { text: `+${pct}%`, className: "effect-up" };
    if (level > 0) return { text: `-${pct}%`, className: "effect-down" };
    return { ...NEUTRAL_BADGE };
}

/**
 * Renders the Charisma/Persuasion-effect badge. The raw percentage (used both
 * for display and for the total calculation) is passed in by the caller so
 * it stays the single source of truth at the call site.
 *
 * @param {number} charismaValue - The actor's negotiation score
 * @param {number} charismaPctRaw - charismaValue * modifierPct
 * @returns {{text: string, className: string}}
 */
export function formatCharismaBadge(charismaValue, charismaPctRaw) {
    if (charismaValue > 0) {
        return { text: `-${Math.abs(charismaPctRaw).toFixed(1)}%`, className: "effect-down" };
    }
    if (charismaValue < 0) {
        return { text: `+${Math.abs(charismaPctRaw).toFixed(1)}%`, className: "effect-up" };
    }
    return { ...NEUTRAL_BADGE };
}

/**
 * Renders the combined "total" badge (relation × charisma) shown when the
 * Charisma modifier is enabled. Returns the neutral badge when the combined
 * effect is below the 0.05% display threshold.
 *
 * @param {number} totalPct - (combinedMultiplier - 1) * 100
 * @returns {{text: string, className: string}}
 */
export function formatTotalBadge(totalPct) {
    if (Math.abs(totalPct) < 0.05) return { ...NEUTRAL_BADGE };
    if (totalPct < 0) {
        return { text: `${totalPct.toFixed(1)}%`, className: "effect-down" };
    }
    return { text: `+${totalPct.toFixed(1)}%`, className: "effect-up" };
}
