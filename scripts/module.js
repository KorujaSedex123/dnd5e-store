/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

import { DnD5eStore } from "./store-app.js";
import { StoreImportExport } from "./store-import-export.js";
import { StoreItemTagger } from "./store-item-tagger.js";
import { StoreWelcome } from "./store-welcome.js";
import { StockManager } from "./stock-manager.js";
import {
    registerQueryHandlers,
    queryCancelNegotiation,
    querySellFromParty,
    queryAdjustVendorReserve
} from "./socket.js";
import { MODULE_ID, SHOP_PRESETS, NEGOTIATION_FLAG_KEY, NEGOTIATION_STAGES } from "./store-constants.js";
import { GMNegotiationApp } from "./store-negotiation-gm.js";
import {
    CURRENCY_LABELS,
    getCurrencyMode,
    addGold,
    getActorWealth,
    formatPrice,
    removeOneUnit
} from "./store-utils.js";

const { DialogV2 } = foundry.applications.api;

Hooks.once("init", () => {
    // Settings Configuration
    game.settings.register(MODULE_ID, "storeName", {
        name: "Store Name", scope: "world", config: false, type: String, default: "D&D 5e: Store"
    });

    game.settings.register(MODULE_ID, "priceModifier", {
        name: "Price Multiplier (%)", scope: "world", config: false, type: Number, default: 100
    });

    // Currency Settings
    game.settings.register(MODULE_ID, "currencyMode", {
        name: "Currency Mode",
        hint: "Define how the store handles character currency.",
        scope: "world",
        config: true,
        type: String,
        choices: {
            "all": "All Currencies (pp, gp, ep, sp, cp)",
            "single": "Single Currency Only",
            "disabled": "Disabled (Free / Manual)"
        },
        default: "all"
    });

    game.settings.register(MODULE_ID, "singleCurrency", {
        name: "Single Currency",
        hint: "Currency denomination used when Currency Mode is set to Single Currency Only.",
        scope: "world",
        config: true,
        type: String,
        choices: CURRENCY_LABELS,
        default: "gp"
    });

    game.settings.register(MODULE_ID, "includeElectrum", {
        name: "Include Electrum (ep)",
        hint: "Include Electrum (ep) when breaking change or paying out in All Currencies mode.",
        scope: "world",
        config: true,
        type: Boolean,
        default: false
    });

    game.settings.register(MODULE_ID, "useRarityFallbackPrices", {
        name: "Use Rarity Fallback Prices",
        hint: "Use suggested DMG prices for magic items that have no listed price.",
        scope: "world",
        config: true,
        type: Boolean,
        default: true
    });

    game.settings.register(MODULE_ID, "stackPurchases", {
        name: "Stack Purchased Items",
        hint: "Merge purchased consumables, ammunition, and loot into existing matching stacks on the recipient actor.",
        scope: "world",
        config: true,
        type: Boolean,
        default: true
    });

    // Sell Ratio: Hidden from sidebar settings; managed within the Store Config UI
    game.settings.register(MODULE_ID, "sellRatio", {
        name: "Sell Ratio",
        hint: "Multiplier for selling items (0.5 = 50% of store price).",
        scope: "world",
        config: false,
        type: Number,
        default: 0.5
    });

    game.settings.register(MODULE_ID, "allowedRarities", {
        name: "Allowed Rarities", scope: "world", config: false, type: Object, default: {}
    });
    game.settings.register(MODULE_ID, "hiddenCategories", {
        name: "Hidden Categories", scope: "world", config: false, type: Object, default: {}
    });
    game.settings.register(MODULE_ID, "customCompendiums", {
        name: "Custom Compendiums", scope: "world", config: false, type: Array, default: []
    });
    game.settings.register(MODULE_ID, "priceOverrides", {
        name: "Price Overrides", scope: "world", config: false, type: Object, default: {}
    });
    game.settings.register(MODULE_ID, "saleDiscount", {
        name: "Sale Discount (%)", scope: "world", config: false, type: Number, default: 10
    });
    game.settings.register(MODULE_ID, "saleItems", {
        name: "Sale Items", scope: "world", config: false, type: Object, default: {}
    });
    game.settings.register(MODULE_ID, "hiddenItems", {
        name: "Hidden Items", scope: "world", config: false, type: Object, default: {}
    });
    game.settings.register(MODULE_ID, "blockedSaleItems", {
        name: "Blocked Sale Items", scope: "world", config: false, type: Object, default: {}
    });
    game.settings.register(MODULE_ID, "blockedPurchaseItems", {
        name: "Blocked Purchase Items", scope: "world", config: false, type: Object, default: {}
    });
    game.settings.register(MODULE_ID, "lockedItems", {
        name: "Locked Items", scope: "world", config: false, type: Object, default: {}
    });
    game.settings.register(MODULE_ID, "epicItems", {
        name: "Epic Items", scope: "world", config: false, type: Object, default: {}
    });
    game.settings.register(MODULE_ID, "epicIcon", {
        name: "Epic Icon", scope: "world", config: false, type: String, default: "fa-star"
    });
    game.settings.register(MODULE_ID, "epicColor", {
        name: "Epic Color", scope: "world", config: false, type: String, default: "#9b59b6"
    });
    game.settings.register(MODULE_ID, "epicLabel", {
        name: "Epic Label", scope: "world", config: false, type: String, default: "Epic"
    });
    game.settings.register(MODULE_ID, "epicEffect", {
        name: "Epic Effect", scope: "world", config: false, type: String, default: "shine"
    });

    // Group / Party Configuration Setting
    game.settings.register(MODULE_ID, "partyActorId", {
        name: "Group / Party Actor ID", scope: "world", config: false, type: String, default: ""
    });

    // Use Default Compendiums
    game.settings.register(MODULE_ID, "useDefaultCompendiums", {
        name: "Use Default Compendiums", scope: "world", config: false, type: Boolean, default: true
    });

    // Custom Tab Configuration
    game.settings.register(MODULE_ID, "customTabName", {
        name: "Custom Tab Name", scope: "world", config: false, type: String, default: "General"
    });
    game.settings.register(MODULE_ID, "customTabCompendiums", {
        name: "Custom Tab Compendiums", scope: "world", config: false, type: Array, default: []
    });
    game.settings.register(MODULE_ID, "customTabRarityGroup", {
        name: "Custom Tab Rarity Grouping", scope: "world", config: false, type: Boolean, default: true
    });

    // Extra Item Types for General Tab
    game.settings.register(MODULE_ID, "extraItemTypes", {
        name: "Extra Item Types (General Tab)",
        hint: "Add custom item types so they can appear in the General tab. Separate multiple types with semicolons (;). Leave empty to use only the default D&D 5e types (weapon, equipment, consumable, tool, loot, container).",
        scope: "world",
        config: true,
        type: String,
        default: ""
    });

    // --- VENDOR SETTINGS ---
    game.settings.register(MODULE_ID, "vendorName", {
        name: "Vendor Name", scope: "world", config: false, type: String, default: ""
    });
    game.settings.register(MODULE_ID, "vendorDescription", {
        name: "Vendor Description", scope: "world", config: false, type: String, default: ""
    });
    game.settings.register(MODULE_ID, "vendorImage", {
        name: "Vendor Image",
        hint: "Square image displayed next to the vendor name in the player header.",
        scope: "world", config: false, type: String, default: ""
    });
    game.settings.register(MODULE_ID, "vendorActorId", {
        name: "Linked Vendor Actor ID",
        scope: "world", config: false, type: String, default: ""
    });
    game.settings.register(MODULE_ID, "vendorGoldEnabled", {
        name: "Enable Vendor Gold Reserve",
        scope: "world", config: false, type: Boolean, default: false
    });
    game.settings.register(MODULE_ID, "vendorGoldReserve", {
        name: "Vendor Gold Reserve (cp)",
        scope: "world", config: false, type: Number, default: 0
    });
    game.settings.register(MODULE_ID, "vendorRelationships", {
        name: "Vendor Relationships", scope: "world", config: false, type: Object, default: {}
    });
    game.settings.register(MODULE_ID, "vendorRelationLevels", {
        name: "Vendor Relation Level Modifiers",
        scope: "world", config: false, type: Object,
        default: { "-2": 25, "-1": 10, "0": 0, "1": 10, "2": 25 }
    });
    game.settings.register(MODULE_ID, "vendorCharismaEnabled", {
        name: "Vendor Charisma Modifier Enabled",
        scope: "world", config: false, type: Boolean, default: false
    });
    game.settings.register(MODULE_ID, "vendorCharismaModifier", {
        name: "Vendor Charisma Modifier (% per point)",
        scope: "world", config: false, type: Number, default: 1.5
    });
    game.settings.register(MODULE_ID, "vendorCharismaSource", {
        name: "Vendor Charisma Source",
        scope: "world",
        config: false,
        type: String,
        choices: {
            "cha": "Charisma Modifier",
            "per": "Persuasion Skill"
        },
        default: "cha"
    });

    // --- NEGOTIATION SETTINGS ---
    game.settings.register(MODULE_ID, "negotiationsEnabled", {
        name: "Enable Price Negotiations",
        scope: "world",
        config: false,
        type: Boolean,
        default: false
    });

    // --- RANDOMIZER SETTINGS ---
    game.settings.register(MODULE_ID, "randomizerSettings", {
        name: "Randomizer Settings",
        scope: "world",
        config: false,
        type: Object,
        default: {}
    });

    // --- PROFILES SETTINGS ---
    game.settings.register(MODULE_ID, "storeProfiles", {
        name: "Store Profiles",
        scope: "world",
        config: false,
        type: Object,
        default: { "Default": {} }
    });

    game.settings.register(MODULE_ID, "currentProfile", {
        name: "Current Profile",
        scope: "world",
        config: false,
        type: String,
        default: "Default"
    });

    // --- CHAT SETTINGS ---
    game.settings.register(MODULE_ID, "chatPrivacy", {
        name: "Chat Privacy",
        hint: "Control visibility of store transaction messages.",
        scope: "world",
        config: true,
        type: String,
        choices: {
            "public": "Public (Visible to everyone)",
            "private": "Private (Visible only to Player & GM)"
        },
        default: "public"
    });

    game.settings.register(MODULE_ID, "chatMessageStyle", {
        name: "Chat Message Style",
        hint: "Choose between the classic gold theme or color-coded borders based on the action (Buy=Red, Sell=Green, etc).",
        scope: "world",
        config: true,
        type: String,
        choices: {
            "default": "Default (Gold)",
            "colored": "Color Coded (Action Based)"
        },
        default: "colored"
    });

    // --- WELCOME SCREEN SETTING ---
    game.settings.register(MODULE_ID, "welcomeScreenShown", {
        name: "Hide Welcome Screen",
        hint: "If checked, the D&D 5e Store welcome screen will not appear on startup.",
        scope: "client",
        config: true,
        type: Boolean,
        default: false
    });

    // Communication Channel Setting
    game.settings.register(MODULE_ID, "openStoreRequest", {
        scope: "world",
        config: false,
        type: Object,
        default: { target: "none", time: 0 },
        onChange: _handleOpenStoreRequest
    });

    // Limited Stock System Settings
    game.settings.register(MODULE_ID, "stockEnabled", {
        name: "Enable Limited Stock",
        scope: "world",
        config: false,
        type: Boolean,
        default: false
    });

    game.settings.register(MODULE_ID, "showStockQuantity", {
        name: "Show Exact Stock Quantities",
        scope: "world",
        config: false,
        type: Boolean,
        default: true
    });

    // --- IMPORT / EXPORT MENU ---
    game.settings.registerMenu(MODULE_ID, "importExport", {
        name: "Import / Export",
        label: "Import / Export",
        hint: "Export or import store configuration as a JSON file.",
        icon: "fas fa-file-import",
        type: StoreImportExport,
        restricted: true
    });

    // Register query handlers for GM-serialized writes (stock, party funds, reserve)
    registerQueryHandlers();

    // --- PRELOAD TEMPLATE PARTIALS ---
    foundry.applications.handlebars.loadTemplates([
        "modules/dnd5e-store/templates/partials/store-header.hbs",
        "modules/dnd5e-store/templates/partials/store-search-bar.hbs",
        "modules/dnd5e-store/templates/partials/store-item-row.hbs",
        "modules/dnd5e-store/templates/partials/store-gm-controls.hbs",
        "modules/dnd5e-store/templates/partials/store-player-controls.hbs",
        "modules/dnd5e-store/templates/partials/store-sell-tab.hbs",
        "modules/dnd5e-store/templates/partials/store-party-sell-tab.hbs",
        "modules/dnd5e-store/templates/partials/config-general-tab.hbs",
        "modules/dnd5e-store/templates/partials/config-categories-tab.hbs",
        "modules/dnd5e-store/templates/partials/config-rarities-tab.hbs",
        "modules/dnd5e-store/templates/partials/config-compendiums-tab.hbs",
        "modules/dnd5e-store/templates/partials/config-stock-tab.hbs",
        "modules/dnd5e-store/templates/partials/config-vendor-tab.hbs",
        "modules/dnd5e-store/templates/partials/vendor-tooltip.hbs",
        "modules/dnd5e-store/templates/player-negotiation.hbs",
        "modules/dnd5e-store/templates/gm-negotiation.hbs"
    ]);

    // --- HANDLEBARS HELPERS FOR COMPARISON ---
    Handlebars.registerHelper("storePrice", (amount, options) =>
        formatPrice(amount, { label: options.hash.label ?? true }));

    Handlebars.registerHelper("compareClass", (direction) => {
        if (direction === "up") return "compare-better";
        if (direction === "down") return "compare-worse";
        return "";
    });

    Handlebars.registerHelper("compareIcon", (direction) => {
        if (direction === "up") return new Handlebars.SafeString('<i class="fas fa-caret-up"></i>');
        if (direction === "down") return new Handlebars.SafeString('<i class="fas fa-caret-down"></i>');
        return "";
    });

    Handlebars.registerHelper("eq", (a, b) => {
        return a == b;
    });

    Handlebars.registerHelper("toString", (val) => {
        return String(val);
    });
});

