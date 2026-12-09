/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

/**
 * D&D 5e currency engine for the store module.
 * All internal prices and wealth calculations use integer copper pieces (cp).
 *
 * Foundry globals (`game`, `CONFIG`, `foundry`) are guarded so pure helpers
 * can be imported and unit-tested directly in Node.js.
 */

import { MODULE_ID, STORE_FLAGS, RARITY_KEYS } from "./store-constants.js";
import { getRarityFallbackPriceCp } from "./price-data.js";

/** Ordered D&D 5e currency denomination keys (highest to lowest) */
export const CURRENCY_KEYS = ["pp", "gp", "ep", "sp", "cp"];

/** Default conversion rates from each denomination to integer copper pieces (cp) */
export const CURRENCY_TO_CP = {
    pp: 1000,
    gp: 100,
    ep: 50,
    sp: 10,
    cp: 1
};

/** Human-readable labels for configuration UI selectors */
export const CURRENCY_LABELS = {
    pp: "Platinum (pp)",
    gp: "Gold (gp)",
    ep: "Electrum (ep)",
    sp: "Silver (sp)",
    cp: "Copper (cp)"
};

// ---------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------

function _getSetting(key, fallback) {
    if (typeof game === "undefined" || !game?.settings) return fallback;
    try {
        const val = game.settings.get(MODULE_ID, key);
        return val !== undefined ? val : fallback;
    } catch {
        return fallback;
    }
}

function _sanitizeCurrency(currencyObj) {
    return {
        pp: Math.max(0, Math.floor(Number(currencyObj?.pp) || 0)),
        gp: Math.max(0, Math.floor(Number(currencyObj?.gp) || 0)),
        ep: Math.max(0, Math.floor(Number(currencyObj?.ep) || 0)),
        sp: Math.max(0, Math.floor(Number(currencyObj?.sp) || 0)),
        cp: Math.max(0, Math.floor(Number(currencyObj?.cp) || 0))
    };
}

function _decomposeChange(remCp, includeElectrum = false, rates = getCurrencyRatesCp()) {
    let rem = Math.max(0, Math.round(remCp));
    const gp = Math.floor(rem / rates.gp);
    rem %= rates.gp;
    let ep = 0;
    if (includeElectrum && rates.ep > 0) {
        ep = Math.floor(rem / rates.ep);
        rem %= rates.ep;
    }
    const sp = Math.floor(rem / rates.sp);
    rem %= rates.sp;
    const cp = Math.floor(rem / rates.cp);
    return { gp, ep, sp, cp };
}

function _formatDecimal(value) {
    if (Number.isInteger(value)) return String(value);
    return String(Number(value.toFixed(2)));
}

function _escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function _getDenomAliasMap() {
    const map = {};
    for (const key of CURRENCY_KEYS) {
        map[key] = key;
    }
    if (typeof CONFIG !== "undefined" && CONFIG?.DND5E?.currencies) {
        for (const key of CURRENCY_KEYS) {
            const abbr = CONFIG.DND5E.currencies[key]?.abbreviation;
            if (typeof abbr === "string" && abbr.trim()) {
                map[abbr.trim().toLowerCase()] = key;
            }
        }
    }
    return map;
}

function _resolveDocRarity(doc) {
    const flagRarity = doc?.getFlag?.(MODULE_ID, STORE_FLAGS.rarity)
        ?? doc?.flags?.[MODULE_ID]?.[STORE_FLAGS.rarity];
    if (typeof flagRarity === "string" && RARITY_KEYS.includes(flagRarity)) {
        return flagRarity;
    }

    let raw = doc?.system?.rarity;
    if (!raw && doc?.system?.rarities) {
        const rarities = doc.system.rarities;
        raw = Array.isArray(rarities)
            ? rarities[0]
            : (rarities instanceof Set ? [...rarities][0] : undefined);
    }
    if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (RARITY_KEYS.includes(trimmed)) return trimmed;
        const lower = trimmed.toLowerCase();
        if (lower === "very rare" || lower === "veryrare") return "veryRare";
        if (RARITY_KEYS.includes(lower)) return lower;
    }
    return "mundane";
}

// ---------------------------------------------------------------
// Conversion & Settings Helpers
// ---------------------------------------------------------------

