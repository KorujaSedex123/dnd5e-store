/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

import {
    MODULE_ID,
    STORE_FLAGS,
    RARITY_KEYS,
    RARITY_CONFIG
} from "./store-constants.js";
import {
    CURRENCY_KEYS,
    CURRENCY_LABELS,
    getValidItemTypes,
    getItemRarity
} from "./store-utils.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Store Item Tagger Application
 * Allows dragging and dropping items or folders to edit their Store metadata:
 * - Price: writes native `system.price.value` & `system.price.denomination`
 * - Rarity: writes native `system.rarities` (`[rarity]` or `[]` for mundane)
 * - Header: writes module flag `flags.dnd5e-store.header`
 *
 * Supports single-item mode (one item dropped) and folder-batch mode (folder dropped).
 */
export class StoreItemTagger extends HandlebarsApplicationMixin(ApplicationV2) {
    constructor(options) {
        super(options);
        this.item = null;
        this.tags = {
            priceValue: null,
            priceDenomination: "gp",
            rarity: "mundane",
            header: null
        };
        /** @type {Item[]} Items loaded from a folder drop, for batch editing. */
        this.folderItems = [];
    }

    static DEFAULT_OPTIONS = {
        id: "dnd5e-store-tagger",
        tag: "form",
        form: {
            closeOnSubmit: false
        },
        window: {
            title: "D&D 5e Store: Item Tagger",
            icon: "fas fa-tags",
            resizable: true
        },
        position: { width: 420, height: "auto" },
        classes: ["dnd5e-store-tagger"],
        actions: {
            saveTags: StoreItemTagger.prototype._onSaveTags,
            clearItem: StoreItemTagger.prototype._onClearItem,
            clearFolder: StoreItemTagger.prototype._onClearFolder
        }
    };

    static BASE_APPLICATION = foundry.applications.api.ApplicationV2;

    static PARTS = {
        main: {
            template: "modules/dnd5e-store/templates/item-tagger.hbs"
        }
    };

    /**
     * Prepares context data for the Handlebars template.
     * @param {object} options - Render options from AppV2 lifecycle
     * @returns {Promise<object>} Template context
     */
    async _prepareContext(options) {
        return {
            item: this.item,
            tags: this.tags,
            hasItem: !!this.item,
            folderItems: this.folderItems,
            hasFolderItems: this.folderItems.length > 0,
            rarityOptions: RARITY_KEYS.map(k => RARITY_CONFIG[k]),
            currencyOptions: CURRENCY_KEYS.map(k => ({ key: k, label: CURRENCY_LABELS[k] }))
        };
    }

    _onRender(context, options) {
        super._onRender(context, options);
        const html = this.element;

        const dropZone = html.querySelector(".drop-zone");
        if (dropZone) {
            dropZone.addEventListener("dragover", (e) => {
                e.preventDefault();
                dropZone.classList.add("hover");
            });
            dropZone.addEventListener("dragleave", () => dropZone.classList.remove("hover"));
            dropZone.addEventListener("drop", this._onDrop.bind(this));
        }

        const itemPreview = html.querySelector(".item-preview");
        if (itemPreview) {
            itemPreview.addEventListener("dragover", (e) => {
                e.preventDefault();
                itemPreview.classList.add("drag-over");
            });
            itemPreview.addEventListener("dragleave", () => itemPreview.classList.remove("drag-over"));
            itemPreview.addEventListener("drop", this._onDrop.bind(this));
        }

        // Live Preview Listeners (single-item mode)
        const priceInput = html.querySelector("input[name='price']");
        const denomSelect = html.querySelector("select[name='priceDenomination']");
        const raritySelect = html.querySelector("select[name='rarity']");
        const headerInput = html.querySelector("input[name='header']");

        const updatePreviews = () => {
            const price = priceInput?.value;
            const denom = denomSelect?.value || "gp";
            const rarity = raritySelect?.value;
            const header = headerInput?.value;

            const pricePreview = html.querySelector(".preview-price");
            if (pricePreview) {
                pricePreview.textContent = (price !== undefined && price !== "")
                    ? `Price: ${price} ${denom}`
                    : "(not set)";
            }

            const rarityPreview = html.querySelector(".preview-rarity");
            if (rarityPreview) {
                const label = RARITY_CONFIG[rarity]?.label ?? rarity;
                rarityPreview.textContent = label ? `Rarity: ${label}` : "(not set)";
            }

            const headerPreview = html.querySelector(".preview-header");
            if (headerPreview) headerPreview.textContent = header ? `Header: ${header}` : "(not set)";
        };

        if (priceInput) priceInput.addEventListener("input", updatePreviews);
        if (denomSelect) denomSelect.addEventListener("change", updatePreviews);
        if (raritySelect) raritySelect.addEventListener("change", updatePreviews);
        if (headerInput) headerInput.addEventListener("input", updatePreviews);

        // View buttons — open each item's sheet for inspection (folder-batch mode only).
        html.querySelectorAll(".view-item-btn").forEach(btn => {
            btn.addEventListener("click", async (e) => {
                e.stopPropagation();
                const item = await fromUuid(btn.dataset.uuid);
                if (item) item.sheet.render(true);
            });
        });

        // Batch mode selects: show/hide paired inputs based on mode.
        const priceModeSelect = html.querySelector("select[name='price-mode']");
        const priceInputs = html.querySelectorAll(
            ".batch-price-inputs, select[name='price-mode'] ~ input[name='price'], select[name='price-mode'] ~ select[name='priceDenomination']"
        );
        const headerModeSelect = html.querySelector("select[name='header-mode']");
        const headerTextInput = html.querySelector("select[name='header-mode'] ~ input[name='header']");

        const syncBatchElements = (select, elements) => {
            if (!select || !elements?.length) return;
            const apply = () => {
                const visible = select.value === "set";
                elements.forEach(el => { el.style.display = visible ? "" : "none"; });
            };
            apply();
            select.addEventListener("change", apply);
        };

        syncBatchElements(priceModeSelect, [...priceInputs]);
        if (headerTextInput) syncBatchElements(headerModeSelect, [headerTextInput]);
    }