// Singleton Instance Holder
let storeInstance = null;
function getStoreInstance() {
    if (!storeInstance) {
        storeInstance = new DnD5eStore();
    }
    return storeInstance;
}

const debouncedStoreRender = foundry.utils.debounce(() => {
    if (storeInstance?.rendered) {
        storeInstance.render();
    }
}, 100);

/**
 * Handles the incoming request to open the store (triggered by setting change)
 */
async function _handleOpenStoreRequest(value) {
    if (!value || !value.target) return;

    const targetUser = value.target;
    const currentUser = game.user.id;

    if (targetUser === "all" || targetUser === currentUser) {
        const app = getStoreInstance();
        // Await render so this.element is guaranteed to exist before bringToFront accesses .style
        await app.render({ force: true, window: { display: "block" } });
        if (app.minimized) await app.maximize();
        app.bringToFront();
    }
}

Hooks.once("ready", async () => {
    // New world or cleared setting: the custom tab starts with the module's own pack.
    if (game.user.isGM) {
        const current = game.settings.get(MODULE_ID, "customTabCompendiums") || [];
        if (current.length === 0) {
            await game.settings.set(MODULE_ID, "customTabCompendiums", [`${MODULE_ID}.general-items`]);
        }
    }

    globalThis.Store = {
        /**
         * Opens the store window for the current user.
         * GMs may pass `{ profile }` to switch to a named store profile before opening.
         * @param {object} [options={}]
         * @param {string} [options.profile] - Profile name to activate (GM only)
         * @returns {Promise<void>}
         */
        Open: async (options = {}) => {
            const app = getStoreInstance();

            if (options?.profile && game.user.isGM) {
                await app.applyProfileByName(options.profile);
            }

            // LINKED ACTOR CHECK
            if (!game.user.isGM && !game.user.character) {
                const journalUUID = "Compendium.dnd5e-store.journals.JournalEntry.fIXCeXWeDbAu3uFg";
                const link = `@UUID[${journalUUID}]{here}`;

                const messageContent = `
                <div class="chat-card" style="border: 2px solid #C9A060; border-radius: 8px; overflow: hidden;">
                    <header class="card-header flexrow" style="background: #191919 !important; padding: 8px; border-bottom: 2px solid #C9A060;">
                        <h3 class="noborder" style="margin: 0; font-weight: bold; color: #C9A060 !important; font-family: var(--store-font-heading, Georgia, serif); text-align: center; text-transform: uppercase; letter-spacing: 1px; width: 100%;">
                            Store Access Issue
                        </h3>
                    </header>
                    <div class="card-content" style="background: #2a2a2a; padding: 20px; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; color: #eee; font-family: var(--store-font-body, sans-serif);">
                        <p style="margin-bottom: 10px; font-family: var(--store-font-body, sans-serif);">
                            The player <strong>${game.user.name}</strong> can’t use the store without a linked actor.
                        </p>
                        <p style="font-size: 0.9em; color: #ccc;">
                            Read the full instructions ${link}
                        </p>
                    </div>
                </div>`;

                const recipients = foundry.documents.ChatMessage.getWhisperRecipients("GM").map(u => u.id);
                if (!recipients.includes(game.user.id)) recipients.push(game.user.id);

                await foundry.documents.ChatMessage.create({
                    content: messageContent,
                    speaker: { alias: "Store System" },
                    whisper: recipients
                });
            }

            app.render({ force: true });
        },
        /**
         * Programmatically broadcasts the store open request to one or all clients.
         * Optionally loads a named profile before broadcasting, so the correct store
         * is active by the time clients receive the open request.
         * Only the GM may call this; non-GM callers receive a warning and no-op.
         * @param {object} [options={}]
         * @param {string} [options.username] - Target a specific player by name.
         *   Omit to broadcast to all connected clients.
         * @param {string} [options.store] - Profile name to load before opening.
         *   Omit to keep the currently active profile.
         * @returns {Promise<void>}
         */
        Show: async (options = {}) => {
            if (!game.user.isGM) return ui.notifications.warn("Only GM can share store.");

            const { username, store } = options;

            // Load the named profile first so it is committed to world settings before
            // the openStoreRequest fires — clients render against the already-updated state.
            if (store !== undefined) {
                const app = getStoreInstance();
                await app.applyProfileByName(store);
            }

            let targetId = "all";
            if (username) {
                const targetUser = game.users.getName(username);
                if (!targetUser) return ui.notifications.error(`User "${username}" not found.`);
                if (!targetUser.active) ui.notifications.warn(`User "${username}" is currently offline.`);
                targetId = targetUser.id;
            }

            await game.settings.set(MODULE_ID, "openStoreRequest", {
                target: targetId,
                time: Date.now()
            });
        },
        EditTags: () => {
            if (!game.user.isGM) {
                return ui.notifications.warn("Only GMs can use the Item Tagger.");
            }
            new StoreItemTagger().render(true);
        },
        /**
         * Returns the list of all configured store profile names.
         * @returns {string[]}
         */
        GetProfiles: () => {
            const profiles = game.settings.get(MODULE_ID, "storeProfiles") || {};
            return [...new Set(["Default", ...Object.keys(SHOP_PRESETS), ...Object.keys(profiles)])];
        },
        /**
         * Restocks all limited-stock items for the active (or named) store profile (GM only).
         * @param {string} [profileName] - Optional profile name to switch to before restocking
         * @returns {Promise<void>}
         */
        Restock: async (profileName) => {
            if (!game.user.isGM) {
                ui.notifications.warn("Only GMs can restock the store.");
                return;
            }
            if (profileName !== undefined) {
                const app = getStoreInstance();
                await app.applyProfileByName(profileName);
            }
            await StockManager.resetAllStock();
            ui.notifications.info("Store stock has been restocked.");
        }
    };

    if (game.user.isGM) {
        const welcomeHidden = game.settings.get(MODULE_ID, "welcomeScreenShown");
        if (!welcomeHidden) {
            new StoreWelcome().render(true);
        }

        // Initialize stock data on Group / Party actor if needed
        StockManager.initializeStockData();
    }
});

