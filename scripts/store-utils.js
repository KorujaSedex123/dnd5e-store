/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

/**
 * Shared utility functions for the D&D 5e Store module.
 * Contains helpers used across multiple application classes
 * (store, config, randomizer, import/export).
 */

import {
    MODULE_ID,
    VALID_ITEM_TYPES,
    ARMOR_EQUIPMENT_TYPES,
    RARITY_KEYS,
    STORE_FLAGS
} from "./store-constants.js";
import { itemPriceToCp } from "./currency.js";

// Re-export currency helpers so callers can import them from either currency.js or store-utils.js
export {
    CURRENCY_KEYS,
    CURRENCY_TO_CP,
    CURRENCY_LABELS,
    getCurrencyMode,
    getSingleCurrency,
    getIncludeElectrum,
    getActiveCurrencyUnit,
    getCurrencyLabel,
    getSystemCurrency,
    normalizePriceCp,
    itemPriceToCp,
    formatPrice,
    formatInputPrice,
    parsePriceInput,
    computeActorWealthCp,
    computeDeduction,
    computeAddition,
    getActorWealth,
    deductGold,
    addGold
} from "./currency.js";

// --- System Helpers ---

/**
 * Returns the active D&D 5e rules version ("modern" for 2024 rules, "legacy" for 2014 rules).
 * Safely falls back to "modern" if the setting is unavailable.
 * @returns {"modern"|"legacy"}
 */
export function getDnD5eRulesVersion() {
    if (typeof game === "undefined" || !game?.settings) return "modern";
    try {
        return game.settings.get("dnd5e", "rulesVersion") === "legacy" ? "legacy" : "modern";
    } catch {
        return "modern";
    }
}

/**
 * Returns the default D&D 5e system item compendium pack IDs for the active rules version.
 * @returns {string[]}
 */
export function getDefaultCompendiumPacks() {
    return getDnD5eRulesVersion() === "legacy"
        ? ["dnd5e.items", "dnd5e.tradegoods"]
        : ["dnd5e.equipment24"];
}

// --- Item Helpers ---

/**
 * Returns the full list of valid item types, including any extra types from settings.
 * @returns {string[]}
 */
export function getValidItemTypes() {
    let extra = "";
    if (typeof game !== "undefined" && game?.settings) {
        try {
            extra = game.settings.get(MODULE_ID, "extraItemTypes") || "";
        } catch {
            extra = "";
        }
    }
    if (!extra.trim()) return VALID_ITEM_TYPES;
    const extraTypes = extra.split(";").map(t => t.trim()).filter(t => t.length > 0);
    return [...VALID_ITEM_TYPES, ...extraTypes];
}

/**
 * Returns true if the item is a D&D 5e armor or shield equipment item.
 * @param {Object} doc - The item document
 * @returns {boolean}
 */
export function isArmorItem(doc) {
    return doc?.type === "equipment" && ARMOR_EQUIPMENT_TYPES.includes(doc.system?.type?.value);
}

/**
 * Returns the store rarity key for an item.
 * Reads `flags.dnd5e-store.rarity` first, then falls back to `system.rarity`
 * (or the first element of `system.rarities`). Defaults to `"mundane"`.
 * @param {Object} item - The item document
 * @returns {string} Validated rarity key from RARITY_KEYS
 */