/**
 * Returns live currency conversion rates to integer copper pieces (cp).
 * Reads `CONFIG.DND5E.currencies[k].conversion` when available (`Math.round(100 / conversion)`),
 * falling back to `CURRENCY_TO_CP`.
 * @returns {{ pp: number, gp: number, ep: number, sp: number, cp: number }}
 */
export function getCurrencyRatesCp() {
    const rates = { ...CURRENCY_TO_CP };
    if (typeof CONFIG !== "undefined" && CONFIG?.DND5E?.currencies) {
        for (const key of CURRENCY_KEYS) {
            const conv = Number(CONFIG.DND5E.currencies[key]?.conversion);
            if (Number.isFinite(conv) && conv > 0) {
                const cpRate = Math.round(100 / conv);
                if (cpRate >= 1) rates[key] = cpRate;
            }
        }
    }
    return rates;
}

/**
 * Returns the configured currency mode ("all" | "single" | "disabled").
 * @returns {"all"|"single"|"disabled"}
 */
export function getCurrencyMode() {
    const mode = _getSetting("currencyMode", "all");
    return (mode === "all" || mode === "single" || mode === "disabled") ? mode : "all";
}

/**
 * Returns the configured single-currency denomination key (default "gp").
 * @returns {string}
 */
export function getSingleCurrency() {
    const denom = _getSetting("singleCurrency", "gp");
    return CURRENCY_TO_CP[denom] ? denom : "gp";
}

/**
 * Returns whether electrum (ep) should be used when breaking change or adding currency.
 * @returns {boolean}
 */
export function getIncludeElectrum() {
    return Boolean(_getSetting("includeElectrum", false));
}

/**
 * Returns the active denomination unit ("gp" in "all"/"disabled" modes, or the configured singleCurrency).
 * @returns {string}
 */
export function getActiveCurrencyUnit() {
    return getCurrencyMode() === "single" ? getSingleCurrency() : "gp";
}

/**
 * Returns the short display label/abbreviation for a denomination (e.g. "gp", "sp").
 * Uses dnd5e localized abbreviations when available.
 * @param {string} denom
 * @returns {string}
 */
export function getCurrencyLabel(denom) {
    const key = CURRENCY_TO_CP[denom] ? denom : "gp";
    if (typeof CONFIG !== "undefined" && CONFIG?.DND5E?.currencies?.[key]?.abbreviation) {
        return CONFIG.DND5E.currencies[key].abbreviation;
    }
    return key;
}

/**
 * Returns the short currency label for the currently active currency unit.
 * @returns {string}
 */
export function getSystemCurrency() {
    return getCurrencyLabel(getActiveCurrencyUnit());
}

// ---------------------------------------------------------------
// Pricing & Formatting Helpers
// ---------------------------------------------------------------

/**
 * Returns the bundle quantity of a compendium/item document (minimum 1).
 * @param {Object} doc
 * @returns {number}
 */
export function getBundleQuantity(doc) {
    return Math.max(1, parseInt(doc?.system?.quantity, 10) || 1);
}

/**
 * Normalizes a raw copper-piece amount according to currency mode and rounding strategy.
 * In "single" mode, snaps to whole units of `singleCurrency`.
 * In "all" and "disabled" modes, snaps to integer copper pieces.
 * @param {number} rawCp
 * @param {object} [options]
 * @param {"all"|"single"|"disabled"} [options.mode]
 * @param {string} [options.singleCurrency]
 * @param {"ceil"|"floor"|"round"} [options.rounding="ceil"]
 * @returns {number} Normalized integer cp
 */
export function normalizePriceCp(rawCp, { mode, singleCurrency, rounding = "ceil" } = {}) {
    const n = Number(rawCp);
    if (!Number.isFinite(n) || n <= 0) return 0;

    const effectiveMode = mode ?? getCurrencyMode();
    const roundFn = rounding === "floor"
        ? Math.floor
        : (rounding === "round" ? Math.round : Math.ceil);

    // Strip IEEE-754 representation dust (e.g. 300 * 1.1 = 330.00000000000006)
    const clean = Math.round(n * 1e6) / 1e6;

    if (effectiveMode === "single") {
        const rates = getCurrencyRatesCp();
        const denom = singleCurrency ?? getSingleCurrency();
        const unit = rates[denom] ?? rates.gp;
        const units = Math.round((clean / unit) * 1e6) / 1e6;
        return Math.max(0, roundFn(units) * unit);
    }

    return Math.max(0, roundFn(clean));
}