Hooks.on("updateSetting", (setting) => {
    if (setting.key.startsWith(`${MODULE_ID}.`) && setting.key !== `${MODULE_ID}.openStoreRequest`) {
        if (storeInstance && storeInstance.rendered) {
            if (setting.key === `${MODULE_ID}.storeName`) {
                const newTitle = game.settings.get(MODULE_ID, "storeName");
                storeInstance.options.window.title = newTitle;
                if (storeInstance.window?.title) storeInstance.window.title.textContent = newTitle;
            }
            debouncedStoreRender();
        }
    }
});

Hooks.on("updateActor", async (actor, changes, options, userId) => {
    // Check if this is the configured Group / Party Actor (used for stock and negotiations)
    const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
    if (!partyActorId || actor.id !== partyActorId) return;

    const moduleFlags = foundry.utils.getProperty(changes, `flags.${MODULE_ID}`) || {};

    // --- Stock: refresh store UI when stock data changes ---
    const stockPrefix = "stock_";
    const stockChanged = Object.keys(moduleFlags).some(k => k.startsWith(stockPrefix))
        || Object.keys(changes).some(k => k.startsWith(`flags.${MODULE_ID}.${stockPrefix}`));
    if (stockChanged && storeInstance?.rendered) {
        console.log(`${MODULE_ID} | Stock updated, refreshing store UI`);
        debouncedStoreRender();
    }

    // --- Negotiations: react to flag changes ---
    const negChanged = Object.prototype.hasOwnProperty.call(moduleFlags, NEGOTIATION_FLAG_KEY)
        || Object.keys(changes).some(k => k === `flags.${MODULE_ID}.${NEGOTIATION_FLAG_KEY}`
            || k.startsWith(`flags.${MODULE_ID}.${NEGOTIATION_FLAG_KEY}.`));
    if (!negChanged) return;

    const fullFlag = actor.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY);

    // GM: auto-open GMNegotiationApp when a new negotiation starts.
    if (game.user.isGM && fullFlag?.active) {
        const existing = foundry.applications.instances.get("dnd5e-store-negotiation-gm");
        if (!existing) {
            const gmApp = new GMNegotiationApp();
            try {
                await gmApp.render(true);
            } catch (err) {
                console.error(`${MODULE_ID} | Failed to open GMNegotiationApp:`, err);
            }
        } else {
            existing.render();
            existing.bringToFront?.();
        }
    }

    // Player: execute buy/sell and clean up when the GM accepts.
    if (!game.user.isGM
        && fullFlag?.stage === NEGOTIATION_STAGES.ACCEPTED
        && fullFlag?.playerId === game.user.id
    ) {
        const userActor = game.user.character;
        const app = getStoreInstance();
        if (userActor && app) {
            if (fullFlag.type === "buy") {
                if (getCurrencyMode() !== "disabled" && getActorWealth(userActor) < fullFlag.agreedPrice) {
                    ui.notifications.error("You no longer have enough funds to cover this offer. Purchase cancelled.");
                } else {
                    await app._executePurchase({
                        itemUuid:  fullFlag.itemUuid,
                        itemName:  fullFlag.itemName,
                        price:     fullFlag.agreedPrice,
                        recipient: userActor,
                        payers:    [{ actor: userActor, amount: fullFlag.agreedPrice, name: userActor.name }]
                    });
                }
            } else if (fullFlag.itemSource === "party") {
                // Sell from the Group / Party Actor: delegated to the GM since players only
                // hold Observer access on it. Proceeds go to the party's own wealth.
                const vendorGoldEnabled = getCurrencyMode() !== "disabled"
                    && game.settings.get(MODULE_ID, "vendorGoldEnabled");

                if (vendorGoldEnabled && StockManager.getVendorReserve() < fullFlag.agreedPrice) {
                    ui.notifications.error(game.i18n.localize("DND5E_STORE.Notifications.MerchantNoGold"));
                } else if (fullFlag.itemId && partyActorId) {
                    const sellResult = await querySellFromParty(partyActorId, fullFlag.itemId, fullFlag.agreedPrice);
                    if (!sellResult.ok) {
                        ui.notifications.error("Could not complete the party sale. The item may already be gone.");
                    } else {
                        if (vendorGoldEnabled && fullFlag.agreedPrice > 0) {
                            await queryAdjustVendorReserve(-fullFlag.agreedPrice);
                        }
                        const stockEnabled = game.settings.get(MODULE_ID, "stockEnabled");
                        if (stockEnabled && fullFlag.itemUuid) {
                            await StockManager.incrementStock(fullFlag.itemUuid, 1);
                        }
                        Hooks.callAll(`${MODULE_ID}.sell`, {
                            actor,
                            itemName:     fullFlag.itemName,
                            quantity:     1,
                            totalPriceCp: fullFlag.agreedPrice,
                            source:       "party"
                        });
                    }
                }
            } else {
                // Sell: verify item still exists and merchant can pay before crediting the agreed price.
                const vendorGoldEnabled = getCurrencyMode() !== "disabled"
                    && game.settings.get(MODULE_ID, "vendorGoldEnabled");
                const itemToDelete = userActor.items.get(fullFlag.itemId);

                if (!itemToDelete) {
                    ui.notifications.error("Could not complete the sale. The item is no longer in your inventory.");
                } else if (vendorGoldEnabled && StockManager.getVendorReserve() < fullFlag.agreedPrice) {
                    ui.notifications.error(game.i18n.localize("DND5E_STORE.Notifications.MerchantNoGold"));
                } else {
                    await removeOneUnit(itemToDelete);

                    if (vendorGoldEnabled && fullFlag.agreedPrice > 0) {
                        await queryAdjustVendorReserve(-fullFlag.agreedPrice);
                    }

                    const stockEnabled = game.settings.get(MODULE_ID, "stockEnabled");
                    if (stockEnabled && fullFlag.itemUuid) {
                        await StockManager.incrementStock(fullFlag.itemUuid, 1);
                    }

                    await addGold(userActor, fullFlag.agreedPrice);

                    Hooks.callAll(`${MODULE_ID}.sell`, {
                        actor:        userActor,
                        itemName:     fullFlag.itemName,
                        quantity:     1,
                        totalPriceCp: fullFlag.agreedPrice,
                        source:       "personal"
                    });
                }
            }
        }

        // Clear the flag via query so the GM client performs the write.
        await queryCancelNegotiation();
    }
});