    /**
     * Handles drop events on the drop zone and item preview areas.
     * @param {DragEvent} event - The native DOM drag event
     */
    async _onDrop(event) {
        event.preventDefault();
        const dropZone = this.element.querySelector(".drop-zone");
        if (dropZone) dropZone.classList.remove("hover");
        const itemPreview = this.element.querySelector(".item-preview");
        if (itemPreview) itemPreview.classList.remove("drag-over");

        const data = foundry.applications.ux.TextEditor.getDragEventData(event);
        if (!data?.type) return;

        if (data.type === "Item") {
            await this._onDropItem(data);
        } else if (data.type === "Folder") {
            await this._onDropFolder(data);
        }
    }

    /**
     * Handles a single Item drop — loads the item and enters single-item edit mode.
     * @param {{type: string, uuid: string}} data
     */
    async _onDropItem(data) {
        const item = await fromUuid(data.uuid);
        if (!item) return;

        const validTypes = getValidItemTypes();
        if (!validTypes.includes(item.type)) {
            ui.notifications.warn(`Invalid item type. Only ${validTypes.join(", ")} are allowed.`);
            return;
        }

        this.folderItems = [];
        this.item = item;
        this._parseTags(item);
        this.render();
    }

    /**
     * Handles a Folder drop — loads immediate children filtered by valid item types
     * and enters folder-batch edit mode. Supports both world and compendium folders.
     * @param {{type: string, uuid: string}} data
     */
    async _onDropFolder(data) {
        const folder = await fromUuid(data.uuid);
        if (!folder) return;

        let items;
        if (folder.pack) {
            const pack = game.packs.get(folder.pack);
            items = await pack.getDocuments({ folder: folder.id });
        } else {
            items = folder.contents.filter(d => d.documentName === "Item");
        }

        const validTypes = getValidItemTypes();
        const validItems = items.filter(i => validTypes.includes(i.type));

        if (!validItems.length) {
            ui.notifications.warn(`No valid store items found in that folder. Allowed types: ${validTypes.join(", ")}.`);
            return;
        }

        this.item = null;
        this.tags = { priceValue: null, priceDenomination: "gp", rarity: "mundane", header: null };
        this.folderItems = validItems;
        this.render();
    }

    /**
     * Reads native D&D 5e price/rarity and module header flag into local tag state.
     * @param {Item} item - The item document
     */
    _parseTags(item) {
        const rawVal = item.system?.price?.value;
        this.tags.priceValue = (rawVal !== undefined && rawVal !== null && rawVal !== "")
            ? Number(rawVal)
            : null;
        const rawDenom = String(item.system?.price?.denomination || "gp").toLowerCase();
        this.tags.priceDenomination = CURRENCY_KEYS.includes(rawDenom) ? rawDenom : "gp";
        this.tags.rarity = getItemRarity(item);
        this.tags.header = item.getFlag(MODULE_ID, STORE_FLAGS.header) ?? null;
    }