/**
 * Resolves an item's base price in integer copper pieces.
 * Priority:
 *  1. Store flag (`flags.dnd5e-store.price`, already stored in integer cp)
 *  2. Native D&D 5e price (`system.price.value` * denomination rate)
 *  3. Rarity fallback table (if `useRarityFallbackPrices` setting is enabled)
 * @param {Object} doc - Foundry Item document or plain data object
 * @param {object} [options]
 * @param {boolean} [options.useRarityFallback] - Optional override for tests
 * @returns {number} Integer price in cp
 */
export function itemPriceToCp(doc, { useRarityFallback } = {}) {
    if (!doc) return 0;

    const flagPrice = doc.getFlag?.(MODULE_ID, STORE_FLAGS.price)
        ?? doc.flags?.[MODULE_ID]?.[STORE_FLAGS.price];
    if (flagPrice !== undefined && flagPrice !== null && flagPrice !== "") {
        const parsed = Number(flagPrice);
        if (Number.isFinite(parsed) && parsed >= 0) return Math.round(parsed);
    }

    const sysPrice = doc.system?.price;
    if (sysPrice !== undefined && sysPrice !== null) {
        const val = Number(sysPrice.value);
        if (Number.isFinite(val) && val > 0) {
            const rates = getCurrencyRatesCp();
            const denom = String(sysPrice.denomination || "gp").toLowerCase();
            const rate = rates[denom] ?? rates.gp;
            return Math.round(val * rate);
        }
    }

    const fallbackEnabled = useRarityFallback ?? Boolean(_getSetting("useRarityFallbackPrices", true));
    if (fallbackEnabled) {
        const rarity = _resolveDocRarity(doc);
        return getRarityFallbackPriceCp(rarity, doc.type);
    }

    return 0;
}

/**
 * Returns the per-unit price in integer copper pieces for an item, dividing by
 * its bundle quantity when `system.quantity > 1`.
 * @param {Object} doc
 * @param {object} [opts]
 * @returns {number}
 */
export function getUnitPriceCp(doc, opts = {}) {
    const totalCp = itemPriceToCp(doc, opts);
    const bundleQty = getBundleQuantity(doc);
    return bundleQty > 1 ? Math.floor(totalCp / bundleQty) : totalCp;
}

/**
 * Formats an integer cp amount for UI/chat display and fires the `dnd5e-store.formatPrice` hook.
 * @param {number} amountCp - Amount in integer cp
 * @param {object} [options]
 * @param {boolean} [options.label=true] - Append currency label in "single" mode
 * @param {"all"|"single"|"disabled"} [options.mode]
 * @param {string} [options.singleCurrency]
 * @returns {string} Formatted plain text
 */
export function formatPrice(amountCp, { label = true, mode, singleCurrency } = {}) {
    const effectiveMode = mode ?? getCurrencyMode();
    const denom = CURRENCY_TO_CP[singleCurrency] ? singleCurrency : getSingleCurrency();
    const totalCp = Number.isFinite(Number(amountCp)) ? Math.round(Number(amountCp)) : 0;
    const rates = getCurrencyRatesCp();

    let text;
    if (effectiveMode === "single") {
        const unit = rates[denom] ?? rates.gp;
        const numStr = _formatDecimal(totalCp / unit);
        text = label ? `${numStr} ${getCurrencyLabel(denom)}` : numStr;
    } else {
        const sign = totalCp < 0 ? "-" : "";
        const abs = Math.abs(totalCp);
        if (abs === 0) {
            text = `0 ${getCurrencyLabel("gp")}`;
        } else {
            const gp = Math.floor(abs / rates.gp);
            const remAfterGp = abs % rates.gp;
            const sp = Math.floor(remAfterGp / rates.sp);
            const cp = Math.floor((remAfterGp % rates.sp) / rates.cp);
            const parts = [];
            if (gp > 0) parts.push(`${gp} ${getCurrencyLabel("gp")}`);
            if (sp > 0) parts.push(`${sp} ${getCurrencyLabel("sp")}`);
            if (cp > 0) parts.push(`${cp} ${getCurrencyLabel("cp")}`);
            text = `${sign}${parts.join(" ")}`;
        }
    }

    const data = { amount: totalCp, label, mode: effectiveMode, singleCurrency: denom, text };
    if (typeof foundry !== "undefined") {
        foundry?.helpers?.Hooks?.callAll?.(`${MODULE_ID}.formatPrice`, data);
    }
    return data.text;
}