export function getItemRarity(item) {
    const flagRarity = item?.getFlag?.(MODULE_ID, STORE_FLAGS.rarity)
        ?? item?.flags?.[MODULE_ID]?.[STORE_FLAGS.rarity];
    if (typeof flagRarity === "string" && RARITY_KEYS.includes(flagRarity)) {
        return flagRarity;
    }

    let raw = item?.system?.rarity;
    if (!raw && item?.system?.rarities) {
        const rarities = item.system.rarities;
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

/**
 * Classifies a D&D 5e item document into one of the standard store categories.
 * @param {Object} doc - The item document
 * @returns {string} Standard category key
 */
export function classifyItemCategory(doc) {
    if (doc?.type === "weapon") return "Weapons";
    if (isArmorItem(doc)) return "Armor & Shields";
    if (doc?.type === "consumable") return "Consumables";
    if (doc?.type === "tool" || doc?.type === "container") return "Gear & Tools";

    // Remaining equipment (non-armor) and loot: route magical/treasure items to Magic & Loot
    const rarity = getItemRarity(doc);
    const props = doc?.system?.properties;
    const isMagic = Boolean(
        props?.has?.("mgc")
        || (Array.isArray(props) && props.includes("mgc"))
    );
    const subtype = doc?.system?.type?.value;
    const isTreasureOrWondrous = [
        "art", "gem", "treasure", "ring", "rod", "wand", "wondrous"
    ].includes(subtype);

    if (rarity !== "mundane" || isMagic || isTreasureOrWondrous) {
        return "Magic & Loot";
    }

    return "Gear & Tools";
}

/**
 * Returns the store price in integer cp for an item.
 * Delegates to `itemPriceToCp(item)`.
 * @param {Object} item - The item document
 * @returns {number} Price value in integer cp
 */
export function extractPriceFromDescription(item) {
    return itemPriceToCp(item);
}

/**
 * Returns the original (pre-translation) name of a compendium document.
 * When Babele is active, translated documents store the English name in
 * flags.babele.originalName. Falls back to doc.name for untranslated items
 * or when Babele is not active.
 * @param {Object} doc - A Foundry Item document from a compendium
 * @returns {string}
 */
export function getOriginalName(doc) {
    const babeleActive = typeof game !== "undefined" && Boolean(game?.modules?.get("babele")?.active);
    return (babeleActive ? doc.flags?.babele?.originalName : null) ?? doc.name;
}

/**
 * Resolves the display data for an item using native D&D 5e identification state.
 * When `system.identified === false` and the viewing user is not a GM, masks the item's
 * name and description using `system.unidentified`.
 * @param {Object} doc - A Foundry Item document
 * @returns {{ isUnidentified: boolean, name: string, img: string, maskedDescription: string|null }}
 */
export function getUnidentifiedDisplayData(doc) {
    const isGM = typeof game !== "undefined" && Boolean(game?.user?.isGM);
    if (doc?.system?.identified !== false || isGM) {
        return {
            isUnidentified: false,
            name: doc?.name ?? "",
            img: doc?.img ?? "",
            maskedDescription: null
        };
    }

    return {
        isUnidentified: true,
        name: doc.system.unidentified?.name || doc.name,
        img: doc.img,
        maskedDescription: doc.system.unidentified?.description || null
    };
}

/**
 * Removes one unit of an owned item. Decrements `system.quantity` when stacked (> 1)
 * instead of deleting the entire stack.
 * @param {Item} item
 */
export async function removeOneUnit(item) {
    const quantity = item.system.quantity ?? 1;
    if (quantity > 1) return item.update({ "system.quantity": quantity - 1 });
    return item.delete();
}

// --- Chat Helpers ---

/**
 * Gets whisper recipients based on the privacy setting.
 * @returns {string[]|null} Array of user IDs to whisper to, or null for public
 */
export function getChatWhisperRecipients() {
    const privacy = game.settings.get(MODULE_ID, "chatPrivacy");
    if (privacy === "private") {
        const recipients = ChatMessage.getWhisperRecipients("GM").map(u => u.id);
        if (!recipients.includes(game.user.id)) recipients.push(game.user.id);
        return recipients;
    }
    return null;
}

/**
 * Builds a styled chat card HTML string used for all store transaction messages.
 * Centralizes the card template to avoid duplication across buy/sell/transfer actions.
 * @param {Object} options
 * @param {string} options.title - Header text (e.g. "Store Purchase", "Item Sold")
 * @param {string} options.borderColor - Border/header accent color
 * @param {string} options.body - Inner HTML content for the card body
 * @returns {string} Complete chat card HTML
 */
export function buildChatCard({ title, borderColor, body }) {
    return `
    <div class="chat-card" style="border: 2px solid ${borderColor}; border-radius: 8px; overflow: hidden;">
        <header class="card-header flexrow" style="background: #191919 !important; padding: 8px; border-bottom: 2px solid ${borderColor};">
            <h3 class="noborder" style="margin: 0; font-weight: bold; color: ${borderColor} !important; font-family: var(--store-font-heading, Georgia, serif); text-align: center; text-transform: uppercase; letter-spacing: 1px; width: 100%;">
                ${title}
            </h3>
        </header>
        <div class="card-content" style="background: #2a2a2a; padding: 20px; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; color: #eee; font-family: var(--store-font-body, sans-serif);">
            ${body}
        </div>
    </div>`;
}

// --- Epic Item Helpers ---

/**
 * Returns a text color suitable for contrast against the epic background tint.
 * @param {string} hex - Hex color string (e.g., "#9b59b6")
 * @returns {string} Text color hex
 */
export function getEpicTextColor(hex) {
    const darkBgColors = ["#9b59b6", "#e91e63", "#e74c3c", "#3498db"];
    return darkBgColors.includes(hex.toLowerCase()) ? "#e8e8e8" : "#000";
}

/**
 * Converts a hex color to a very subtle background tint (12% opacity over #e8e8e8 base).
 * @param {string} hex - Hex color string
 * @returns {string} Blended hex color for subtle background
 */
export function getEpicBgColor(hex) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const base = 0xe8;
    const mix = 0.12;
    const br = Math.round(base * (1 - mix) + r * mix);
    const bg = Math.round(base * (1 - mix) + g * mix);
    const bb = Math.round(base * (1 - mix) + b * mix);
    return `#${br.toString(16).padStart(2, "0")}${bg.toString(16).padStart(2, "0")}${bb.toString(16).padStart(2, "0")}`;
}

// --- Header Helper ---

/**
 * Returns the store header for an item, read from flags.
 * @param {Object} item - The item document
 * @returns {string|null} Header string or null if not set
 */
export function getItemHeader(item) {
    return item?.getFlag?.(MODULE_ID, STORE_FLAGS.header)
        ?? item?.flags?.[MODULE_ID]?.[STORE_FLAGS.header]
        ?? null;
}

// --- Dialog Helper ---

/**
 * Shows a styled confirmation/input dialog used throughout the store UI.
 * @param {Object} options - Dialog options
 * @param {string} options.title - Window title
 * @param {string} [options.icon] - Window icon class
 * @param {string} options.headerText - Header text displayed in the dialog
 * @param {string} [options.headerColor="#D4AF37"] - Color for the header
 * @param {string} options.message - Main message (supports HTML)
 * @param {string} [options.description] - Secondary description text
 * @param {Object} [options.input] - Optional input field configuration
 * @param {Object} [options.buttons] - Custom button configuration
 * @param {string} [options.customContent] - Additional HTML content
 * @param {Function} [options.onRender] - Render callback
 * @returns {Promise<boolean|Object>} Boolean for confirm, or object with input values
 */
export async function showStoreDialog(options) {
    const { DialogV2 } = foundry.applications.api;
    const {
        title,
        icon = "fas fa-check",
        headerText,
        headerColor = "#D4AF37",
        message,
        description,
        input,
        buttons = {},
        customContent = null
    } = options;

    let contentHtml = `<div class="store-dialog-content">`;
    if (headerText) contentHtml += `<h3 class="store-dialog-header" style="color: ${headerColor};">${headerText}</h3>`;
    if (message) contentHtml += `<p class="store-dialog-message">${message}</p>`;
    if (description) contentHtml += `<p class="store-dialog-description">${description}</p>`;
    contentHtml += `</div>`;

    if (input) {
        contentHtml += `
            <div class="store-dialog-input-group">
                <label>${input.label || "Value:"}</label>
                <input type="${input.type || "text"}" name="${input.name}" value="${input.defaultValue || ""}"
                       placeholder="${input.placeholder || ""}">
                ${input.notes ? `<p class="store-dialog-notes">${input.notes}</p>` : ""}
            </div>
        `;
    }

    if (customContent) contentHtml += customContent;

    if (input || customContent) {
        return new Promise((resolve) => {
            new DialogV2({
                window: { title, icon },
                content: contentHtml,
                classes: ["dnd5e-store-dialog"],
                modal: true,
                buttons: [
                    {
                        action: "confirm",
                        label: buttons.confirm || "Confirm",
                        icon: buttons.confirmIcon || "fas fa-check",
                        callback: (event, button, dialog) => {
                            const result = { confirmed: true };
                            if (input) result.value = button.form.elements[input.name]?.value;
                            if (customContent && button.form) {
                                result.formData = {};
                                const formData = new FormData(button.form);
                                for (const [key, value] of formData.entries()) result.formData[key] = value;
                            }
                            resolve(result);
                        }
                    },
                    {
                        action: "cancel",
                        label: buttons.cancel || "Cancel",
                        icon: "fas fa-times",
                        callback: () => resolve({ confirmed: false, value: null })
                    }
                ],
                close: () => resolve({ confirmed: false, value: null }),
                render: options.onRender || null
            }).render(true);
        });
    }

    return DialogV2.confirm({
        window: { title, icon },
        content: contentHtml,
        classes: ["dnd5e-store-dialog"],
        rejectClose: false,
        modal: true
    });
}