Hooks.on("preDeleteActor", (actor, options, userId) => {
    const partyActorId = game.settings.get(MODULE_ID, "partyActorId");

    if (!partyActorId || actor.id !== partyActorId) {
        return true;
    }

    DialogV2.prompt({
        window: {
            title: "Cannot Delete Group / Party Actor",
            icon: "fas fa-exclamation-triangle"
        },
        content: `
            <div style="text-align: center; padding: 20px;">
                <i class="fas fa-exclamation-triangle" style="font-size: 48px; color: #ff9800; margin-bottom: 15px;"></i>
                <h3 style="color: #ff9800; margin-bottom: 10px;">Protected Actor</h3>
                <p style="margin-bottom: 10px;">
                    The actor <strong>"${actor.name}"</strong> is currently configured as the <strong>Group / Party Actor</strong> in D&D 5e: Store.
                </p>
                <p style="color: #ccc; font-size: 0.9em; line-height: 1.4;">
                    To delete this actor, you must first:<br>
                    1. Open the Store Configuration<br>
                    2. Go to the "General" tab<br>
                    3. Set "Group / Party Actor" to "None"
                </p>
            </div>
        `,
        ok: {
            label: "I Understand",
            icon: "fas fa-check"
        }
    });

    return false;
});

Hooks.on("deleteActor", (actor, options, userId) => {
    const partyActorId = game.settings.get(MODULE_ID, "partyActorId");

    if (partyActorId && actor.id === partyActorId) {
        if (game.user.isGM) {
            game.settings.set(MODULE_ID, "partyActorId", "");
        }
        console.log(`${MODULE_ID} | Group / Party actor was deleted, configuration automatically cleared.`);
        ui.notifications.warn(`Group / Party Actor "${actor.name}" was deleted. Store configuration has been reset.`);
    }

    const vendorActorId = game.settings.get(MODULE_ID, "vendorActorId");
    if (vendorActorId && actor.id === vendorActorId && game.user.isGM) {
        game.settings.set(MODULE_ID, "vendorActorId", "");
    }
});