/**
 * Formats an integer cp amount for editable text inputs (without firing display hooks).
 * @param {number} amountCp
 * @param {object} [options]
 * @param {"all"|"single"|"disabled"} [options.mode]
 * @param {string} [options.singleCurrency]
 * @returns {string}
 */
export function formatInputPrice(amountCp, { mode, singleCurrency } = {}) {
    const effectiveMode = mode ?? getCurrencyMode();
    const denom = singleCurrency ?? getSingleCurrency();
    const totalCp = Number.isFinite(Number(amountCp)) ? Math.round(Number(amountCp)) : 0;
    const rates = getCurrencyRatesCp();

    if (effectiveMode === "single") {
        const unit = rates[denom] ?? rates.gp;
        return _formatDecimal(totalCp / unit);
    }

    const sign = totalCp < 0 ? "-" : "";
    const abs = Math.abs(totalCp);
    if (abs === 0) return `0 ${getCurrencyLabel("gp")}`;

    const gp = Math.floor(abs / rates.gp);
    const remAfterGp = abs % rates.gp;
    const sp = Math.floor(remAfterGp / rates.sp);
    const cp = Math.floor((remAfterGp % rates.sp) / rates.cp);
    const parts = [];
    if (gp > 0) parts.push(`${gp} ${getCurrencyLabel("gp")}`);
    if (sp > 0) parts.push(`${sp} ${getCurrencyLabel("sp")}`);
    if (cp > 0) parts.push(`${cp} ${getCurrencyLabel("cp")}`);
    return `${sign}${parts.join(" ")}`;
}

/**
 * Parses user-entered price text (e.g. "15 gp", "1 gp 5 sp", "5sp", "2pp 3gp", "15 po", "15", "0.5")
 * into integer copper pieces. Supports both standard keys (`pp/gp/ep/sp/cp`) and localized
 * abbreviations from `CONFIG.DND5E.currencies`. Returns `null` if invalid or empty, `0` for "0".
 * In "single" mode, snaps the result to whole units of `singleCurrency` via round.
 * @param {string|number} input
 * @param {object} [options]
 * @param {"all"|"single"|"disabled"} [options.mode]
 * @param {string} [options.singleCurrency]
 * @param {string} [options.defaultDenom]
 * @returns {number|null}
 */