    /**
     * Writes store metadata to the item(s). Dispatches to single-item or folder-batch path.
     * @param {Event} event
     * @param {HTMLElement} target
     */
    async _onSaveTags(event, target) {
        const formData = new FormData(event.target.closest("form"));

        // --- Price ---
        const priceMode = formData.get("price-mode"); // "keep" | "set" | "clear" | null (single-item)
        let newPriceValue;
        let newPriceDenom = String(formData.get("priceDenomination") || "gp").toLowerCase();
        if (!CURRENCY_KEYS.includes(newPriceDenom)) newPriceDenom = "gp";

        if (priceMode === "keep") {
            newPriceValue = undefined;
        } else if (priceMode === "clear") {
            newPriceValue = 0;
        } else {
            const raw = formData.get("price");
            if (raw !== null && String(raw).trim() !== "") {
                const parsed = Number(raw);
                newPriceValue = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
            } else {
                newPriceValue = 0;
            }
        }

        // --- Rarity ---
        const newRarity = formData.get("rarity")?.trim() || null;

        // --- Header ---
        const headerMode = formData.get("header-mode"); // "keep" | "set" | "clear" | null (single-item)
        let newHeader;
        if (headerMode === "keep") {
            newHeader = undefined;
        } else if (headerMode === "clear") {
            newHeader = null;
        } else {
            newHeader = formData.get("header")?.trim() || null;
        }

        if (this.folderItems.length > 0) {
            await this._saveFolderTags(newPriceValue, newPriceDenom, newRarity, newHeader);
        } else if (this.item) {
            await this._saveSingleItemTags(newPriceValue, newPriceDenom, newRarity, newHeader);
        }
    }

    /**
     * Writes native price (`system.price`), native rarity (`system.rarities`),
     * and module header flag to the loaded single item.
     * @param {number} newPriceValue
     * @param {string} newPriceDenom
     * @param {string|null} newRarity
     * @param {string|null} newHeader
     */
    async _saveSingleItemTags(newPriceValue, newPriceDenom, newRarity, newHeader) {
        const updateData = {
            "system.price.value": newPriceValue ?? 0,
            "system.price.denomination": newPriceDenom,
            [`flags.${MODULE_ID}.-=${STORE_FLAGS.price}`]: null,
            [`flags.${MODULE_ID}.-=${STORE_FLAGS.rarity}`]: null
        };

        if (newRarity === "mundane" || newRarity === "none" || !newRarity) {
            updateData["system.rarities"] = [];
        } else if (RARITY_KEYS.includes(newRarity)) {
            updateData["system.rarities"] = [newRarity];
        }

        if (newHeader) {
            updateData[`flags.${MODULE_ID}.${STORE_FLAGS.header}`] = newHeader;
        } else {
            updateData[`flags.${MODULE_ID}.-=${STORE_FLAGS.header}`] = null;
        }

        await this.item.update(updateData);

        ui.notifications.info(`Updated tags for ${this.item.name}`);
        this._parseTags(this.item);
        this.render();
    }

    /**
     * Writes tags to all checked items in folder-batch mode using a single batched update.
     * @param {number|undefined} newPriceValue
     * @param {string} newPriceDenom
     * @param {string|null} newRarity - Rarity key, "none"/"mundane" to clear, or null to leave unchanged
     * @param {string|null|undefined} newHeader
     */
    async _saveFolderTags(newPriceValue, newPriceDenom, newRarity, newHeader) {
        const checkedUuids = new Set(
            [...this.element.querySelectorAll(".folder-item-list input[type=checkbox]:checked")]
                .map(cb => cb.dataset.uuid)
        );

        const activeItems = this.folderItems.filter(i => checkedUuids.has(i.uuid));
        if (!activeItems.length) {
            ui.notifications.warn("No items are checked.");
            return;
        }

        const updates = activeItems.map(item => {
            const u = { _id: item.id };

            if (newPriceValue !== undefined) {
                u["system.price.value"] = newPriceValue;
                u["system.price.denomination"] = newPriceDenom;
                u[`flags.${MODULE_ID}.-=${STORE_FLAGS.price}`] = null;
            }

            if (newRarity === "none" || newRarity === "mundane") {
                u["system.rarities"] = [];
                u[`flags.${MODULE_ID}.-=${STORE_FLAGS.rarity}`] = null;
            } else if (newRarity && RARITY_KEYS.includes(newRarity)) {
                u["system.rarities"] = [newRarity];
                u[`flags.${MODULE_ID}.-=${STORE_FLAGS.rarity}`] = null;
            }

            if (newHeader !== undefined) {
                if (newHeader) {
                    u[`flags.${MODULE_ID}.${STORE_FLAGS.header}`] = newHeader;
                } else {
                    u[`flags.${MODULE_ID}.-=${STORE_FLAGS.header}`] = null;
                }
            }

            return u;
        });

        const firstItem = activeItems[0];
        const context = firstItem.pack ? { pack: firstItem.pack } : {};

        await Item.implementation.updateDocuments(updates, context);
        ui.notifications.info(`Updated tags for ${activeItems.length} item(s).`);
        this.render();
    }

    /**
     * Clears single-item mode and returns to the empty drop zone.
     */
    _onClearItem() {
        this.item = null;
        this.tags = { priceValue: null, priceDenomination: "gp", rarity: "mundane", header: null };
        this.folderItems = [];
        this.render();
    }

    /**
     * Clears folder-batch mode and returns to the empty drop zone.
     */
    _onClearFolder() {
        this.folderItems = [];
        this.render();
    }
}