Hooks.on("renderTokenHUD", (hud, html, data) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    if (!root) return;

    const actor = hud?.object?.actor;
    if (!actor) return;

    const linkedProfile = actor.getFlag(MODULE_ID, "profileName");
    const vendorActorId = game.settings.get(MODULE_ID, "vendorActorId");
    const isLinkedVendor = Boolean(linkedProfile) || (Boolean(vendorActorId) && actor.id === vendorActorId);
    if (!isLinkedVendor) return;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "control-icon";
    btn.dataset.action = "open-store";
    btn.dataset.tooltip = linkedProfile ? `Open Store (${linkedProfile})` : "Open Store";
    btn.setAttribute("aria-label", btn.dataset.tooltip);
    btn.innerHTML = `<i class="fas fa-balance-scale"></i>`;
    btn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        globalThis.Store?.Open(linkedProfile ? { profile: linkedProfile } : {});
    });

    const column = root.querySelector(".col.right") || root.querySelector(".col.left") || root;
    column.appendChild(btn);
});

Hooks.on("getSceneControlButtons", (controls) => {
    const tokenControls = controls.tokens ?? (Array.isArray(controls) ? controls.find(c => c.name === "tokens") : null);
    if (!tokenControls?.tools) return;

    const openStoreTool = {
        name: "openStore",
        title: "D&D 5e: Open Store",
        icon: "fas fa-balance-scale",
        order: 100,
        button: true,
        visible: true,
        onChange: () => globalThis.Store?.Open()
    };

    const itemTaggerTool = {
        name: "storeItemTagger",
        title: "Store: Item Tagger",
        icon: "fas fa-tags",
        order: 101,
        button: true,
        visible: true,
        onChange: () => globalThis.Store?.EditTags()
    };

    if (Array.isArray(tokenControls.tools)) {
        tokenControls.tools.push(openStoreTool);
        if (game.user?.isGM) tokenControls.tools.push(itemTaggerTool);
    } else {
        tokenControls.tools.openStore = openStoreTool;
        if (game.user?.isGM) tokenControls.tools.storeItemTagger = itemTaggerTool;
    }
});