export function parsePriceInput(input, { mode, singleCurrency, defaultDenom } = {}) {
    if (input === null || input === undefined) return null;
    const str = String(input).trim();
    if (!str) return null;

    const effectiveMode = mode ?? getCurrencyMode();
    const effectiveSingle = singleCurrency ?? getSingleCurrency();
    const fallbackDenom = defaultDenom ?? (effectiveMode === "single" ? effectiveSingle : "gp");
    const rates = getCurrencyRatesCp();

    let rawCp = null;

    if (/^\d+(?:\.\d+)?$/.test(str)) {
        const num = Number(str);
        if (!Number.isFinite(num) || num < 0) return null;
        const rate = rates[fallbackDenom] ?? rates.gp;
        rawCp = Math.round(num * rate);
    } else {
        const aliasMap = _getDenomAliasMap();
        const aliases = Object.keys(aliasMap)
            .sort((a, b) => b.length - a.length)
            .map(_escapeRegex);
        const tokenRegex = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${aliases.join("|")})(?=$|[\\s,\\d])`, "gi");

        let match;
        let total = 0;
        let count = 0;

        while ((match = tokenRegex.exec(str)) !== null) {
            const val = Number(match[1]);
            const rawToken = match[2].toLowerCase();
            const denom = aliasMap[rawToken];
            if (!Number.isFinite(val) || !denom || !rates[denom]) return null;
            total += val * rates[denom];
            count++;
        }

        if (count === 0) return null;

        const remainder = str.replace(tokenRegex, "").replace(/[\s,]+/g, "");
        if (remainder.length > 0) return null;

        rawCp = Math.round(total);
    }

    if (rawCp === 0) return 0;

    if (effectiveMode === "single") {
        return normalizePriceCp(rawCp, {
            mode: "single",
            singleCurrency: effectiveSingle,
            rounding: "round"
        });
    }

    return rawCp;
}

// ---------------------------------------------------------------
// Pure Currency Wallet Math
// ---------------------------------------------------------------

/**
 * Computes total available wealth in integer cp from a currency object.
 * In "single" mode, counts only `currencyObj[singleCurrency]`.
 * @param {Object} currencyObj - `{ pp, gp, ep, sp, cp }`
 * @param {object} [options]
 * @param {"all"|"single"|"disabled"} [options.mode]
 * @param {string} [options.singleCurrency]
 * @returns {number}
 */
export function computeActorWealthCp(currencyObj, { mode, singleCurrency } = {}) {
    const effectiveMode = mode ?? getCurrencyMode();
    const c = _sanitizeCurrency(currencyObj);
    const rates = getCurrencyRatesCp();

    if (effectiveMode === "single") {
        const denom = singleCurrency ?? getSingleCurrency();
        return c[denom] * (rates[denom] ?? rates.gp);
    }

    return c.pp * rates.pp + c.gp * rates.gp + c.ep * rates.ep + c.sp * rates.sp + c.cp * rates.cp;
}

/**
 * Pure deduction calculation on a D&D 5e currency wallet.
 * - `"disabled"`: returns an unchanged copy.
 * - `"single"`: checks and deducts only `currencyObj[singleCurrency]`.
 * - `"all"`: preserves `pp` and `ep` unless needed; performs greedy exact `gp`/`sp`/`cp`
 *   deduction first, then breaks minimal higher coins and decomposes change into `gp`/`sp`/`cp`
 *   (plus `ep` only when `includeElectrum` is true).
 * Returns `null` if the wallet cannot cover `amountCp`.
 * @param {Object} currencyObj - `{ pp, gp, ep, sp, cp }`
 * @param {number} amountCp - Amount to deduct in integer cp
 * @param {object} [options]
 * @param {"all"|"single"|"disabled"} [options.mode]
 * @param {string} [options.singleCurrency]
 * @param {boolean} [options.includeElectrum]
 * @returns {{ pp: number, gp: number, ep: number, sp: number, cp: number }|null}
 */
export function computeDeduction(currencyObj, amountCp, { mode, singleCurrency, includeElectrum } = {}) {
    const effectiveMode = mode ?? getCurrencyMode();
    const c = _sanitizeCurrency(currencyObj);
    const cost = Math.max(0, Math.round(Number(amountCp) || 0));

    if (effectiveMode === "disabled" || cost === 0) {
        return { ...c };
    }

    const rates = getCurrencyRatesCp();

    if (effectiveMode === "single") {
        const denom = singleCurrency ?? getSingleCurrency();
        const unit = rates[denom] ?? rates.gp;
        const unitsNeeded = Math.ceil(cost / unit);
        if (c[denom] < unitsNeeded) return null;
        return { ...c, [denom]: c[denom] - unitsNeeded };
    }

    // "all" mode
    const totalCp = c.pp * rates.pp + c.gp * rates.gp + c.ep * rates.ep + c.sp * rates.sp + c.cp * rates.cp;
    if (totalCp < cost) return null;

    const useEp = includeElectrum ?? getIncludeElectrum();
    const standardPool = c.gp * rates.gp + c.sp * rates.sp + c.cp * rates.cp;

    // Step 1: Cover entirely from gp/sp/cp if sufficient (preserving pp and ep)
    if (standardPool >= cost) {
        let gp = c.gp;
        let sp = c.sp;
        let cp = c.cp;
        let rem = cost;

        // Greedy exact pass (highest to lowest within gp/sp/cp)
        const takeGp = Math.min(gp, Math.floor(rem / rates.gp));
        gp -= takeGp;
        rem -= takeGp * rates.gp;

        const takeSp = Math.min(sp, Math.floor(rem / rates.sp));
        sp -= takeSp;
        rem -= takeSp * rates.sp;

        const takeCp = Math.min(cp, Math.floor(rem / rates.cp));
        cp -= takeCp;
        rem -= takeCp * rates.cp;

        if (rem === 0) {
            return { pp: c.pp, gp, ep: c.ep, sp, cp };
        }

        // Need to break one minimal coin from sp or gp to make change
        if (sp > 0) {
            sp -= 1;
            cp += Math.floor((rates.sp - rem) / rates.cp);
            return { pp: c.pp, gp, ep: c.ep, sp, cp };
        }

        gp -= 1;
        const change = _decomposeChange(rates.gp - rem, useEp, rates);
        return {
            pp: c.pp,
            gp: gp + change.gp,
            ep: c.ep + change.ep,
            sp: sp + change.sp,
            cp: cp + change.cp
        };
    }

    // Step 2: Standard pool is insufficient — break minimal pp and/or ep
    const deficit = cost - standardPool;
    const ppNeeded = Math.max(0, Math.ceil((deficit - c.ep * rates.ep) / rates.pp));
    const remAfterPp = Math.max(0, deficit - ppNeeded * rates.pp);
    const epNeeded = remAfterPp > 0 ? Math.ceil(remAfterPp / rates.ep) : 0;
    const leftover = standardPool + ppNeeded * rates.pp + epNeeded * rates.ep - cost;
    const change = _decomposeChange(leftover, useEp, rates);

    return {
        pp: c.pp - ppNeeded,
        gp: change.gp,
        ep: (c.ep - epNeeded) + change.ep,
        sp: change.sp,
        cp: change.cp
    };
}

/**
 * Pure addition calculation on a D&D 5e currency wallet.
 * - `"disabled"`: returns an unchanged copy.
 * - `"single"`: adds whole units (`Math.floor`) to `currencyObj[singleCurrency]` so fractional sells never round up.
 * - `"all"`: decomposes `amountCp` into `gp`/`sp`/`cp` (plus `ep` if `includeElectrum` is true)
 *   and adds to the wallet while preserving `pp`.
 * @param {Object} currencyObj - `{ pp, gp, ep, sp, cp }`
 * @param {number} amountCp - Amount to add in integer cp
 * @param {object} [options]
 * @param {"all"|"single"|"disabled"} [options.mode]
 * @param {string} [options.singleCurrency]
 * @param {boolean} [options.includeElectrum]
 * @returns {{ pp: number, gp: number, ep: number, sp: number, cp: number }}
 */
export function computeAddition(currencyObj, amountCp, { mode, singleCurrency, includeElectrum } = {}) {
    const effectiveMode = mode ?? getCurrencyMode();
    const c = _sanitizeCurrency(currencyObj);
    const gain = Math.max(0, Math.round(Number(amountCp) || 0));

    if (effectiveMode === "disabled" || gain === 0) {
        return { ...c };
    }

    const rates = getCurrencyRatesCp();

    if (effectiveMode === "single") {
        const denom = singleCurrency ?? getSingleCurrency();
        const unit = rates[denom] ?? rates.gp;
        return { ...c, [denom]: c[denom] + Math.floor(gain / unit) };
    }

    const useEp = includeElectrum ?? getIncludeElectrum();
    const added = _decomposeChange(gain, useEp, rates);
    return {
        pp: c.pp,
        gp: c.gp + added.gp,
        ep: c.ep + added.ep,
        sp: c.sp + added.sp,
        cp: c.cp + added.cp
    };
}

// ---------------------------------------------------------------
// Async Actor Wrappers
// ---------------------------------------------------------------

/**
 * Reads an actor's available wealth in integer cp according to the active currency mode.
 * @param {Actor} actor
 * @returns {number}
 */
export function getActorWealth(actor) {
    return computeActorWealthCp(actor?.system?.currency);
}

/**
 * Deducts `amountCp` from an actor's `system.currency`, respecting the active currency mode.
 * @param {Actor} actor
 * @param {number} amountCp
 */
export async function deductGold(actor, amountCp) {
    if (getCurrencyMode() === "disabled") return;
    const next = computeDeduction(actor?.system?.currency, amountCp);
    if (!next) throw new Error("Insufficient funds");
    await actor.update({
        "system.currency.pp": next.pp,
        "system.currency.gp": next.gp,
        "system.currency.ep": next.ep,
        "system.currency.sp": next.sp,
        "system.currency.cp": next.cp
    });
}

/**
 * Credits `amountCp` to an actor's `system.currency`, respecting the active currency mode.
 * @param {Actor} actor
 * @param {number} amountCp
 */
export async function addGold(actor, amountCp) {
    if (getCurrencyMode() === "disabled") return;
    const next = computeAddition(actor?.system?.currency, amountCp);
    await actor.update({
        "system.currency.pp": next.pp,
        "system.currency.gp": next.gp,
        "system.currency.ep": next.ep,
        "system.currency.sp": next.sp,
        "system.currency.cp": next.cp
    });
}
