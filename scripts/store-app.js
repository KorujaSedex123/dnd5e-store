/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

import { StockManager } from "./stock-manager.js";
import { StoreConfig } from "./store-config.js";
import { StoreRandomizer } from "./store-randomizer.js";
import {
    MODULE_ID,
    STANDARD_CATEGORIES,
    CATEGORY_ITEM_TYPES,
    RARITY_KEYS,
    RARITY_CONFIG,
    DEFAULT_ALLOWED_RARITIES,
    SHOP_PRESETS,
    SELL_TAB,
    PARTY_SELL_TAB,
    NEGOTIATION_FLAG_KEY
} from "./store-constants.js";
import {
    CURRENCY_TO_CP,
    getCurrencyMode,
    getSingleCurrency,
    getDefaultCompendiumPacks,
    getValidItemTypes,
    classifyItemCategory,
    isArmorItem,
    getItemRarity,
    getBundleQuantity,
    itemPriceToCp,
    getUnitPriceCp,
    normalizePriceCp,
    getItemHeader,
    getSystemCurrency,
    formatPrice,
    formatInputPrice,
    parsePriceInput,
    getActorWealth,
    deductGold,
    addGold,
    addOrStackItem,
    removeUnits,
    isActorProficientWithItem,
    getProjectedEncumbrance,
    getChatWhisperRecipients,
    buildChatCard,
    getEpicTextColor,
    getEpicBgColor,
    showStoreDialog,
    getUnidentifiedDisplayData
} from "./store-utils.js";
import {
    getActorNegotiationScore,
    getRelationMultiplier,
    getCharismaMultiplier
} from "./vendor-pricing.js";
import {
    queryDepositToParty,
    queryWithdrawFromParty,
    querySellFromParty,
    queryStartNegotiation,
    queryCancelNegotiation,
    queryAdjustVendorReserve
} from "./socket.js";
import { PlayerNegotiationApp } from "./store-negotiation-player.js";
import { cleanDescriptionString } from "./item-display.js";
import {
    getWeaponSummary,
    getArmorSummary,
    getConsumableSummary,
    getMiscItemSummary,
    getItemRowBadges,
    getWeaponAbilityKeys,
    buildTooltipContent
} from "./item-stats.js";
import {
    isComparableCategory,
    getEquippedItem,
    buildComparisonData
} from "./item-comparison.js";
import { CompendiumCache, buildStoreCatalogIndex } from "./item-catalog.js";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

/**
 * Checks whether a document from a custom compendium belongs in `categoryKey`.
 * @param {Item} doc
 * @param {string} categoryKey
 * @returns {boolean}
 */
function _matchesCustomCategory(doc, categoryKey) {
    const expectedTypes = CATEGORY_ITEM_TYPES[categoryKey];
    if (expectedTypes && !expectedTypes.includes(doc.type)) return false;
    if (categoryKey === "Armor & Shields") return isArmorItem(doc);
    if ((categoryKey === "Gear & Tools" || categoryKey === "Magic & Loot") && isArmorItem(doc)) return false;
    return true;
}

/**
 * Main Store Application (Application V2)
 */
export class DnD5eStore extends HandlebarsApplicationMixin(ApplicationV2) {
    constructor(options) {
        super(options);
        this.searchQuery = "";
        // Non-GM players open directly on the sell tab (first tab in the list).
        // GMs do not have the sell tab, so they fall back to "weapons".
        this.activeTab = game.user.isGM ? "weapons" : "sell";
        /** @type {Object<string, boolean>} Per-user favorited items keyed by item name */
        this.favoritedItems = {};
        /** @type {boolean} Whether the favorites-only filter is active */
        this.showFavoritesOnly = false;
        /** @type {"name"|"price-asc"|"price-desc"|"rarity"} Active item sort order */
        this.sortBy = "name";
        /** @type {boolean} Quick filter: only items the player can personally afford */
        this.filterAffordable = false;
        /** @type {boolean} Quick filter: only items the player is proficient with (or N/A) */
        this.filterProficient = false;
        /** @type {boolean} Quick filter: only in-stock items */
        this.filterInStock = false;
        /** @type {boolean} Whether search scans across all visible store tabs */
        this.searchAllTabs = false;
        /** @type {Array<Object>} Session buyback buffer (personal sells, max 10 entries) */
        this.sessionBuyback = [];
        /** @type {Set<number>} Active tooltip timeout IDs cleared on render/close */
        this._tooltipTimers = new Set();
        /** @type {number|null} Debounce timer for cross-tab search re-renders */
        this._searchAllDebounce = null;
        /** @type {boolean} Whether to restore search input focus after a cross-tab search render */
        this._restoreSearchFocus = false;

        this.options.window.title = game.settings.get(MODULE_ID, "storeName");

        // Listen for actor item updates to refresh compare buttons
        this._onActorItemUpdate = (item, changes, _options, _userId) => {
            if (!game.user.character) return;
            if (item.parent?.id !== game.user.character.id) return;
            if (changes?.system?.equipped !== undefined) {
                this.render();
            }
        };
        Hooks.on("updateItem", this._onActorItemUpdate);
    }

    _onClose(options) {
        if (this._onActorItemUpdate) {
            Hooks.off("updateItem", this._onActorItemUpdate);
        }
        if (this._searchAllDebounce) {
            clearTimeout(this._searchAllDebounce);
            this._searchAllDebounce = null;
        }
        this._clearAllTooltips();
        super._onClose?.(options);
    }

    /**
     * Schedules a tracked tooltip timer so it is automatically cancelled on render/close.
     * @param {Function} fn
     * @param {number} delay
     * @returns {number}
     */
    _scheduleTooltipTimer(fn, delay) {
        const id = setTimeout(() => {
            this._tooltipTimers.delete(id);
            fn();
        }, delay);
        this._tooltipTimers.add(id);
        return id;
    }

    /**
     * Cancels a tracked tooltip timer.
     * @param {number|null} id
     */
    _cancelTooltipTimer(id) {
        if (id !== null && id !== undefined) {
            clearTimeout(id);
            this._tooltipTimers.delete(id);
        }
    }

    /**
     * Clears all pending tooltip timers and removes any active store tooltips from the DOM.
     */
    _clearAllTooltips() {
        for (const id of this._tooltipTimers) clearTimeout(id);
        this._tooltipTimers.clear();
        document.querySelectorAll(".dnd5e-store-tooltip, .vendor-info-tooltip, .dnd5e-comparison-tooltip")
            .forEach(el => el.remove());
    }

    static DEFAULT_OPTIONS = {
        id: "dnd5e-store",
        tag: "form",
        window: {
            title: "D&D 5e: Store",
            icon: "fas fa-balance-scale",
            resizable: true,
            controls: []
        },
        position: { width: 950, height: 700 },
        classes: ["dnd5e-store"],
        actions: {
            buyItem: DnD5eStore.prototype._onBuyItem,
            sellItem: DnD5eStore.prototype._onSellItem,
            sellPartyItem: DnD5eStore.prototype._onSellPartyItem,
            buybackItem: DnD5eStore.prototype._onBuybackItem,
            openConfig: DnD5eStore.prototype._onOpenConfig,
            openRandomizer: DnD5eStore.prototype._onOpenRandomizer,
            resetPrice: DnD5eStore.prototype._onResetPrice,
            toggleSale: DnD5eStore.prototype._onToggleSale,
            toggleHidden: DnD5eStore.prototype._onToggleHidden,
            toggleBlockSale: DnD5eStore.prototype._onToggleBlockSale,
            toggleBlockPurchase: DnD5eStore.prototype._onToggleBlockPurchase,
            toggleLock: DnD5eStore.prototype._onToggleLock,
            lockAllItems: DnD5eStore.prototype._onLockAllItems,
            unlockAllItems: DnD5eStore.prototype._onUnlockAllItems,
            markAllOnSale: DnD5eStore.prototype._onMarkAllOnSale,
            removeAllFromSale: DnD5eStore.prototype._onRemoveAllFromSale,
            showAllItems: DnD5eStore.prototype._onShowAllItems,
            hideAllItems: DnD5eStore.prototype._onHideAllItems,
            makeAllPurchasable: DnD5eStore.prototype._onMakeAllPurchasable,
            disableAllPurchase: DnD5eStore.prototype._onDisableAllPurchase,
            makeAllSellable: DnD5eStore.prototype._onMakeAllSellable,
            disableAllSale: DnD5eStore.prototype._onDisableAllSale,
            resetAllPrices: DnD5eStore.prototype._onResetAllPrices,
            showToAll: DnD5eStore.prototype._onShowToAll,
            showToPlayer: DnD5eStore.prototype._onShowToPlayer,
            savePreset: DnD5eStore.prototype._onSavePreset,
            loadPreset: DnD5eStore.prototype._onLoadPreset,
            deletePreset: DnD5eStore.prototype._onDeletePreset,
            transferFunds: DnD5eStore.prototype._onTransferFunds,
            toggleEpic: DnD5eStore.prototype._onToggleEpic,
            clearSearch: DnD5eStore.prototype._onClearSearch,
            toggleFavorite: DnD5eStore.prototype._onToggleFavorite,
            toggleFavoriteFilter: DnD5eStore.prototype._onToggleFavoriteFilter,
            toggleAffordableFilter: DnD5eStore.prototype._onToggleAffordableFilter,
            toggleProficientFilter: DnD5eStore.prototype._onToggleProficientFilter,
            toggleInStockFilter: DnD5eStore.prototype._onToggleInStockFilter,
            toggleSearchAll: DnD5eStore.prototype._onToggleSearchAll,
            negotiateItem: DnD5eStore.prototype._onNegotiateItem,
            cancelNegotiation: DnD5eStore.prototype._onCancelNegotiation
        }
    };

    static BASE_APPLICATION = foundry.applications.api.ApplicationV2;

    static PARTS = {
        main: {
            template: "modules/dnd5e-store/templates/store.hbs",
            scrollable: [".content"]
        }
    };

    /**
     * Determines the border color for chat messages based on settings.
     * @param {string} type - The type of action: 'buy', 'sell', 'party', 'transfer'
     * @returns {string} Hex color code
     */
    _getBorderColor(type) {
        const style = game.settings.get(MODULE_ID, "chatMessageStyle");
        const defaultColor = "#C9A060";
        if (style !== "colored") return defaultColor;

        switch (type) {
            case "buy": return "#c0392b";
            case "sell": return "#27ae60";
            case "party": return "#2980b9";
            case "transfer": return "#8e44ad";
            default: return defaultColor;
        }
    }

    /**
     * Sorts an array of store items in-place according to `this.sortBy`.
     * @param {Array<Object>} items
     * @returns {Array<Object>}
     */
    _sortItems(items) {
        switch (this.sortBy) {
            case "price-asc":
                return items.sort((a, b) => (a.price ?? a.sellPrice ?? 0) - (b.price ?? b.sellPrice ?? 0) || a.name.localeCompare(b.name));
            case "price-desc":
                return items.sort((a, b) => (b.price ?? b.sellPrice ?? 0) - (a.price ?? a.sellPrice ?? 0) || a.name.localeCompare(b.name));
            case "rarity":
                return items.sort((a, b) => ((RARITY_CONFIG[a.rarity]?.order ?? 0) - (RARITY_CONFIG[b.rarity]?.order ?? 0)) || a.name.localeCompare(b.name));
            case "name":
            default:
                return items.sort((a, b) => a.name.localeCompare(b.name));
        }
    }

    // --- Item Data Builder (shared between standard and custom tab) ---

    /**
     * Builds the template data object for a single store item.
     * All internal prices are integer copper pieces (cp).
     * @param {Object} doc - The item document
     * @param {Object} opts - Contextual options for building the item
     * @returns {Object} Item data for the template
     */
    _buildItemData(doc, opts) {
        const {
            basePrice, isOverridden, isGM, userActor, hasActor, userGold, partyGold,
            hasPartyActor, saleItems, saleDiscount, sellRatio, hiddenItems, blockedSaleItems,
            blockedPurchaseItems, lockedItems, epicItems, epicIcon, epicColor, epicLabel,
            epicEffect, bestCombatAbilities, favoritedItems = {},
            canCompare = false, hasEquippedItem = false, compareCategory = null,
            header = null,
            currencyMode = "all", singleCurrency = "gp",
            vendorCharismaEnabled = false, vendorCharismaModifier = 1.5, vendorCharismaSource = "cha"
        } = opts;

        const isHidden = hiddenItems[doc.name];
        const isSaleBlocked = blockedSaleItems[doc.name];
        const isPurchaseBlocked = blockedPurchaseItems[doc.name];
        let hasItem = false;
        if (hasActor && userActor.items) {
            hasItem = userActor.items.some(i => i.name === doc.name);
        }
        const canSell = hasItem && !isSaleBlocked;

        const isSale = saleItems[doc.name];
        let finalPrice = basePrice;
        if (isSale) {
            finalPrice = normalizePriceCp(basePrice * (1 - saleDiscount / 100), { rounding: "ceil" });
        }

        const sellPrice = normalizePriceCp(basePrice * sellRatio, { rounding: "floor" });

        // Vendor relationship modifier — applied after sale modifier, only for non-GM players
        const isGMUser = game.user.isGM;
        if (!isGMUser && hasActor && userActor) {
            const relationships = game.settings.get(MODULE_ID, "vendorRelationships") || {};
            const relationLevels = game.settings.get(MODULE_ID, "vendorRelationLevels") || {};
            const level = relationships[userActor.id] ?? 0;
            if (level !== 0) {
                const pct = parseInt(relationLevels[String(level)]) || 0;
                const multiplier = getRelationMultiplier(level, pct);
                finalPrice = normalizePriceCp(finalPrice * multiplier, { rounding: "ceil" });
            }
        }

        // Charisma / Persuasion modifier — applied after relationship modifier, non-GM players only
        if (!isGMUser && hasActor && userActor && vendorCharismaEnabled) {
            const negotiationScore = getActorNegotiationScore(userActor, vendorCharismaSource);
            if (negotiationScore !== 0 && vendorCharismaModifier > 0) {
                const charismaMultiplier = getCharismaMultiplier(negotiationScore, vendorCharismaModifier);
                const adjusted = normalizePriceCp(finalPrice * charismaMultiplier, { rounding: "ceil" });
                const minUnit = currencyMode === "single"
                    ? (CURRENCY_TO_CP[singleCurrency] ?? CURRENCY_TO_CP.gp)
                    : 1;
                finalPrice = basePrice > 0 ? Math.max(minUnit, adjusted) : adjusted;
            }
        }

        const isCurrencyDisabled = currencyMode === "disabled";
        const canAffordPersonal = isCurrencyDisabled || userGold >= finalPrice;
        const canBuyPersonal = hasActor && canAffordPersonal && !isPurchaseBlocked;
        const combinedWealth = partyGold + userGold;
        const canBuyParty = hasPartyActor && hasActor && (isCurrencyDisabled || combinedWealth >= finalPrice) && !isPurchaseBlocked;

        let itemSummary = "";
        if (doc.type === "weapon") itemSummary = getWeaponSummary(doc);
        else if (isArmorItem(doc)) itemSummary = getArmorSummary(doc);
        else if (doc.type === "consumable") itemSummary = getConsumableSummary(doc);
        else itemSummary = getMiscItemSummary(doc);

        const badges = getItemRowBadges(doc, !isGM ? userActor : null);

        let isRecommended = false;
        if (hasActor && !isGM && doc.type === "weapon" && bestCombatAbilities?.length > 0) {
            if (badges.isProficient !== false) {
                const weaponAbilities = getWeaponAbilityKeys(doc);
                if (weaponAbilities.some(ab => bestCombatAbilities.includes(ab))) {
                    isRecommended = true;
                }
            }
        }

        // Resolve masked display values for native D&D 5e unidentified items.
        const { name: displayName, img: displayImg } = getUnidentifiedDisplayData(doc);

        return {
            id: doc.id,
            uuid: doc.uuid,
            name: displayName,
            img: displayImg,
            price: finalPrice,
            originalPrice: basePrice,
            priceInputValue: formatInputPrice(basePrice),
            isSale,
            isHidden: isGM && isHidden,
            isSaleBlocked: isGM && isSaleBlocked,
            isPurchaseBlocked: isGM && isPurchaseBlocked,
            isLocked: isGM && lockedItems[doc.name],
            isOverridden,
            canBuyPersonal,
            canBuyParty,
            canSell,
            sellPrice,
            itemSummary,
            isRecommended,
            header,
            ...badges,
            canCompare,
            hasEquippedItem,
            compareCategory,
            isEpic: !!epicItems[doc.name],
            epicIcon, epicColor, epicLabel,
            epicTextColor: getEpicTextColor(epicColor),
            epicBgColor: epicItems[doc.name] ? getEpicBgColor(epicColor) : null,
            epicEffect,
            isFavorited: !isGM && !!favoritedItems[doc.name]
        };
    }

    /**
     * Builds the two lists displayed in the player's sell tab.
     * Prices stacks per individual unit using `unitBasePrice` / `getUnitPriceCp`.
     */
    async _buildSellTabItems({
        userActor, sellRatio, blockedSaleItems, priceOverrides, priceMod,
        useDefaultCompendiums, customCompendiums, customTabCompendiums
    }) {
        const catalogIndex = await buildStoreCatalogIndex({
            priceMod, priceOverrides, useDefaultCompendiums, customCompendiums, customTabCompendiums
        });
        const validTypes = getValidItemTypes();

        const sellItems = [];
        const unpricedItems = [];
        for (const playerItem of userActor.items) {
            const entry = catalogIndex.get(playerItem.name);

            if (!entry) {
                if (!validTypes.includes(playerItem.type)) continue;

                const isSaleBlocked = !!blockedSaleItems[playerItem.name];
                const { name: sellDisplayName, img: sellDisplayImg, maskedDescription: sellMaskedDesc } = getUnidentifiedDisplayData(playerItem);
                const rawUnitCp = getUnitPriceCp(playerItem);

                if (!rawUnitCp) {
                    unpricedItems.push({
                        name: sellDisplayName,
                        img: sellDisplayImg,
                        sellPrice: 0,
                        noPrice: true,
                        canSell: !isSaleBlocked,
                        isSaleBlocked,
                        catalogUuid: null,
                        description: sellMaskedDesc ?? cleanDescriptionString(playerItem.system?.description?.value ?? ""),
                        itemId: playerItem.id,
                        quantity: playerItem.system.quantity ?? 1
                    });
                    continue;
                }

                const basePrice = normalizePriceCp(Math.ceil(rawUnitCp * priceMod), { rounding: "ceil" });
                const sellPrice = normalizePriceCp(basePrice * sellRatio, { rounding: "floor" });

                sellItems.push({
                    name: sellDisplayName,
                    img: sellDisplayImg,
                    sellPrice,
                    canSell: !isSaleBlocked,
                    isSaleBlocked,
                    catalogUuid: null,
                    description: sellMaskedDesc ?? cleanDescriptionString(playerItem.system?.description?.value ?? ""),
                    itemId: playerItem.id,
                    quantity: playerItem.system.quantity ?? 1
                });
                continue;
            }

            const isSaleBlocked = !!blockedSaleItems[playerItem.name];
            const unitBasePrice = entry.unitBasePrice ?? entry.basePrice;
            const sellPrice = normalizePriceCp(unitBasePrice * sellRatio, { rounding: "floor" });
            const { isUnidentified: sellIsUnidentified, name: sellDisplayName, img: sellDisplayImg, maskedDescription: sellMaskedDesc } = getUnidentifiedDisplayData(playerItem);

            sellItems.push({
                name: sellDisplayName,
                img: sellIsUnidentified ? sellDisplayImg : (playerItem.img || entry.img),
                sellPrice,
                canSell: !isSaleBlocked,
                isSaleBlocked,
                catalogUuid: entry.uuid,
                description: sellMaskedDesc ?? (entry.description || ""),
                itemId: playerItem.id,
                quantity: playerItem.system.quantity ?? 1
            });
        }

        this._sortItems(sellItems);
        unpricedItems.sort((a, b) => a.name.localeCompare(b.name));
        return { items: sellItems, unpriced: unpricedItems };
    }

    /**
     * Builds the two lists displayed in the player's Party Inventory tab.
     */
    async _buildPartySellTabItems({
        partyActor, sellRatio, blockedSaleItems, priceOverrides, priceMod,
        useDefaultCompendiums, customCompendiums, customTabCompendiums
    }) {
        const catalogIndex = await buildStoreCatalogIndex({
            priceMod, priceOverrides, useDefaultCompendiums, customCompendiums, customTabCompendiums
        });
        const validTypes = getValidItemTypes();

        const sellItems = [];
        const unpricedItems = [];
        for (const partyItem of partyActor.items) {
            const entry = catalogIndex.get(partyItem.name);

            if (!entry) {
                if (!validTypes.includes(partyItem.type)) continue;

                const isSaleBlocked = !!blockedSaleItems[partyItem.name];
                const { name: sellDisplayName, img: sellDisplayImg, maskedDescription: sellMaskedDesc } = getUnidentifiedDisplayData(partyItem);
                const rawUnitCp = getUnitPriceCp(partyItem);

                if (!rawUnitCp) {
                    unpricedItems.push({
                        name: sellDisplayName,
                        img: sellDisplayImg,
                        sellPrice: 0,
                        noPrice: true,
                        canSell: !isSaleBlocked,
                        isSaleBlocked,
                        catalogUuid: null,
                        description: sellMaskedDesc ?? cleanDescriptionString(partyItem.system?.description?.value ?? ""),
                        itemId: partyItem.id,
                        quantity: partyItem.system.quantity ?? 1
                    });
                    continue;
                }

                const basePrice = normalizePriceCp(Math.ceil(rawUnitCp * priceMod), { rounding: "ceil" });
                const sellPrice = normalizePriceCp(basePrice * sellRatio, { rounding: "floor" });

                sellItems.push({
                    name: sellDisplayName,
                    img: sellDisplayImg,
                    sellPrice,
                    canSell: !isSaleBlocked,
                    isSaleBlocked,
                    catalogUuid: null,
                    description: sellMaskedDesc ?? cleanDescriptionString(partyItem.system?.description?.value ?? ""),
                    itemId: partyItem.id,
                    quantity: partyItem.system.quantity ?? 1
                });
                continue;
            }

            const isSaleBlocked = !!blockedSaleItems[partyItem.name];
            const unitBasePrice = entry.unitBasePrice ?? entry.basePrice;
            const sellPrice = normalizePriceCp(unitBasePrice * sellRatio, { rounding: "floor" });
            const { isUnidentified: sellIsUnidentified, name: sellDisplayName, img: sellDisplayImg, maskedDescription: sellMaskedDesc } = getUnidentifiedDisplayData(partyItem);

            sellItems.push({
                name: sellDisplayName,
                img: sellIsUnidentified ? sellDisplayImg : (partyItem.img || entry.img),
                sellPrice,
                canSell: !isSaleBlocked,
                isSaleBlocked,
                catalogUuid: entry.uuid,
                description: sellMaskedDesc ?? (entry.description || ""),
                itemId: partyItem.id,
                quantity: partyItem.system.quantity ?? 1
            });
        }

        this._sortItems(sellItems);
        unpricedItems.sort((a, b) => a.name.localeCompare(b.name));
        return { items: sellItems, unpriced: unpricedItems };
    }

    /**
     * Resolves stock display fields synchronously from a pre-fetched stock map.
     * @param {string} uuid
     * @param {boolean} stockEnabled
     * @param {boolean} showStockQuantity
     * @param {Object} stockMap
     * @returns {Object}
     */
    _getStockFields(uuid, stockEnabled, showStockQuantity, stockMap = {}) {
        if (!stockEnabled) {
            return { stockQuantity: null, stockStatus: "available", stockUnlimited: false, stockEnabled: false, showStockQty: showStockQuantity };
        }
        const itemStock = stockMap[StockManager.sanitizeKey(uuid)];
        const stockUnlimited = itemStock?.stockpile?.u === true;
        const qty = (!itemStock?.stockpile || stockUnlimited) ? null : (itemStock.stockpile.q ?? 0);
        let stockQuantity = null;
        let stockStatus = "available";
        if (qty !== null) {
            stockQuantity = qty;
            if (qty === 0) stockStatus = "out";
            else if (qty <= 5) stockStatus = "low";
        }
        return { stockQuantity, stockStatus, stockUnlimited, stockEnabled: true, showStockQty: showStockQuantity };
    }

    _extractHeaderTag(item) {
        return getItemHeader(item);
    }

    _separateHiddenGroup(groups, isGM) {
        if (!isGM || groups.length === 0) return groups;

        const hiddenGroup = { id: "hidden", label: '<i class="fas fa-eye-slash"></i> Hidden Items', isHiddenGroup: true, items: [] };
        for (const group of groups) {
            const hidden = group.items.filter(i => i.isHidden);
            if (hidden.length > 0) {
                group.items = group.items.filter(i => !i.isHidden);
                hiddenGroup.items.push(...hidden);
            }
        }
        const filtered = groups.filter(g => g.items.length > 0);
        if (hiddenGroup.items.length > 0) {
            this._sortItems(hiddenGroup.items);
            filtered.push(hiddenGroup);
        }
        return filtered.length > 0 ? filtered : [{ id: "all", label: "", items: [] }];
    }

    /**
     * Builds the item list for a single store category (custom-tab or standard category).
     * Shared by normal active-tab rendering and cross-tab search.
     */
    async _collectCategoryItems(cat, {
        isGM, userActor, hasActor, sharedOpts, priceMod, priceOverrides,
        hiddenItems, allowedRarities, customCompendiums, customTabCompendiums,
        useDefaultCompendiums, validTypes, stockEnabled, showStockQuantity, stockMap
    }) {
        const collected = [];

        if (cat.id === "custom-tab") {
            const seenNames = new Set();
            const validPackIds = customTabCompendiums.filter(p => p && p.trim() !== "");
            const customPackResults = await Promise.all(
                validPackIds.map(packId => CompendiumCache.getPackDocuments(packId))
            );

            for (const docs of customPackResults) {
                for (const doc of docs) {
                    if (!validTypes.includes(doc.type)) continue;
                    if (seenNames.has(doc.name)) continue;
                    seenNames.add(doc.name);

                    if (hiddenItems[doc.name] && !isGM) continue;

                    // Consistently apply priceMod to Custom Tab buy prices (matching sell catalog)
                    const cleanBasePrice = normalizePriceCp(Math.ceil(itemPriceToCp(doc) * priceMod), { rounding: "ceil" });
                    let basePrice = cleanBasePrice;
                    let isOverridden = false;

                    if (priceOverrides.hasOwnProperty(doc.name)) {
                        basePrice = priceOverrides[doc.name];
                        isOverridden = (basePrice !== cleanBasePrice);
                    }

                    const header = this._extractHeaderTag(doc);

                    let canCompare = false;
                    let hasEquippedItem = false;
                    let compareCategory = null;
                    if (!isGM && hasActor) {
                        if (doc.type === "weapon") {
                            compareCategory = "weapons";
                            canCompare = true;
                            hasEquippedItem = !!getEquippedItem(userActor, compareCategory, doc);
                        } else if (isArmorItem(doc)) {
                            compareCategory = "armor";
                            canCompare = true;
                            hasEquippedItem = !!getEquippedItem(userActor, compareCategory, doc);
                        }
                    }

                    const stockFields = this._getStockFields(doc.uuid, stockEnabled, showStockQuantity, stockMap);
                    const itemData = this._buildItemData(doc, {
                        ...sharedOpts, basePrice, isOverridden, header,
                        canCompare, hasEquippedItem, compareCategory
                    });

                    const { maskedDescription: customTabMaskedDesc } = getUnidentifiedDisplayData(doc);
                    if (customTabMaskedDesc !== null) {
                        itemData.description = cleanDescriptionString(customTabMaskedDesc);
                    } else {
                        const rawDesc = String(
                            foundry.utils.getProperty(doc, "system.description.value")
                            || foundry.utils.getProperty(doc, "system.description")
                            || ""
                        );
                        itemData.description = buildTooltipContent(doc, cleanDescriptionString(rawDesc));
                    }
                    Object.assign(itemData, stockFields);
                    collected.push(itemData);
                }
            }
            return collected;
        }

        // Standard category
        const packsToScan = [];
        if (useDefaultCompendiums) {
            for (const id of [...new Set(getDefaultCompendiumPacks())]) {
                packsToScan.push({ id, isDefault: true });
            }
        }
        customCompendiums.forEach(custom => {
            if (custom.category === cat.key && custom.pack) {
                packsToScan.push({ id: custom.pack, isDefault: false });
            }
        });

        const catConfig = allowedRarities[cat.key]
            ? { ...DEFAULT_ALLOWED_RARITIES, ...allowedRarities[cat.key] }
            : DEFAULT_ALLOWED_RARITIES;

        const packResults = await Promise.all(
            packsToScan.map(async (packInfo) => {
                const docs = await CompendiumCache.getPackDocuments(packInfo.id);
                return { packInfo, docs };
            })
        );

        const seenNames = new Set();

        for (const { packInfo, docs } of packResults) {
            for (const doc of docs) {
                if (packInfo.isDefault) {
                    if (!validTypes.includes(doc.type)) continue;
                    if (classifyItemCategory(doc) !== cat.key) continue;
                } else {
                    if (!_matchesCustomCategory(doc, cat.key)) continue;
                }

                if (seenNames.has(doc.name)) continue;
                seenNames.add(doc.name);

                if (hiddenItems[doc.name] && !isGM) continue;

                const rarity = getItemRarity(doc);
                if (!catConfig[rarity]) continue;

                const rawCp = itemPriceToCp(doc);
                const cleanBasePrice = normalizePriceCp(Math.ceil(rawCp * priceMod), { rounding: "ceil" });
                let basePrice = cleanBasePrice;
                let isOverridden = false;

                if (priceOverrides.hasOwnProperty(doc.name)) {
                    basePrice = priceOverrides[doc.name];
                    isOverridden = (basePrice !== cleanBasePrice);
                }

                const header = this._extractHeaderTag(doc);
                const canCompare = !isGM && hasActor && isComparableCategory(cat.id);
                const hasEquippedItem = canCompare && !!getEquippedItem(userActor, cat.id, doc);

                const stockFields = this._getStockFields(doc.uuid, stockEnabled, showStockQuantity, stockMap);
                const itemData = this._buildItemData(doc, {
                    ...sharedOpts, basePrice, isOverridden, header,
                    canCompare, hasEquippedItem, compareCategory: canCompare ? cat.id : null
                });

                const { maskedDescription: stdMaskedDesc } = getUnidentifiedDisplayData(doc);
                if (stdMaskedDesc !== null) {
                    itemData.description = cleanDescriptionString(stdMaskedDesc);
                } else {
                    const rawDesc = String(doc.system?.description?.value ?? doc.system?.description ?? "");
                    itemData.description = buildTooltipContent(doc, cleanDescriptionString(rawDesc));
                }
                Object.assign(itemData, stockFields);
                collected.push(itemData);
            }
        }

        return collected;
    }

    // --- _prepareContext ---

    async _prepareContext(options) {
        this.options.window.title = game.settings.get(MODULE_ID, "storeName");

        const userActor = game.user.character;
        const isGM = game.user.isGM;

        if (!isGM) {
            this.favoritedItems = game.user.getFlag(MODULE_ID, "favorites") ?? {};
        }

        const hasActor = !!userActor;

        const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
        const partyActor = partyActorId ? game.actors.get(partyActorId) : null;
        const hasPartyActor = !!partyActor;
        const hasPartyActorOwnership = hasPartyActor && partyActor.isOwner;

        const currencyMode = getCurrencyMode();
        const singleCurrency = getSingleCurrency();
        const userGold = userActor ? getActorWealth(userActor) : 0;
        const partyGold = partyActor ? getActorWealth(partyActor) : 0;

        const vendorGoldEnabled = game.settings.get(MODULE_ID, "vendorGoldEnabled") ?? false;
        const vendorGoldReserve = StockManager.getVendorReserve();

        const storeProfiles = game.settings.get(MODULE_ID, "storeProfiles") || { "Default": {} };
        const currentProfile = game.settings.get(MODULE_ID, "currentProfile") || "Default";
        const presetSet = new Set(["Default", ...Object.keys(SHOP_PRESETS), ...Object.keys(storeProfiles)]);
        const profileKeys = [...presetSet];

        // Compute best combat abilities (STR / DEX) for weapon recommendation crown
        let bestCombatAbilities = [];
        if (hasActor && !isGM) {
            const combatAbilities = ["str", "dex"];
            let maxMod = -Infinity;
            for (const ab of combatAbilities) {
                const mod = userActor.system?.abilities?.[ab]?.mod ?? 0;
                if (mod > maxMod) maxMod = mod;
            }
            if (maxMod > -Infinity) {
                bestCombatAbilities = combatAbilities.filter(ab => (userActor.system?.abilities?.[ab]?.mod ?? 0) === maxMod);
            }
        }

        const context = {
            isGM,
            hasActor,
            actorName: userActor ? userActor.name : "None",
            hasPartyActor,
            userGold,
            partyGold,
            vendorGoldEnabled,
            vendorGoldReserve,
            currencyMode,
            isCurrencyDisabled: currencyMode === "disabled",
            tabs: {},
            categories: [],
            searchQuery: this.searchQuery,
            activeTab: this.activeTab,
            presets: profileKeys,
            currentProfile,
            epicIcon: game.settings.get(MODULE_ID, "epicIcon"),
            showFavoritesOnly: this.showFavoritesOnly,
            sortBy: this.sortBy,
            filterAffordable: this.filterAffordable,
            filterProficient: this.filterProficient,
            filterInStock: this.filterInStock,
            searchAllTabs: this.searchAllTabs,
            sessionBuyback: this.sessionBuyback
        };

        // Vendor identity for player header
        const vendorName    = game.settings.get(MODULE_ID, "vendorName") ?? "";
        const vendorImage   = game.settings.get(MODULE_ID, "vendorImage") ?? "";
        const vendorDescRaw = game.settings.get(MODULE_ID, "vendorDescription") ?? "";

        let vendorRelationLabel = "";
        let vendorRelationColor = "#95a5a6";
        if (!isGM && userActor) {
            const relationships = game.settings.get(MODULE_ID, "vendorRelationships") || {};
            const level = relationships[userActor.id] ?? 0;
            const RELATION_DISPLAY = {
                "-2": { label: "Hostile",     emoji: "\u{1F621}", color: "#e74c3c" },
                "-1": { label: "Distrustful", emoji: "\u{1F612}", color: "#e67e22" },
                "0":  { label: "Neutral",     emoji: "\u{1F610}", color: "#95a5a6" },
                "1":  { label: "Friendly",    emoji: "\u{1F60A}", color: "#27ae60" },
                "2":  { label: "Allied",      emoji: "\u{1F91D}", color: "#2980b9" }
            };
            const rel = RELATION_DISPLAY[String(level)] ?? RELATION_DISPLAY["0"];
            vendorRelationLabel = `${rel.emoji} ${rel.label}`;
            vendorRelationColor = rel.color;
        }

        const vendorDescriptionAttr = (vendorDescRaw || "").replace(/"/g, "&quot;");

        Object.assign(context, {
            vendorName,
            vendorImage,
            vendorDescription: vendorDescRaw,
            vendorDescriptionAttr,
            vendorRelationLabel,
            vendorRelationColor,
            hasVendorIdentity: !!vendorName
        });

        // Load all needed settings once
        const priceMod = game.settings.get(MODULE_ID, "priceModifier") / 100;
        const sellRatio = game.settings.get(MODULE_ID, "sellRatio") || 0.5;
        const allowedRarities = game.settings.get(MODULE_ID, "allowedRarities") || {};
        const hiddenCategories = game.settings.get(MODULE_ID, "hiddenCategories") || {};
        const customCompendiums = game.settings.get(MODULE_ID, "customCompendiums") || [];
        const priceOverrides = game.settings.get(MODULE_ID, "priceOverrides") || {};
        const saleDiscount = game.settings.get(MODULE_ID, "saleDiscount") || 10;
        const saleItems = game.settings.get(MODULE_ID, "saleItems") || {};
        const hiddenItems = game.settings.get(MODULE_ID, "hiddenItems") || {};
        const blockedSaleItems = game.settings.get(MODULE_ID, "blockedSaleItems") || {};
        const blockedPurchaseItems = game.settings.get(MODULE_ID, "blockedPurchaseItems") || {};
        const lockedItems = game.settings.get(MODULE_ID, "lockedItems") || {};
        const epicItems = game.settings.get(MODULE_ID, "epicItems") || {};
        const epicIcon = game.settings.get(MODULE_ID, "epicIcon");
        const epicColor = game.settings.get(MODULE_ID, "epicColor");
        const epicLabel = game.settings.get(MODULE_ID, "epicLabel");
        const epicEffect = game.settings.get(MODULE_ID, "epicEffect");

        const vendorCharismaEnabled = game.settings.get(MODULE_ID, "vendorCharismaEnabled") ?? false;
        const vendorCharismaModifier = game.settings.get(MODULE_ID, "vendorCharismaModifier") ?? 1.5;
        const vendorCharismaSource = game.settings.get(MODULE_ID, "vendorCharismaSource") || "cha";

        const stockEnabled = game.settings.get(MODULE_ID, "stockEnabled") && !!partyActor;
        const showStockQuantity = game.settings.get(MODULE_ID, "showStockQuantity");
        const stockMap = stockEnabled ? StockManager.getStockMap() : {};

        const negotiationsEnabled = game.settings.get(MODULE_ID, "negotiationsEnabled") && !!partyActor;
        const negotiation = partyActor?.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY) ?? null;
        Object.assign(context, {
            negotiationsEnabled,
            negotiationActive: isGM && !!(negotiation?.active)
        });

        const sharedOpts = {
            isGM, userActor, hasActor, userGold, partyGold, hasPartyActor,
            saleItems, saleDiscount, sellRatio, hiddenItems, blockedSaleItems,
            blockedPurchaseItems, lockedItems, epicItems, epicIcon, epicColor,
            epicLabel, epicEffect, bestCombatAbilities,
            favoritedItems: this.favoritedItems,
            currencyMode, singleCurrency,
            vendorCharismaEnabled, vendorCharismaModifier, vendorCharismaSource
        };

        let categories = foundry.utils.deepClone(STANDARD_CATEGORIES);

        const customTabCompendiums = game.settings.get(MODULE_ID, "customTabCompendiums") || [];
        const customTabName = game.settings.get(MODULE_ID, "customTabName");
        const customTabRarityGroup = game.settings.get(MODULE_ID, "customTabRarityGroup");
        const useDefaultCompendiums = game.settings.get(MODULE_ID, "useDefaultCompendiums");
        const validTypes = getValidItemTypes();

        const hasCustomTab = customTabCompendiums.some(p => p && p.trim() !== "");
        if (hasCustomTab) {
            categories.push({ id: "custom-tab", label: customTabName || "General", key: "CustomTab" });
        }

        categories = categories.filter(c => !hiddenCategories[c.key]);

        const leadingTabs = [];
        if (!isGM && hasActor) leadingTabs.push({ ...SELL_TAB });
        if (!isGM && hasPartyActorOwnership) leadingTabs.push({ ...PARTY_SELL_TAB });
        categories.unshift(...leadingTabs);

        context.categories = categories;
        context.sellItems = [];
        context.sellItemsUnpriced = [];
        context.partySellItems = [];
        context.partySellItemsUnpriced = [];

        if (categories.length > 0) {
            const currentTabExists = categories.find(c => c.id === this.activeTab);
            if (!currentTabExists) {
                this.activeTab = categories[0].id;
                context.activeTab = this.activeTab;
            }
        }

        const collectArgs = {
            isGM, userActor, hasActor, sharedOpts, priceMod, priceOverrides,
            hiddenItems, allowedRarities, customCompendiums, customTabCompendiums,
            useDefaultCompendiums, validTypes, stockEnabled, showStockQuantity, stockMap
        };

        // Cross-tab search mode for shop tabs
        const trimmedQuery = this.searchQuery.trim().toLowerCase();
        const isCrossTabSearchActive = this.searchAllTabs
            && trimmedQuery.length > 0
            && this.activeTab !== "sell"
            && this.activeTab !== "party-sell";

        for (const cat of categories) {
            if (cat.id !== this.activeTab) {
                context.tabs[cat.id] = [];
                continue;
            }

            if (cat.id === "sell") {
                const { items: sellItems, unpriced: sellItemsUnpriced } = await this._buildSellTabItems({
                    userActor, sellRatio, blockedSaleItems, priceOverrides,
                    priceMod, useDefaultCompendiums, customCompendiums, customTabCompendiums
                });
                context.sellItems = sellItems;
                context.sellItemsUnpriced = sellItemsUnpriced;
                context.tabs["sell"] = [];
                continue;
            }

            if (cat.id === "party-sell") {
                const { items: partySellItems, unpriced: partySellItemsUnpriced } = await this._buildPartySellTabItems({
                    partyActor, sellRatio, blockedSaleItems, priceOverrides,
                    priceMod, useDefaultCompendiums, customCompendiums, customTabCompendiums
                });
                context.partySellItems = partySellItems;
                context.partySellItemsUnpriced = partySellItemsUnpriced;
                context.tabs["party-sell"] = [];
                continue;
            }

            if (isCrossTabSearchActive) {
                const shopCategories = categories.filter(c => c.id !== "sell" && c.id !== "party-sell");
                const allGroups = [];
                const seenAcross = new Set();

                for (const shopCat of shopCategories) {
                    const items = await this._collectCategoryItems(shopCat, collectArgs);
                    const matching = items.filter(i => {
                        if (!i.name.toLowerCase().includes(trimmedQuery)) return false;
                        if (seenAcross.has(i.uuid)) return false;
                        seenAcross.add(i.uuid);
                        return true;
                    });
                    if (matching.length > 0) {
                        this._sortItems(matching);
                        allGroups.push({
                            id: `search-${shopCat.id}`,
                            label: `${shopCat.label}`,
                            items: matching
                        });
                    }
                }

                context.tabs[cat.id] = isGM
                    ? this._separateHiddenGroup(allGroups, true)
                    : allGroups;
                continue;
            }

            const items = await this._collectCategoryItems(cat, collectArgs);

            if (cat.id === "custom-tab") {
                const groups = this._groupCustomItems(items, customTabRarityGroup);
                context.tabs[cat.id] = isGM
                    ? this._separateHiddenGroup(groups, true)
                    : (groups.length > 0 ? groups : [{ id: "all", label: "", items: [] }]);
                continue;
            }

            // Standard category rarity + header grouping
            const rarityGroups = {};
            for (const r of RARITY_KEYS) {
                rarityGroups[r] = { id: r, label: RARITY_CONFIG[r].label, order: RARITY_CONFIG[r].order, items: [] };
            }
            for (const itemData of items) {
                const r = itemData.rarity || "mundane";
                if (rarityGroups[r]) rarityGroups[r].items.push(itemData);
            }

            const groupMap = {};
            for (const r of RARITY_KEYS) {
                const rItems = rarityGroups[r].items;
                if (rItems.length === 0) continue;

                const rarityLabel = RARITY_CONFIG[r].label;
                const order = RARITY_CONFIG[r].order;
                const hasHeaders = rItems.some(i => i.header);

                if (!hasHeaders) {
                    this._sortItems(rItems);
                    groupMap[`rarity-${r}`] = { id: `rarity-${r}`, label: rarityLabel, order, items: rItems };
                } else {
                    const noHeaderItems = [];
                    const headerGroups = {};
                    for (const item of rItems) {
                        if (item.header) {
                            if (!headerGroups[item.header]) headerGroups[item.header] = [];
                            headerGroups[item.header].push(item);
                        } else {
                            noHeaderItems.push(item);
                        }
                    }
                    if (noHeaderItems.length > 0) {
                        this._sortItems(noHeaderItems);
                        groupMap[`rarity-${r}`] = { id: `rarity-${r}`, label: rarityLabel, order, items: noHeaderItems };
                    }
                    Object.keys(headerGroups).sort().forEach(header => {
                        const key = `rarity-${r}-${header}`;
                        this._sortItems(headerGroups[header]);
                        groupMap[key] = { id: key, label: `${rarityLabel} - ${header}`, order, items: headerGroups[header] };
                    });
                }
            }

            const standardGroups = Object.values(groupMap)
                .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));

            context.tabs[cat.id] = isGM ? this._separateHiddenGroup(standardGroups, true) : standardGroups;
        }

        return context;
    }

    /**
     * Groups custom tab items into rarity/header groups.
     * @param {Array} items
     * @param {boolean} useRarityGrouping
     * @returns {Array}
     */
    _groupCustomItems(items, useRarityGrouping) {
        const groups = [];

        if (useRarityGrouping) {
            const rarityGroupMap = {};
            const noHeaderNoRarityItems = [];

            for (const item of items) {
                const r = item.rarity || "mundane";
                const cfg = RARITY_CONFIG[r];
                if (cfg) {
                    const suffix = item.header ? ` - ${item.header}` : "";
                    const groupKey = `rarity-${r}${suffix}`;
                    const groupLabel = `${cfg.label}${suffix}`;
                    if (!rarityGroupMap[groupKey]) {
                        rarityGroupMap[groupKey] = { id: groupKey, label: groupLabel, order: cfg.order, items: [] };
                    }
                    rarityGroupMap[groupKey].items.push(item);
                } else {
                    noHeaderNoRarityItems.push(item);
                }
            }

            Object.values(rarityGroupMap)
                .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
                .forEach(group => {
                    this._sortItems(group.items);
                    groups.push(group);
                });

            if (noHeaderNoRarityItems.length > 0) {
                this._sortItems(noHeaderNoRarityItems);
                groups.push({ id: "no-header", label: groups.length > 0 ? "Other" : "", items: noHeaderNoRarityItems });
            }
        } else {
            const headerGroups = {};
            const noHeaderItems = [];
            for (const item of items) {
                if (item.header) {
                    if (!headerGroups[item.header]) headerGroups[item.header] = [];
                    headerGroups[item.header].push(item);
                } else {
                    noHeaderItems.push(item);
                }
            }
            if (noHeaderItems.length > 0) {
                this._sortItems(noHeaderItems);
                groups.push({ id: "no-header", label: Object.keys(headerGroups).length > 0 ? "Other" : "", items: noHeaderItems });
            }
            Object.keys(headerGroups).sort().forEach(header => {
                this._sortItems(headerGroups[header]);
                groups.push({ id: header, label: header, items: headerGroups[header] });
            });
        }

        return groups;
    }

    // --- _onRender ---

    _onRender(context, options) {
        this._clearAllTooltips();
        super._onRender(context, options);
        const html = this.element;

        // AppV2: `this.window.title` is the <h1 class="window-title"> element
        if (this.window?.title) {
            this.window.title.textContent = this.options.window.title;
        }

        this._setupSearchInputs(html);
        this._setupSortSelects(html);
        this._setupSliders(html);
        this._setupPriceInputs(html);
        this._setupStockInputs(html);
        this._setupItemImages(html);
        this._setupDescriptionTooltips(html);
        this._setupComparisonTooltips(html);
        this._setupVendorTooltip(html);
        this._setupTabSwitching(html);

        if (this._restoreSearchFocus) {
            this._restoreSearchFocus = false;
            const activeSearch = html.querySelector(`.tab[data-tab="${this.activeTab}"] .store-search`);
            if (activeSearch) {
                activeSearch.focus();
                const len = activeSearch.value.length;
                activeSearch.setSelectionRange?.(len, len);
            }
        }
    }

    _setupSearchInputs(html) {
        const searchInputs = html.querySelectorAll(".store-search");
        searchInputs.forEach(searchInput => {
            searchInput.value = this.searchQuery;
            const tabContent = searchInput.closest(".tab");
            if (tabContent) this._applyRowFilters(tabContent);
            searchInput.addEventListener("input", (e) => {
                this.searchQuery = e.target.value;
                const tab = e.target.closest(".tab");
                if (this.searchAllTabs && this.activeTab !== "sell" && this.activeTab !== "party-sell") {
                    if (this._searchAllDebounce) clearTimeout(this._searchAllDebounce);
                    this._searchAllDebounce = setTimeout(() => {
                        this._searchAllDebounce = null;
                        this._restoreSearchFocus = true;
                        this.render();
                    }, 200);
                } else if (tab) {
                    this._applyRowFilters(tab);
                }
            });
        });
    }

    _setupSortSelects(html) {
        const sortSelects = html.querySelectorAll(".store-sort-select");
        sortSelects.forEach(select => {
            select.value = this.sortBy;
            select.addEventListener("change", (e) => {
                this.sortBy = e.target.value || "name";
                this.render();
            });
        });
    }

    _setupSliders(html) {
        const sliders = html.querySelectorAll("input[type='range']");
        sliders.forEach(range => {
            const display = range.nextElementSibling;
            if (display && display.classList.contains("range-value")) {
                range.addEventListener("input", (e) => { display.innerText = `${e.target.value}%`; });
            }
        });
    }

    _setupPriceInputs(html) {
        const priceInputs = html.querySelectorAll(".gm-price-input");
        priceInputs.forEach(input => {
            input.dataset.prevValue = input.value;
            input.addEventListener("focus", () => { input.dataset.prevValue = input.value; });
            input.addEventListener("change", this._onPriceOverrideChange.bind(this));
        });
    }

    _setupStockInputs(html) {
        const stockInputs = html.querySelectorAll(".gm-stock-input");
        stockInputs.forEach(input => {
            input.addEventListener("change", async (e) => {
                const itemUuid = e.target.dataset.uuid;
                const value = e.target.value.trim();
                if (value === "" || value === "\u221E") {
                    await StockManager.setStock(itemUuid, 0, true);
                } else {
                    const qty = parseInt(value);
                    if (!isNaN(qty) && qty >= 0) await StockManager.setStock(itemUuid, qty, false);
                }
            });
        });
    }

    _setupItemImages(html) {
        const itemImages = html.querySelectorAll(".item-image");
        itemImages.forEach(img => {
            img.addEventListener("click", async (e) => {
                const uuid = e.currentTarget.dataset.uuid;
                if (!uuid) return;
                const doc = await fromUuid(uuid);
                if (doc && doc.sheet) doc.sheet.render(true);
            });
        });
    }

    _setupDescriptionTooltips(html) {
        const itemNames = html.querySelectorAll(".store-item-name[data-item-desc]");
        let tooltipTimeout = null;

        itemNames.forEach(nameEl => {
            nameEl.addEventListener("mouseenter", (e) => {
                const text = e.currentTarget.dataset.itemDesc;
                if (!text) return;
                const target = e.currentTarget;
                this._cancelTooltipTimer(tooltipTimeout);

                tooltipTimeout = this._scheduleTooltipTimer(async () => {
                    document.querySelectorAll(".dnd5e-store-tooltip").forEach(t => t.remove());

                    let resolvedText = text;
                    const uuidPattern = /@UUID\[([^\]]+)\](?:\{([^}]+)\})?/g;
                    const matches = [...text.matchAll(uuidPattern)];
                    for (const match of matches) {
                        const [full, uuid, label] = match;
                        if (label) {
                            resolvedText = resolvedText.replace(full, label);
                        } else {
                            try {
                                const doc = await fromUuid(uuid);
                                resolvedText = resolvedText.replace(full, doc?.name ?? uuid);
                            } catch {
                                resolvedText = resolvedText.replace(full, uuid);
                            }
                        }
                    }

                    if (!target.isConnected) return;

                    const tooltip = document.createElement("div");
                    tooltip.className = "dnd5e-store-tooltip";
                    const sanitized = resolvedText.replace(/<(?!\/?(?:p|br|b|i|em|strong|ul|ol|li|span|hr)\b)[^>]*>/gi, "");
                    tooltip.innerHTML = sanitized;
                    document.body.appendChild(tooltip);

                    const rect = target.getBoundingClientRect();
                    tooltip.style.left = `${rect.left}px`;
                    tooltip.style.top = `${rect.bottom + 8}px`;

                    const tooltipRect = tooltip.getBoundingClientRect();
                    if (tooltipRect.right > window.innerWidth - 10) tooltip.style.left = `${window.innerWidth - tooltipRect.width - 10}px`;
                    if (tooltipRect.bottom > window.innerHeight - 10) tooltip.style.top = `${rect.top - tooltipRect.height - 8}px`;
                }, 600);
            });

            nameEl.addEventListener("mouseleave", () => {
                this._cancelTooltipTimer(tooltipTimeout);
                tooltipTimeout = null;
                document.querySelectorAll(".dnd5e-store-tooltip").forEach(t => t.remove());
            });
        });
    }

    _setupVendorTooltip(html) {
        const trigger = html.querySelector(".vendor-info-trigger");
        if (!trigger) return;

        let tooltipEl = null;
        let showTimeout = null;

        trigger.addEventListener("mouseenter", () => {
            this._cancelTooltipTimer(showTimeout);
            showTimeout = this._scheduleTooltipTimer(async () => {
                document.querySelectorAll(".vendor-info-tooltip").forEach(t => t.remove());

                const templateData = {
                    vendorName:          trigger.dataset.vendorName     ?? "",
                    vendorImage:         trigger.dataset.vendorImage    ?? "",
                    vendorDescription:   trigger.dataset.vendorDesc     ?? "",
                    vendorRelationLabel: trigger.dataset.vendorRelation ?? "",
                    vendorRelationColor: trigger.dataset.vendorRelationColor ?? "#95a5a6"
                };

                const templatePath = "modules/dnd5e-store/templates/partials/vendor-tooltip.hbs";
                const tooltipHtml = await foundry.applications.handlebars.renderTemplate(templatePath, templateData);

                if (!trigger.isConnected) return;

                const container = document.createElement("div");
                container.innerHTML = tooltipHtml;
                tooltipEl = container.firstElementChild;
                document.body.appendChild(tooltipEl);

                const rect    = trigger.getBoundingClientRect();
                const tipRect = tooltipEl.getBoundingClientRect();
                let top  = rect.top - tipRect.height - 10;
                if (top < 10) top = rect.bottom + 10;
                let left = rect.left + (rect.width / 2) - (tipRect.width / 2);
                if (left < 10) left = 10;
                if (left + tipRect.width > window.innerWidth - 10) left = window.innerWidth - tipRect.width - 10;

                tooltipEl.style.position = "fixed";
                tooltipEl.style.left     = `${left}px`;
                tooltipEl.style.top      = `${top}px`;
                tooltipEl.style.zIndex   = "10000";
            }, 400);
        });

        trigger.addEventListener("mouseleave", () => {
            this._cancelTooltipTimer(showTimeout);
            showTimeout = null;
            if (tooltipEl) { tooltipEl.remove(); tooltipEl = null; }
        });
    }

    _setupComparisonTooltips(html) {
        const compareBtns = html.querySelectorAll(".compare-btn");
        let compareTooltipTimeout = null;
        let compareTooltipRemoveTimeout = null;

        compareBtns.forEach(btn => {
            btn.addEventListener("mouseenter", async (e) => {
                const target = e.currentTarget;
                const itemUuid = target.dataset.itemUuid;
                const category = target.dataset.category;
                const actor = game.user.character;
                if (!actor) return;

                this._cancelTooltipTimer(compareTooltipTimeout);
                this._cancelTooltipTimer(compareTooltipRemoveTimeout);

                compareTooltipTimeout = this._scheduleTooltipTimer(async () => {
                    document.querySelectorAll(".dnd5e-comparison-tooltip").forEach(t => t.remove());

                    const comparisonData = await buildComparisonData(itemUuid, category, actor);
                    if (!comparisonData || !target.isConnected) return;

                    const templatePath = "modules/dnd5e-store/templates/item-comparison.hbs";
                    const tooltipHtml = await foundry.applications.handlebars.renderTemplate(templatePath, comparisonData);

                    if (!target.isConnected) return;

                    const tooltipContainer = document.createElement("div");
                    tooltipContainer.innerHTML = tooltipHtml;
                    const tooltip = tooltipContainer.firstElementChild;
                    document.body.appendChild(tooltip);

                    const rect = target.getBoundingClientRect();
                    const tooltipRect = tooltip.getBoundingClientRect();
                    let top = rect.top - tooltipRect.height - 10;
                    if (top < 10) top = rect.bottom + 10;
                    let left = rect.left + (rect.width / 2) - (tooltipRect.width / 2);
                    if (left < 10) left = 10;
                    if (left + tooltipRect.width > window.innerWidth - 10) left = window.innerWidth - tooltipRect.width - 10;
                    if (top + tooltipRect.height > window.innerHeight - 10) top = window.innerHeight - tooltipRect.height - 10;

                    tooltip.style.position = "fixed";
                    tooltip.style.left = `${left}px`;
                    tooltip.style.top = `${top}px`;
                    tooltip.style.zIndex = "10000";

                    tooltip.addEventListener("mouseenter", () => {
                        this._cancelTooltipTimer(compareTooltipRemoveTimeout);
                        compareTooltipRemoveTimeout = null;
                    });
                    tooltip.addEventListener("mouseleave", () => {
                        compareTooltipRemoveTimeout = this._scheduleTooltipTimer(() => { tooltip.remove(); }, 200);
                    });
                }, 400);
            });

            btn.addEventListener("mouseleave", () => {
                this._cancelTooltipTimer(compareTooltipTimeout);
                compareTooltipTimeout = null;
                compareTooltipRemoveTimeout = this._scheduleTooltipTimer(() => {
                    document.querySelectorAll(".dnd5e-comparison-tooltip").forEach(t => t.remove());
                }, 200);
            });
        });
    }

    _setupTabSwitching(html) {
        const tabs = html.querySelectorAll(".sheet-tabs .item");
        tabs.forEach(tab => {
            tab.addEventListener("click", (e) => {
                e.preventDefault();
                const tabId = e.currentTarget.dataset.tab;
                if (this.activeTab !== tabId) {
                    this.activeTab = tabId;
                    this.render();
                }
            });
        });

        if (!html.querySelector(".sheet-tabs .item.active")) {
            let targetTab = html.querySelector(`.sheet-tabs .item[data-tab="${this.activeTab}"]`);
            let targetContent = html.querySelector(`.content .tab[data-tab="${this.activeTab}"]`);
            if (!targetTab && tabs.length > 0) {
                targetTab = tabs[0];
                targetContent = html.querySelector(".content .tab");
            }
            if (targetTab) targetTab.classList.add("active");
            if (targetContent) {
                targetContent.classList.add("active");
                targetContent.style.display = "block";
            }
        }
    }

    _applyRowFilters(tabContent) {
        const query = tabContent.querySelector(".store-search")?.value.toLowerCase() ?? "";
        const favs = this.favoritedItems ?? {};
        const rows = tabContent.querySelectorAll(".store-row");
        rows.forEach(row => {
            const name = row.querySelector(".store-item-name")?.innerText.toLowerCase() ?? "";
            const matchesSearch = name.includes(query);
            const matchesFav = !this.showFavoritesOnly
                || row.dataset.itemName === undefined
                || !!favs[row.dataset.itemName];
            const matchesAffordable = !this.filterAffordable
                || row.dataset.affordable === undefined
                || row.dataset.affordable === "true";
            const matchesProficient = !this.filterProficient
                || row.dataset.proficient === undefined
                || row.dataset.proficient !== "false";
            const matchesInStock = !this.filterInStock
                || row.dataset.inStock === undefined
                || row.dataset.inStock !== "false";
            row.style.display = (matchesSearch && matchesFav && matchesAffordable && matchesProficient && matchesInStock)
                ? "flex"
                : "none";
        });

        // Hide empty rarity groups when all their item rows are filtered out
        const groups = tabContent.querySelectorAll(".rarity-group");
        groups.forEach(group => {
            const groupRows = group.querySelectorAll(".store-row");
            if (groupRows.length === 0) return;
            const hasVisible = Array.from(groupRows).some(r => r.style.display !== "none");
            group.style.display = hasVisible ? "" : "none";
        });
    }

    _onClearSearch(event, target) {
        this.searchQuery = "";
        const container = target.closest(".search-container");
        const input = container?.querySelector(".store-search");
        if (input) input.value = "";
        if (this.searchAllTabs && this.activeTab !== "sell" && this.activeTab !== "party-sell") {
            this.render();
            return;
        }
        const tabContent = target.closest(".tab");
        if (tabContent) this._applyRowFilters(tabContent);
    }

    // --- Favorites & Quick Filter Actions ---

    async _onToggleFavorite(event, target) {
        const itemName = target.dataset.itemName;
        if (!itemName) return;

        const current = foundry.utils.deepClone(game.user.getFlag(MODULE_ID, "favorites") ?? {});
        const isCurrentlyFavorited = !!current[itemName];
        current[itemName] = !isCurrentlyFavorited;

        // Always persist via setFlag on the favorites object (avoids dot-path issues on item names containing ".")
        await game.user.setFlag(MODULE_ID, "favorites", current);

        this.favoritedItems = current;
        target.classList.toggle("active", !isCurrentlyFavorited);

        if (this.showFavoritesOnly) {
            const tabContent = target.closest(".tab");
            if (tabContent) this._applyRowFilters(tabContent);
        }
    }

    _onToggleFavoriteFilter(event, target) {
        this.showFavoritesOnly = !this.showFavoritesOnly;
        target.classList.toggle("active", this.showFavoritesOnly);
        const tabContent = target.closest(".tab");
        if (tabContent) this._applyRowFilters(tabContent);
    }

    _onToggleAffordableFilter(event, target) {
        this.filterAffordable = !this.filterAffordable;
        target.classList.toggle("active", this.filterAffordable);
        const tabContent = target.closest(".tab");
        if (tabContent) this._applyRowFilters(tabContent);
    }

    _onToggleProficientFilter(event, target) {
        this.filterProficient = !this.filterProficient;
        target.classList.toggle("active", this.filterProficient);
        const tabContent = target.closest(".tab");
        if (tabContent) this._applyRowFilters(tabContent);
    }

    _onToggleInStockFilter(event, target) {
        this.filterInStock = !this.filterInStock;
        target.classList.toggle("active", this.filterInStock);
        const tabContent = target.closest(".tab");
        if (tabContent) this._applyRowFilters(tabContent);
    }

    _onToggleSearchAll(event, target) {
        this.searchAllTabs = !this.searchAllTabs;
        target.classList.toggle("active", this.searchAllTabs);
        if (this.searchQuery.trim().length > 0 && this.activeTab !== "sell" && this.activeTab !== "party-sell") {
            this._restoreSearchFocus = true;
            this.render();
        }
    }

    // --- Buy / Sell / Buyback / Transfer Actions ---

    /**
     * Reads the quantity input next to a buy/sell action button.
     * @param {HTMLElement} target
     * @param {number} [max=99]
     * @returns {number}
     */
    _readRowQuantity(target, max = 99) {
        const container = target.closest(".player-controls, .row-right, .store-row");
        const qtyInput = container?.querySelector(".row-qty-input");
        const parsed = parseInt(qtyInput?.value) || 1;
        return Math.max(1, Math.min(max, parsed));
    }

    async _onBuyItem(event, target) {
        const itemUuid = target.dataset.uuid;
        const itemPrice = parseInt(target.dataset.price) || 0;
        const itemName = target.dataset.name;
        const buySource = target.dataset.source;
        const userActor = game.user.character;
        if (!userActor) return ui.notifications.error("You need an assigned character.");

        const qty = this._readRowQuantity(target, 99);
        const totalPrice = itemPrice * qty;

        const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
        const hasPartyActor = !!(partyActorId && game.actors.get(partyActorId));
        const stockEnabled = game.settings.get(MODULE_ID, "stockEnabled") && hasPartyActor;

        if (stockEnabled) {
            const stockQty = StockManager.getStock(itemUuid);
            if (stockQty !== null && stockQty < qty) {
                return ui.notifications.warn(
                    stockQty < 1
                        ? `${itemName} is out of stock.`
                        : `Only ${stockQty} of ${itemName} available in stock.`
                );
            }
        }

        if (buySource === "party") {
            if (!partyActorId) return ui.notifications.error("Group / Party sheet not configured.");
            const partyActor = game.actors.get(partyActorId);
            if (!partyActor) return ui.notifications.error("Group / Party actor not found.");
            return this._handleSplitPurchase(itemUuid, itemName, totalPrice, userActor, partyActor, qty);
        }

        if (getCurrencyMode() !== "disabled") {
            const userWealth = getActorWealth(userActor);
            if (userWealth < totalPrice) return ui.notifications.warn("Insufficient funds.");
        }

        const itemFromPack = await fromUuid(itemUuid);
        if (itemFromPack) {
            const enc = getProjectedEncumbrance(userActor, itemFromPack, qty);
            if (enc.wouldEncumber) {
                ui.notifications.warn(
                    `Carry weight warning: purchasing ${qty > 1 ? `${qty}× ` : ""}${itemName} (+${enc.addedWeight} lb) will exceed your carry capacity (${enc.currentWeight + enc.addedWeight}/${enc.maxWeight} lb).`
                );
            }
        }

        await this._executePurchase({
            itemUuid, itemName, price: totalPrice, qty,
            recipient: userActor,
            payers: [{ actor: userActor, amount: totalPrice, name: userActor.name }]
        });
    }

    async _onSellItem(event, target) {
        if (target.disabled) return;

        const itemName = target.dataset.name;
        const itemUuid = target.dataset.uuid;
        const itemId = target.dataset.itemId;
        const sellPrice = parseInt(target.dataset.price) || 0;
        const userActor = game.user.character;
        if (!userActor) return ui.notifications.error("You need an assigned character to sell items.");

        const blockedSaleItems = game.settings.get(MODULE_ID, "blockedSaleItems") || {};
        if (blockedSaleItems[itemName]) return ui.notifications.warn("This item cannot be sold.");

        const itemToDelete = userActor.items.get(itemId);
        if (!itemToDelete) return ui.notifications.warn(`You do not have a "${itemName}" to sell.`);

        const maxQty = Math.max(1, Number(itemToDelete.system?.quantity ?? 1));
        const qty = this._readRowQuantity(target, maxQty);
        const totalSell = sellPrice * qty;

        const vendorGoldEnabled = game.settings.get(MODULE_ID, "vendorGoldEnabled") ?? false;
        if (vendorGoldEnabled && getCurrencyMode() !== "disabled") {
            const reserve = StockManager.getVendorReserve();
            if (reserve < totalSell) {
                return ui.notifications.warn(`The merchant only has ${formatPrice(reserve)} available and cannot afford this sale.`);
            }
        }

        // Snapshot before deleting so buyback can faithfully restore it
        const snapshotData = itemToDelete.toObject();

        await removeUnits(itemToDelete, qty);

        const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
        const hasPartyActor = !!(partyActorId && game.actors.get(partyActorId));
        const stockEnabled = game.settings.get(MODULE_ID, "stockEnabled") && hasPartyActor;
        if (stockEnabled && itemUuid) await StockManager.incrementStock(itemUuid, qty);

        await addGold(userActor, totalSell);

        if (vendorGoldEnabled) {
            await queryAdjustVendorReserve(-totalSell);
        }

        // Push to session buyback buffer (max 10 entries)
        this.sessionBuyback.unshift({
            name: itemName,
            img: itemToDelete.img,
            price: sellPrice,
            totalPrice: totalSell,
            qty,
            catalogUuid: itemUuid || null,
            itemData: snapshotData
        });
        if (this.sessionBuyback.length > 10) this.sessionBuyback.length = 10;

        Hooks.callAll(`${MODULE_ID}.sell`, {
            actor: userActor,
            itemName,
            itemUuid,
            qty,
            totalPrice: totalSell,
            source: "personal"
        });

        const borderColor = this._getBorderColor("sell");
        const qtyPrefix = qty > 1 ? `${qty}× ` : "";
        const body = `
            <span style="color: #ffffff; font-size: 1.1em; font-weight: bold; font-family: var(--store-font-body, sans-serif);">
                <strong>${userActor.name}</strong> sold ${qtyPrefix}<strong>${itemName}</strong>
            </span>
            <span style="color: #d4af37; font-size: 1.2em; font-weight: bold; margin-top: 10px;">
                +${formatPrice(totalSell)}
            </span>`;

        const ChatMessageCls = foundry?.documents?.ChatMessage ?? ChatMessage;
        const chatData = {
            content: buildChatCard({ title: "Item Sold", borderColor, body }),
            speaker: ChatMessageCls.getSpeaker({ actor: userActor })
        };
        const whisperTo = getChatWhisperRecipients();
        if (whisperTo) chatData.whisper = whisperTo;
        await ChatMessageCls.create(chatData);

        if (game.audio) foundry.audio.AudioHelper.play({ src: "modules/dnd5e-store/assets/audio/coins.mp3", volume: 0.8, loop: false }, false);
        this.render();
    }

    async _onSellPartyItem(event, target) {
        if (target.disabled) return;

        const itemName = target.dataset.name;
        const itemUuid = target.dataset.uuid;
        const itemId = target.dataset.itemId;
        const sellPrice = parseInt(target.dataset.price) || 0;

        const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
        const partyActor = partyActorId ? game.actors.get(partyActorId) : null;
        if (!partyActor) return ui.notifications.error("Group / Party sheet is not configured.");
        if (!partyActor.isOwner) return ui.notifications.error("You no longer have permission to sell from the party inventory.");

        const blockedSaleItems = game.settings.get(MODULE_ID, "blockedSaleItems") || {};
        if (blockedSaleItems[itemName]) return ui.notifications.warn("This item cannot be sold.");
        if (!itemId) return ui.notifications.warn(`Could not find "${itemName}" in the party inventory.`);

        const partyItem = partyActor.items.get(itemId);
        const maxQty = Math.max(1, Number(partyItem?.system?.quantity ?? 1));
        const qty = this._readRowQuantity(target, maxQty);
        const totalSell = sellPrice * qty;

        const vendorGoldEnabled = game.settings.get(MODULE_ID, "vendorGoldEnabled") ?? false;
        if (vendorGoldEnabled && getCurrencyMode() !== "disabled") {
            const reserve = StockManager.getVendorReserve();
            if (reserve < totalSell) {
                return ui.notifications.warn(`The merchant only has ${formatPrice(reserve)} available and cannot afford this sale.`);
            }
        }

        const result = await querySellFromParty(partyActorId, itemId, totalSell, qty);
        if (!result.ok) {
            if (result.reason === "item_not_found") return ui.notifications.warn(`The party no longer has a "${itemName}" to sell.`);
            return ui.notifications.error("Failed to sell the item from the party inventory.");
        }

        const stockEnabled = game.settings.get(MODULE_ID, "stockEnabled") && !!partyActor;
        if (stockEnabled && itemUuid) await StockManager.incrementStock(itemUuid, qty);

        if (vendorGoldEnabled) {
            await queryAdjustVendorReserve(-totalSell);
        }

        Hooks.callAll(`${MODULE_ID}.sell`, {
            actor: partyActor,
            itemName,
            itemUuid,
            qty,
            totalPrice: totalSell,
            source: "party"
        });

        const borderColor = this._getBorderColor("sell");
        const sellerName = game.user.character?.name ?? game.user.name;
        const qtyPrefix = qty > 1 ? `${qty}× ` : "";
        const body = `
            <span style="color: #ffffff; font-size: 1.1em; font-weight: bold; font-family: var(--store-font-body, sans-serif);">
                <strong>${sellerName}</strong> sold ${qtyPrefix}<strong>${itemName}</strong> from the party inventory
            </span>
            <span style="color: #d4af37; font-size: 1.2em; font-weight: bold; margin-top: 10px;">
                +${formatPrice(totalSell)}
            </span>`;

        const ChatMessageCls = foundry?.documents?.ChatMessage ?? ChatMessage;
        const chatData = {
            content: buildChatCard({ title: "Item Sold", borderColor, body }),
            speaker: ChatMessageCls.getSpeaker({ actor: game.user.character ?? partyActor })
        };
        const whisperTo = getChatWhisperRecipients();
        if (whisperTo) chatData.whisper = whisperTo;
        await ChatMessageCls.create(chatData);

        if (game.audio) foundry.audio.AudioHelper.play({ src: "modules/dnd5e-store/assets/audio/coins.mp3", volume: 0.8, loop: false }, false);
        this.render();
    }

    /**
     * Repurchases a recently sold personal item from `this.sessionBuyback` at its exact sold price.
     */
    async _onBuybackItem(event, target) {
        const idx = parseInt(target.dataset.index);
        if (isNaN(idx) || !this.sessionBuyback[idx]) return;

        const userActor = game.user.character;
        if (!userActor) return ui.notifications.error("You need an assigned character.");

        const entry = this.sessionBuyback[idx];
        const totalCost = entry.totalPrice ?? (entry.price * entry.qty);

        if (getCurrencyMode() !== "disabled") {
            const userWealth = getActorWealth(userActor);
            if (userWealth < totalCost) return ui.notifications.warn("Insufficient funds to buy back this item.");
        }

        await deductGold(userActor, totalCost);

        // Normalize snapshot quantity to 1 so addOrStackItem adds exactly `entry.qty` units
        const restoredTemplate = foundry.utils.deepClone(entry.itemData);
        delete restoredTemplate._id;
        restoredTemplate.system = { ...(restoredTemplate.system || {}), quantity: 1 };

        const stack = game.settings.get(MODULE_ID, "stackPurchases") ?? true;
        await addOrStackItem(userActor, restoredTemplate, entry.qty, { stack });

        const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
        const hasPartyActor = !!(partyActorId && game.actors.get(partyActorId));
        const stockEnabled = game.settings.get(MODULE_ID, "stockEnabled") && hasPartyActor;
        if (stockEnabled && entry.catalogUuid) {
            await StockManager.decrementStock(entry.catalogUuid, entry.qty);
        }

        if (game.settings.get(MODULE_ID, "vendorGoldEnabled")) {
            await queryAdjustVendorReserve(totalCost);
        }

        this.sessionBuyback.splice(idx, 1);

        const borderColor = this._getBorderColor("buy");
        const qtyPrefix = entry.qty > 1 ? `${entry.qty}× ` : "";
        const body = `
            <span style="color: #ffffff; font-size: 1.1em; font-weight: bold; font-family: var(--store-font-body, sans-serif);">
                <strong>${userActor.name}</strong> bought back ${qtyPrefix}<strong>${entry.name}</strong>
            </span>
            <span style="color: #d4af37; font-size: 1.2em; font-weight: bold; margin-top: 10px;">
                -${formatPrice(totalCost)}
            </span>`;

        const ChatMessageCls = foundry?.documents?.ChatMessage ?? ChatMessage;
        const chatData = {
            content: buildChatCard({ title: "Item Buyback", borderColor, body }),
            speaker: ChatMessageCls.getSpeaker({ actor: userActor })
        };
        const whisperTo = getChatWhisperRecipients();
        if (whisperTo) chatData.whisper = whisperTo;
        await ChatMessageCls.create(chatData);

        if (game.audio) foundry.audio.AudioHelper.play({ src: "modules/dnd5e-store/assets/audio/coins.mp3", volume: 0.8, loop: false }, false);
        this.render();
    }

    // ---------------------------------------------------------------
    // Negotiation
    // ---------------------------------------------------------------

    async _onNegotiateItem(event, target) {
        if (!game.settings.get(MODULE_ID, "negotiationsEnabled")) return;
        if (game.user.isGM) return;

        const itemUuid   = target.dataset.uuid  ?? "";
        const itemId     = target.dataset.itemId ?? null;
        const itemName   = target.dataset.name  ?? "";
        const itemImg    = target.dataset.img   ?? "icons/svg/item-bag.svg";
        const basePrice  = parseInt(target.dataset.price ?? "0") || 0;
        const type       = target.dataset.type  ?? "buy";
        const itemSource = target.dataset.source ?? "personal";

        const userActor = game.user.character;
        if (!userActor) return ui.notifications.error("You need an assigned character.");

        const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
        const partyActor   = partyActorId ? game.actors.get(partyActorId) : null;
        if (!partyActor) return ui.notifications.error("Group / Party Actor is not configured.");

        if (itemSource === "party" && !partyActor.isOwner) {
            return ui.notifications.error("You no longer have permission to sell from the party inventory.");
        }

        const existing = partyActor.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY);
        if (existing?.active && existing.playerId !== game.user.id) {
            return ui.notifications.warn("Another negotiation is already in progress.");
        }

        const currencyMode = getCurrencyMode();
        const currency     = getSystemCurrency();
        const isBuy        = type !== "sell";
        const minUnit      = currencyMode === "single"
            ? (CURRENCY_TO_CP[getSingleCurrency()] ?? CURRENCY_TO_CP.gp)
            : 100;
        const defaultOfferCp = basePrice > 0
            ? Math.max(1, normalizePriceCp(isBuy ? basePrice * 0.8 : basePrice * 1.2, { rounding: isBuy ? "floor" : "ceil" }))
            : minUnit;
        const defaultOfferStr = formatInputPrice(defaultOfferCp);
        const placeholderStr  = currencyMode === "single"
            ? `e.g. 15`
            : `e.g. 15 gp, 5 sp`;
        const listedText = basePrice > 0
            ? `Listed: <i class="fas fa-coins"></i> ${formatPrice(basePrice)}`
            : `Listed: <em>no fixed price</em>`;

        const content = `
            <div class="negotiate-offer-content">
                <div class="negotiate-offer-header">
                    <span class="negotiate-offer-action ${isBuy ? "is-buy" : "is-sell"}">${isBuy ? "Buying" : "Selling"}</span>
                    <div class="negotiate-offer-item">
                        <img src="${itemImg}" class="negotiate-offer-icon" data-uuid="${itemUuid}"
                             title="Click to view item" width="40" height="40">
                        <span class="negotiate-offer-name">${itemName}</span>
                    </div>
                    <span class="negotiate-offer-listed">${listedText}</span>
                </div>
                <div class="negotiate-offer-input-group">
                    <label>Your Offer (${currency})</label>
                    <div class="negotiate-offer-input-wrapper">
                        <i class="fas fa-coins"></i>
                        <input type="text" name="playerOffer" value="${defaultOfferStr}" placeholder="${placeholderStr}">
                    </div>
                </div>
            </div>
        `;

        const result = await new Promise((resolve) => {
            const negotiateDialog = new DialogV2({
                window:   { title: "Negotiate Price", icon: "fas fa-handshake", resizable: false },
                content,
                classes:  ["dnd5e-store-dialog", "negotiate-offer-dialog"],
                position: { width: 360 },
                modal:    false,
                buttons: [
                    {
                        action:   "confirm",
                        label:    "Send Offer",
                        icon:     "fas fa-paper-plane",
                        callback: (ev, button) => resolve({ confirmed: true, value: button.form.elements["playerOffer"]?.value })
                    },
                    {
                        action:   "cancel",
                        label:    "Cancel",
                        icon:     "fas fa-times",
                        callback: () => resolve({ confirmed: false })
                    }
                ],
                close: () => resolve({ confirmed: false })
            });

            Hooks.once("renderDialogV2", (app, element) => {
                if (app !== negotiateDialog) return;
                const icon = element.querySelector(".negotiate-offer-icon");
                icon?.addEventListener("click", async (e) => {
                    const uuid = e.currentTarget.dataset.uuid;
                    if (!uuid) return;
                    const doc = await fromUuid(uuid);
                    if (doc?.sheet) doc.sheet.render(true);
                });
            });

            negotiateDialog.render(true);
        });

        if (!result?.confirmed) return;
        const playerOffer = parsePriceInput(result.value ?? "");
        if (playerOffer === null || playerOffer <= 0) {
            return ui.notifications.warn("Invalid offer amount (e.g. 15 gp or 5 sp).");
        }

        const queryResult = await queryStartNegotiation({
            playerId:    game.user.id,
            playerName:  game.user.name,
            itemUuid,
            itemId:      itemId ?? null,
            itemName,
            basePrice,
            type,
            itemSource,
            playerOffer
        });

        if (!queryResult.ok) {
            switch (queryResult.reason) {
                case "disabled":           return ui.notifications.warn("Negotiations are disabled by the GM.");
                case "no_party_actor":     return ui.notifications.error("Group / Party Actor not found on the GM's side.");
                case "negotiation_locked": return ui.notifications.warn("Another negotiation is already in progress.");
                default:                   return ui.notifications.error("Could not start negotiation. Try again.");
            }
        }

        new PlayerNegotiationApp({ itemUuid, itemName, basePrice, type }).render(true);

        const borderColor = this._getBorderColor("buy");
        const body = `
            <p><strong>${game.user.name}</strong> is negotiating for
            <strong>${itemName}</strong>.</p>
            <p style="color:var(--color-text-secondary);font-size:0.9em;">
                Listed: ${formatPrice(basePrice)} &mdash; Offer: ${formatPrice(playerOffer)}
            </p>`;
        const ChatMessageCls = foundry?.documents?.ChatMessage ?? ChatMessage;
        const chatData = {
            content: buildChatCard({ title: "Negotiation Started", borderColor, body }),
            speaker: ChatMessageCls.getSpeaker({ actor: userActor })
        };
        const whisperTo = getChatWhisperRecipients();
        if (whisperTo) chatData.whisper = whisperTo;
        ChatMessageCls.create(chatData);
    }

    async _onCancelNegotiation(event, target) {
        if (!game.user.isGM) return;

        const confirmed = await showStoreDialog({
            title:       "Cancel Negotiation",
            icon:        "fas fa-times-circle",
            headerText:  "Force Cancel",
            headerColor: "#D32F2F",
            message:     "Force-cancel the active negotiation? The player's window will close."
        });
        if (!confirmed) return;

        await queryCancelNegotiation();

        const borderColor = this._getBorderColor(null);
        const body = "<p>The GM cancelled the active negotiation.</p>";
        const ChatMessageCls = foundry?.documents?.ChatMessage ?? ChatMessage;
        const chatData = {
            content: buildChatCard({ title: "Negotiation Cancelled", borderColor, body }),
            speaker: ChatMessageCls.getSpeaker()
        };
        const whisperTo = getChatWhisperRecipients();
        if (whisperTo) chatData.whisper = whisperTo;
        ChatMessageCls.create(chatData);
    }

    async _onTransferFunds(event, target) {
        const userActor = game.user.character;
        if (!userActor) return ui.notifications.error("You need an assigned character.");

        const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
        const partyActor = game.actors.get(partyActorId);
        if (!partyActor) return ui.notifications.error("Group / Party actor not configured.");

        const currencyMode = getCurrencyMode();
        const currency = getSystemCurrency();
        const userWealth = getActorWealth(userActor);
        const partyWealth = getActorWealth(partyActor);
        const placeholderStr = currencyMode === "single" ? "0" : "e.g. 15 gp, 5 sp";

        const content = `
            <div class="store-dialog-content">
                <h3 class="store-dialog-header" style="color: var(--dhs-purple);">Transfer Funds</h3>
            </div>
            <div class="transfer-wealth-display">
                <div class="transfer-wealth-item">
                    <div class="transfer-wealth-label"><i class="fas fa-coins"></i> My Wealth</div>
                    <div class="transfer-wealth-value">${formatPrice(userWealth)}</div>
                </div>
                <div class="transfer-wealth-item">
                    <div class="transfer-wealth-label"><i class="fas fa-users"></i> Party Resources</div>
                    <div class="transfer-wealth-value">${formatPrice(partyWealth)}</div>
                </div>
            </div>
            <div class="transfer-direction-container">
                <button type="button" class="direction-btn deposit-btn selected" data-direction="deposit">
                    <i class="fas fa-arrow-right"></i> Deposit to Party
                </button>
                <button type="button" class="direction-btn withdraw-btn" data-direction="withdraw">
                    <i class="fas fa-arrow-left"></i> Withdraw from Party
                </button>
            </div>
            <input type="hidden" name="direction" value="deposit">
            <div class="store-dialog-input-group">
                <label>Amount (${currency}):</label>
                <input type="text" name="amount" placeholder="${placeholderStr}">
            </div>
        `;

        const storeApp = this;

        const dialog = new DialogV2({
            window: { title: "Transfer Funds", icon: "fas fa-exchange-alt", resizable: false },
            content,
            classes: ["dnd5e-store-dialog"],
            modal: true,
            buttons: [
                {
                    action: "confirm",
                    label: "Transfer",
                    icon: "fas fa-check",
                    callback: async (event, button, dialog) => {
                        const direction = button.form.elements.direction.value;
                        const amount = parsePriceInput(button.form.elements.amount.value);
                        if (amount === null || amount <= 0) {
                            return ui.notifications.warn("Invalid amount (e.g. 15 gp or 5 sp).");
                        }

                        if (direction === "deposit") {
                            if (currencyMode !== "disabled" && amount > userWealth) {
                                return ui.notifications.warn("Insufficient funds.");
                            }
                            await deductGold(userActor, amount);
                            const depositResult = await queryDepositToParty(partyActor.id, amount);
                            if (!depositResult.ok) {
                                await addGold(userActor, amount);
                                return ui.notifications.error("Failed to deposit funds. Your funds have been refunded.");
                            }
                            storeApp._createTransferChatMessage(userActor, partyActor, amount, "deposit");
                        } else {
                            const withdrawResult = await queryWithdrawFromParty(partyActor.id, amount);
                            if (!withdrawResult.ok) {
                                if (withdrawResult.reason === "insufficient_funds") return ui.notifications.warn("Insufficient party funds.");
                                return ui.notifications.error("Failed to withdraw funds. Please try again.");
                            }
                            await addGold(userActor, amount);
                            storeApp._createTransferChatMessage(userActor, partyActor, amount, "withdraw");
                        }
                        storeApp.render();
                    }
                },
                { action: "cancel", label: "Cancel", icon: "fas fa-times" }
            ]
        });

        Hooks.once("renderDialogV2", (app, element) => {
            if (app !== dialog) return;
            const container = element.querySelector(".transfer-direction-container");
            if (!container) return;
            const buttons = container.querySelectorAll(".direction-btn");
            const hiddenInput = element.querySelector('input[name="direction"]');
            buttons.forEach(btn => {
                btn.addEventListener("click", (e) => {
                    e.preventDefault(); e.stopPropagation();
                    buttons.forEach(b => b.classList.remove("selected"));
                    btn.classList.add("selected");
                    if (hiddenInput) hiddenInput.value = btn.dataset.direction;
                });
            });
        });

        dialog.render(true);
    }

    async _createTransferChatMessage(userActor, partyActor, amount, type) {
        const title = type === "deposit" ? "Funds Deposited" : "Funds Withdrawn";
        const message = type === "deposit"
            ? `<strong>${userActor.name}</strong> deposited funds to <strong>${partyActor.name}</strong>.`
            : `<strong>${userActor.name}</strong> withdrew funds from <strong>${partyActor.name}</strong>.`;
        const borderColor = this._getBorderColor("transfer");

        const body = `
            <span style="color: #ffffff; font-size: 1.1em; font-family: var(--store-font-body, sans-serif);">
                ${message}
            </span>
            <span style="color: #d4af37; font-size: 1.3em; font-weight: bold; margin-top: 10px;">
                ${formatPrice(amount)}
            </span>`;

        const ChatMessageCls = foundry?.documents?.ChatMessage ?? ChatMessage;
        const chatData = {
            content: buildChatCard({ title, borderColor, body }),
            speaker: ChatMessageCls.getSpeaker({ actor: userActor })
        };
        const whisperTo = getChatWhisperRecipients();
        if (whisperTo) chatData.whisper = whisperTo;
        await ChatMessageCls.create(chatData);

        if (game.audio) foundry.audio.AudioHelper.play({ src: "modules/dnd5e-store/assets/audio/coins.mp3", volume: 0.8, loop: false }, false);
    }

    async _handleSplitPurchase(itemUuid, itemName, price, userActor, partyActor, qty = 1) {
        const currencyMode = getCurrencyMode();
        const isDisabled = currencyMode === "disabled";
        const isSingle = currencyMode === "single";
        const unit = isSingle ? (CURRENCY_TO_CP[getSingleCurrency()] ?? CURRENCY_TO_CP.gp) : 100;
        const step = isSingle ? "1" : "0.01";
        const unitLabel = getSystemCurrency();

        const userGold = getActorWealth(userActor);
        const partyGold = getActorWealth(partyActor);

        let defaultPartyPayCp = isDisabled ? price : Math.min(partyGold, price);
        let defaultUserPayCp = price - defaultPartyPayCp;
        if (!isDisabled && defaultUserPayCp > userGold) {
            return ui.notifications.warn("Combined funds are insufficient.");
        }

        const toDisplayVal = (cp) => {
            const v = cp / unit;
            return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(2)));
        };

        const maxUserAttr = isDisabled ? "" : ` max="${toDisplayVal(userGold)}"`;
        const maxPartyAttr = isDisabled ? "" : ` max="${toDisplayVal(partyGold)}"`;
        const displayTitle = qty > 1 ? `${qty}× ${itemName}` : itemName;

        const content = `
            <div class="split-payment-content">
                <div class="split-payment-header">
                    <span class="split-payment-action">Buying</span>
                    <span class="split-payment-item">${displayTitle}</span>
                    <span class="split-payment-cost">Cost: <i class="fas fa-coins"></i> ${formatPrice(price)}</span>
                </div>
                <div class="split-payment-separator"></div>
                <div class="split-payment-source-group">
                    <div class="split-payment-row">
                        <div class="split-payment-label-group">
                            <span class="split-payment-label">${userActor.name}</span>
                            <span class="split-payment-wealth">(${formatPrice(userGold)})</span>
                        </div>
                        <div class="split-payment-input-wrapper">
                            <i class="fas fa-coins"></i>
                            <input type="number" id="user-share" name="user-share" value="${toDisplayVal(defaultUserPayCp)}" min="0" step="${step}"${maxUserAttr} title="${unitLabel}">
                        </div>
                    </div>
                </div>
                <div class="split-payment-source-group party">
                    <div class="split-payment-row">
                        <div class="split-payment-label-group">
                            <span class="split-payment-label">Party</span>
                            <span class="split-payment-wealth">(${formatPrice(partyGold)})</span>
                        </div>
                        <div class="split-payment-input-wrapper">
                            <i class="fas fa-coins"></i>
                            <input type="number" id="party-share" name="party-share" value="${toDisplayVal(defaultPartyPayCp)}" min="0" step="${step}"${maxPartyAttr} title="${unitLabel}">
                        </div>
                    </div>
                </div>
            </div>
        `;

        const dialog = new DialogV2({
            window: { title: "Split Payment", icon: "fas fa-coins", resizable: false },
            content,
            classes: ["dnd5e-store-dialog", "split-payment-dialog"],
            modal: true,
            buttons: [
                {
                    action: "confirm", label: "Purchase", icon: "fas fa-check",
                    callback: async (event, button, dialog) => {
                        const userRaw = parseFloat(button.form.elements["user-share"].value) || 0;
                        const partyRaw = parseFloat(button.form.elements["party-share"].value) || 0;
                        const userPayCp = Math.round(userRaw * unit);
                        const partyPayCp = Math.round(partyRaw * unit);

                        if (userPayCp + partyPayCp !== price) {
                            ui.notifications.error(`Invalid payment amount. Total is ${formatPrice(userPayCp + partyPayCp)}, but price is ${formatPrice(price)}. Purchase cancelled.`);
                            return;
                        }
                        if (!isDisabled && (userPayCp > userGold || partyPayCp > partyGold)) {
                            ui.notifications.error("Cannot pay more than available funds. Purchase cancelled.");
                            return;
                        }
                        await this._executePurchase({
                            itemUuid, itemName, price, qty,
                            recipient: userActor,
                            payers: [
                                { actor: userActor, amount: userPayCp, name: userActor.name },
                                { actor: partyActor, amount: partyPayCp, name: "Party Funds" }
                            ]
                        });
                    }
                },
                { action: "cancel", label: "Cancel", icon: "fas fa-times" }
            ]
        });

        dialog.addEventListener("render", () => {
            const userIn = dialog.element.querySelector("#user-share");
            const partyIn = dialog.element.querySelector("#party-share");
            userIn.addEventListener("input", () => {
                let valCp = Math.max(0, Math.round((parseFloat(userIn.value) || 0) * unit));
                const maxUser = isDisabled ? price : Math.min(userGold, price);
                if (valCp > maxUser) {
                    valCp = maxUser;
                    userIn.value = toDisplayVal(valCp);
                }
                partyIn.value = toDisplayVal(Math.max(0, price - valCp));
            });
            partyIn.addEventListener("input", () => {
                let valCp = Math.max(0, Math.round((parseFloat(partyIn.value) || 0) * unit));
                const maxParty = isDisabled ? price : Math.min(partyGold, price);
                if (valCp > maxParty) {
                    valCp = maxParty;
                    partyIn.value = toDisplayVal(valCp);
                }
                userIn.value = toDisplayVal(Math.max(0, price - valCp));
            });
        }, { once: true });
        dialog.render(true);
    }

    async _executePurchase({ itemUuid, itemName, price, qty = 1, recipient, payers }) {
        const itemFromPack = await fromUuid(itemUuid);
        if (!itemFromPack) return ui.notifications.error("Item data not found.");

        const hookPayload = { itemUuid, itemName, price, qty, recipient, payers };
        if (Hooks.call(`${MODULE_ID}.prePurchase`, hookPayload) === false) return;

        const partyId = game.settings.get(MODULE_ID, "partyActorId");
        for (const payer of payers) {
            if (payer.amount <= 0) continue;
            if (payer.actor.id === partyId) {
                const result = await queryWithdrawFromParty(payer.actor.id, payer.amount);
                if (!result.ok) {
                    return ui.notifications.error("Failed to deduct party funds. Purchase cancelled.");
                }
            } else {
                await deductGold(payer.actor, payer.amount);
            }
        }

        const stack = game.settings.get(MODULE_ID, "stackPurchases") ?? true;
        await addOrStackItem(recipient, itemFromPack, qty, { stack });

        const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
        const hasPartyActor = !!(partyActorId && game.actors.get(partyActorId));
        const stockEnabled = game.settings.get(MODULE_ID, "stockEnabled") && hasPartyActor;
        if (stockEnabled) {
            const success = await StockManager.decrementStock(itemUuid, qty);
            if (!success) ui.notifications.warn("Stock depleted during purchase. Item added but stock was not updated.");
        }

        if (game.settings.get(MODULE_ID, "vendorGoldEnabled") && price > 0) {
            await queryAdjustVendorReserve(price);
        }

        Hooks.callAll(`${MODULE_ID}.purchase`, hookPayload);

        const payerText = payers
            .filter(p => p.amount > 0)
            .map(p => `<strong>${p.name}</strong> (${formatPrice(p.amount)})`)
            .join(" & ");
        const itemLink = itemFromPack.link;
        const qtyPrefix = qty > 1 ? `${qty}× ` : "";
        const usedPartyFunds = payers.some(p => p.name === "Party Funds");
        const borderColor = this._getBorderColor(usedPartyFunds ? "party" : "buy");

        const body = `
            <span style="color: #ffffff !important; font-size: 1.1em; font-weight: bold; font-family: var(--store-font-body, sans-serif); line-height: 1.4;">
                <strong>${recipient.name}</strong> purchased ${qtyPrefix}${itemLink}
            </span>
            <span style="color: #bbb; font-size: 0.9em; margin-top: 5px;">
                Paid by: ${payerText || `<strong>${recipient.name}</strong>`}
            </span>
            <span style="color: #d4af37; font-size: 1.2em; font-weight: bold; margin-top: 5px;">
                -${formatPrice(price)}
            </span>`;

        const ChatMessageCls = foundry?.documents?.ChatMessage ?? ChatMessage;
        const chatData = {
            content: buildChatCard({ title: "Store Purchase", borderColor, body }),
            speaker: ChatMessageCls.getSpeaker({ actor: recipient })
        };
        if (!usedPartyFunds) {
            const whisperTo = getChatWhisperRecipients();
            if (whisperTo) chatData.whisper = whisperTo;
        }
        ChatMessageCls.create(chatData);

        if (game.audio) {
            const epicItems = game.settings.get(MODULE_ID, "epicItems") || {};
            const soundSrc = epicItems[itemName]
                ? "modules/dnd5e-store/assets/audio/epic.mp3"
                : "modules/dnd5e-store/assets/audio/coins.mp3";
            foundry.audio.AudioHelper.play({ src: soundSrc, volume: 0.8, loop: false }, false);
        }
        this.render();
    }

    // --- GM Actions ---

    async _onOpenConfig(event, target) { new StoreConfig().render(true); }
    async _onOpenRandomizer(event, target) { new StoreRandomizer().render(true); }
    async _onShowToAll(event, target) { globalThis.Store.Show(); }

    async _onShowToPlayer(event, target) {
        const players = game.users.filter(u => !u.isGM && u.active);
        if (players.length === 0) return ui.notifications.warn("No active players.");
        const options = players.map(p => `<option value="${p.name}">${p.name}</option>`).join("");
        const selectHtml = `<div class="store-dialog-input-group"><label>Select Player:</label><select name="targetPlayer" style="width:100%">${options}</select></div>`;

        const result = await showStoreDialog({
            title: "Show Store to Player", icon: "fas fa-share",
            headerText: "Share Store", headerColor: "#D4AF37",
            message: "Select which player should receive the store window.",
            customContent: selectHtml,
            buttons: { confirm: "Show", confirmIcon: "fas fa-share" }
        });
        if (result.confirmed && result.formData?.targetPlayer) {
            await globalThis.Store.Show({ username: result.formData.targetPlayer });
        }
    }

    async _onSavePreset(event, target) {
        const profiles = foundry.utils.deepClone(game.settings.get(MODULE_ID, "storeProfiles")) || {};
        const currentProfile = game.settings.get(MODULE_ID, "currentProfile") || "Default";
        const existingNames = Object.keys(profiles).filter(n => n !== "Default");
        const defaultSelection = (currentProfile !== "Default" && existingNames.includes(currentProfile)) ? currentProfile : "__new__";

        let selectOptions = `<option value="__new__" ${defaultSelection === "__new__" ? "selected" : ""}>Add a New Profile</option>`;
        for (const name of existingNames) selectOptions += `<option value="${name}" ${defaultSelection === name ? "selected" : ""}>${name}</option>`;

        const isNewDefault = defaultSelection === "__new__";
        const contentHtml = `
            <div class="store-dialog-content">
                <h3 class="store-dialog-header" style="color: #D4AF37;">Save Profile</h3>
                <p class="store-dialog-description">This will save all current store settings (prices, sales, hidden items, configuration).</p>
            </div>
            <div class="store-dialog-input-group save-profile-select-row">
                <label>Profile:</label>
                <select name="profileSelect" class="save-profile-select">${selectOptions}</select>
            </div>
            <div class="store-dialog-input-group">
                <label class="save-profile-name-label">${isNewDefault ? "Choose the New Profile Name:" : "Update the Name of the Current Profile:"}</label>
                <input type="text" name="profileName" class="save-profile-name-input" maxlength="22" value="${isNewDefault ? "" : defaultSelection}" placeholder="Enter profile name">
            </div>
            <div class="save-profile-overwrite-warning" style="display: ${isNewDefault ? "none" : "flex"};">
                <i class="fas fa-exclamation-triangle"></i>
                <span>The selected profile will be overwritten with the current store settings.</span>
            </div>`;

        const result = await new Promise((resolve) => {
            const dialog = new DialogV2({
                window: { title: "Save Store Profile", icon: "fas fa-save" },
                content: contentHtml, classes: ["dnd5e-store-dialog"], modal: true,
                buttons: [
                    {
                        action: "confirm", label: isNewDefault ? "Create New" : "Overwrite Profile", icon: "fas fa-save",
                        callback: (event, button, dialog) => {
                            const res = { confirmed: true, formData: {} };
                            const formData = new FormData(button.form);
                            for (const [key, value] of formData.entries()) res.formData[key] = value;
                            resolve(res);
                        }
                    },
                    { action: "cancel", label: "Cancel", icon: "fas fa-times", callback: () => resolve({ confirmed: false }) }
                ],
                close: () => resolve({ confirmed: false })
            });

            Hooks.once("renderDialogV2", (app, element) => {
                if (app !== dialog) return;
                const select = element.querySelector(".save-profile-select");
                const nameInput = element.querySelector(".save-profile-name-input");
                const nameLabel = element.querySelector(".save-profile-name-label");
                const warning = element.querySelector(".save-profile-overwrite-warning");
                const confirmBtn = element.querySelector('button[data-action="confirm"]');

                select.addEventListener("change", () => {
                    const isNew = select.value === "__new__";
                    nameLabel.textContent = isNew ? "Choose the New Profile Name:" : "Update the Name of the Current Profile:";
                    warning.style.display = isNew ? "none" : "flex";
                    if (confirmBtn) {
                        const labelEl = confirmBtn.querySelector("label") || confirmBtn;
                        labelEl.textContent = isNew ? "Create New" : "Overwrite Profile";
                    }
                    if (isNew) { nameInput.value = ""; nameInput.placeholder = "Enter profile name"; }
                    else { nameInput.value = select.value; nameInput.placeholder = "Rename or keep current name"; }
                });
            });

            dialog.render(true);
        });

        if (!result.confirmed) return;

        const selectedProfile = result.formData?.profileSelect;
        const inputName = result.formData?.profileName?.trim();
        const isNew = selectedProfile === "__new__";

        let name;
        if (isNew) {
            name = inputName;
            if (!name) return ui.notifications.error("Please enter a name for the new profile.");
        } else {
            name = inputName || selectedProfile;
            if (name !== selectedProfile && profiles[selectedProfile]) delete profiles[selectedProfile];
        }
        if (name === "Default") return ui.notifications.error("You cannot overwrite the factory 'Default' profile. Please choose another name.");

        const settingsKeys = [
            "storeName", "priceModifier", "allowedRarities", "hiddenCategories",
            "customCompendiums", "priceOverrides", "saleDiscount", "saleItems",
            "hiddenItems", "blockedSaleItems", "blockedPurchaseItems", "lockedItems",
            "epicItems", "epicIcon", "epicColor", "epicLabel", "epicEffect",
            "partyActorId", "customTabName", "customTabCompendiums", "customTabRarityGroup",
            "useDefaultCompendiums", "sellRatio", "stockEnabled", "showStockQuantity", "randomizerSettings",
            "currencyMode", "singleCurrency", "includeElectrum", "useRarityFallbackPrices",
            "stackPurchases",
            "vendorName", "vendorDescription", "vendorImage", "vendorActorId",
            "vendorGoldEnabled", "vendorGoldReserve",
            "vendorRelationships", "vendorRelationLevels",
            "vendorCharismaEnabled", "vendorCharismaModifier", "vendorCharismaSource"
        ];
        const currentSettings = {};
        for (const key of settingsKeys) currentSettings[key] = game.settings.get(MODULE_ID, key);

        profiles[name] = currentSettings;
        await game.settings.set(MODULE_ID, "storeProfiles", profiles);
        await game.settings.set(MODULE_ID, "currentProfile", name);
        this.render();
    }

    async _onLoadPreset(event, target) {
        const selectEl = this.element.querySelector(".preset-select");
        if (!selectEl) return;
        const profileName = selectEl.value;

        const confirm = await showStoreDialog({
            title: "Load Profile", icon: "fas fa-folder-open",
            headerText: "Load Profile", headerColor: "#D4AF37",
            message: `Are you sure you want to load the profile <b>"${profileName}"</b>?`,
            description: "This will overwrite current store settings."
        });
        if (!confirm) return;

        await this.applyProfileByName(profileName);
        this.render();
    }

    async applyProfileByName(profileName) {
        const factoryDefault = {
            storeName: "D&D 5e: Store", priceModifier: 100,
            allowedRarities: {}, hiddenCategories: {}, customCompendiums: [],
            priceOverrides: {}, saleDiscount: 10, saleItems: {},
            hiddenItems: {}, blockedSaleItems: {}, blockedPurchaseItems: {},
            lockedItems: {}, epicItems: {}, epicIcon: "fa-star",
            epicColor: "#9b59b6", epicLabel: "Epic", epicEffect: "shine",
            partyActorId: "", customTabName: "General",
            customTabCompendiums: ["dnd5e-store.general-items"],
            customTabRarityGroup: true, useDefaultCompendiums: true,
            sellRatio: 0.5, stockEnabled: false, showStockQuantity: true,
            randomizerSettings: {},
            currencyMode: "all", singleCurrency: "gp",
            includeElectrum: false, useRarityFallbackPrices: true,
            stackPurchases: true,
            vendorName: "", vendorDescription: "", vendorImage: "", vendorActorId: "",
            vendorGoldEnabled: false, vendorGoldReserve: 0,
            vendorRelationships: {},
            vendorRelationLevels: { "-2": 25, "-1": 10, "0": 0, "1": 10, "2": 25 },
            vendorCharismaEnabled: false, vendorCharismaModifier: 1.5, vendorCharismaSource: "cha"
        };

        let profileData;
        if (profileName === "Default") {
            profileData = factoryDefault;
        } else {
            const profiles = game.settings.get(MODULE_ID, "storeProfiles") || {};
            if (profiles[profileName]) {
                profileData = profiles[profileName];
            } else if (SHOP_PRESETS[profileName]) {
                profileData = {
                    ...factoryDefault,
                    // Preserve the world's configured party actor & currency settings when loading a starter preset
                    partyActorId: game.settings.get(MODULE_ID, "partyActorId") || "",
                    currencyMode: game.settings.get(MODULE_ID, "currencyMode") || "all",
                    singleCurrency: game.settings.get(MODULE_ID, "singleCurrency") || "gp",
                    includeElectrum: game.settings.get(MODULE_ID, "includeElectrum") ?? false,
                    ...foundry.utils.deepClone(SHOP_PRESETS[profileName])
                };
            } else {
                ui.notifications.error(`Profile "${profileName}" not found.`);
                return;
            }
        }

        const settingsToUpdate = [
            "storeName", "priceModifier", "allowedRarities", "hiddenCategories",
            "customCompendiums", "priceOverrides", "saleDiscount", "saleItems",
            "hiddenItems", "blockedSaleItems", "blockedPurchaseItems", "lockedItems",
            "epicItems", "epicIcon", "epicColor", "epicLabel", "epicEffect",
            "partyActorId", "customTabName", "customTabCompendiums", "customTabRarityGroup",
            "useDefaultCompendiums", "sellRatio", "stockEnabled", "showStockQuantity", "randomizerSettings",
            "currencyMode", "singleCurrency", "includeElectrum", "useRarityFallbackPrices",
            "stackPurchases",
            "vendorName", "vendorDescription", "vendorImage", "vendorActorId",
            "vendorGoldEnabled", "vendorGoldReserve",
            "vendorRelationships", "vendorRelationLevels",
            "vendorCharismaEnabled", "vendorCharismaModifier", "vendorCharismaSource"
        ];

        for (const key of settingsToUpdate) {
            if (profileData.hasOwnProperty(key)) await game.settings.set(MODULE_ID, key, profileData[key]);
        }
        await game.settings.set(MODULE_ID, "currentProfile", profileName);

        if (game.user.isGM) {
            await StockManager.initializeStockData();
        }
    }

    async _onDeletePreset(event, target) {
        const selectEl = this.element.querySelector(".preset-select");
        if (!selectEl) return;
        const profileName = selectEl.value;
        if (profileName === "Default") return ui.notifications.warn("You cannot delete the Default profile.");

        const profiles = foundry.utils.deepClone(game.settings.get(MODULE_ID, "storeProfiles") || {});
        if (!profiles[profileName]) {
            if (SHOP_PRESETS[profileName]) {
                return ui.notifications.warn(`"${profileName}" is a built-in starter preset and cannot be deleted.`);
            }
            return;
        }

        const confirm = await showStoreDialog({
            title: "Delete Profile", icon: "fas fa-trash",
            headerText: "Delete Profile", headerColor: "#D32F2F",
            message: `Are you sure you want to delete the profile <b>"${profileName}"</b>?`,
            description: "This action cannot be undone."
        });
        if (!confirm) return;

        delete profiles[profileName];
        await game.settings.set(MODULE_ID, "storeProfiles", profiles);
        await StockManager.clearProfileStock(profileName);
        await game.settings.set(MODULE_ID, "currentProfile", "Default");
        this.render();
    }

    // --- Per-Item Toggle Actions ---

    async _onPriceOverrideChange(event) {
        event.preventDefault();
        const input = event.currentTarget;
        const itemName = input.dataset.name;
        const trimmed = input.value.trim();
        const overrides = foundry.utils.deepClone(game.settings.get(MODULE_ID, "priceOverrides") || {});

        if (trimmed === "") {
            delete overrides[itemName];
            input.dataset.prevValue = "";
            await game.settings.set(MODULE_ID, "priceOverrides", overrides);
            return;
        }

        const parsed = parsePriceInput(trimmed);
        if (parsed === null || parsed < 0) {
            ui.notifications.warn(`Invalid price "${trimmed}" (use e.g. 15 gp, 5 sp, or a number).`);
            input.value = input.dataset.prevValue ?? "";
            return;
        }

        overrides[itemName] = parsed;
        input.dataset.prevValue = formatInputPrice(parsed);
        await game.settings.set(MODULE_ID, "priceOverrides", overrides);
    }

    async _onResetPrice(event, target) {
        const itemName = target.dataset.name;
        const overrides = foundry.utils.deepClone(game.settings.get(MODULE_ID, "priceOverrides"));
        if (overrides.hasOwnProperty(itemName)) {
            delete overrides[itemName];
            await game.settings.set(MODULE_ID, "priceOverrides", overrides);
        }
    }

    async _onToggleSale(event, target) {
        const itemName = target.dataset.name;
        const saleItems = foundry.utils.deepClone(game.settings.get(MODULE_ID, "saleItems"));
        if (saleItems[itemName]) { delete saleItems[itemName]; } else { saleItems[itemName] = true; }
        await game.settings.set(MODULE_ID, "saleItems", saleItems);
        this.render();
    }

    async _onToggleHidden(event, target) {
        const itemName = target.dataset.name;
        const hiddenItems = foundry.utils.deepClone(game.settings.get(MODULE_ID, "hiddenItems"));
        if (hiddenItems[itemName]) { delete hiddenItems[itemName]; } else { hiddenItems[itemName] = true; }
        await game.settings.set(MODULE_ID, "hiddenItems", hiddenItems);
        this.render();
    }

    async _onToggleBlockSale(event, target) {
        const itemName = target.dataset.name;
        const blockedSaleItems = foundry.utils.deepClone(game.settings.get(MODULE_ID, "blockedSaleItems"));
        if (blockedSaleItems[itemName]) { delete blockedSaleItems[itemName]; } else { blockedSaleItems[itemName] = true; }
        await game.settings.set(MODULE_ID, "blockedSaleItems", blockedSaleItems);
        this.render();
    }

    async _onToggleBlockPurchase(event, target) {
        const itemName = target.dataset.name;
        const blockedPurchaseItems = foundry.utils.deepClone(game.settings.get(MODULE_ID, "blockedPurchaseItems"));
        if (blockedPurchaseItems[itemName]) { delete blockedPurchaseItems[itemName]; } else { blockedPurchaseItems[itemName] = true; }
        await game.settings.set(MODULE_ID, "blockedPurchaseItems", blockedPurchaseItems);
        this.render();
    }

    async _onToggleLock(event, target) {
        const itemName = target.dataset.name;
        const lockedItems = foundry.utils.deepClone(game.settings.get(MODULE_ID, "lockedItems"));
        if (lockedItems[itemName]) { delete lockedItems[itemName]; } else { lockedItems[itemName] = true; }
        await game.settings.set(MODULE_ID, "lockedItems", lockedItems);
        this.render();
    }

    async _onToggleEpic(event, target) {
        const itemName = target.dataset.name;
        const epicItems = foundry.utils.deepClone(game.settings.get(MODULE_ID, "epicItems"));
        if (epicItems[itemName]) { delete epicItems[itemName]; } else { epicItems[itemName] = true; }
        await game.settings.set(MODULE_ID, "epicItems", epicItems);
        this.render();
    }

    // --- Bulk Actions ---

    async _getCurrentTabItemNames() {
        const itemNames = [];
        const rows = this.element.querySelectorAll(`.tab[data-tab="${this.activeTab}"] .store-row`);
        rows.forEach(row => { const btn = row.querySelector("[data-name]"); if (btn) itemNames.push(btn.dataset.name); });
        return itemNames;
    }

    async _onMarkAllOnSale(event, target) {
        const itemNames = await this._getCurrentTabItemNames();
        const saleItems = foundry.utils.deepClone(game.settings.get(MODULE_ID, "saleItems"));
        itemNames.forEach(name => saleItems[name] = true);
        await game.settings.set(MODULE_ID, "saleItems", saleItems);
    }

    async _onRemoveAllFromSale(event, target) {
        const itemNames = await this._getCurrentTabItemNames();
        const saleItems = foundry.utils.deepClone(game.settings.get(MODULE_ID, "saleItems"));
        itemNames.forEach(name => delete saleItems[name]);
        await game.settings.set(MODULE_ID, "saleItems", saleItems);
    }

    async _onShowAllItems(event, target) {
        const itemNames = await this._getCurrentTabItemNames();
        const hiddenItems = foundry.utils.deepClone(game.settings.get(MODULE_ID, "hiddenItems"));
        itemNames.forEach(name => delete hiddenItems[name]);
        await game.settings.set(MODULE_ID, "hiddenItems", hiddenItems);
    }

    async _onHideAllItems(event, target) {
        const itemNames = await this._getCurrentTabItemNames();
        const hiddenItems = foundry.utils.deepClone(game.settings.get(MODULE_ID, "hiddenItems"));
        itemNames.forEach(name => hiddenItems[name] = true);
        await game.settings.set(MODULE_ID, "hiddenItems", hiddenItems);
    }

    async _onMakeAllPurchasable(event, target) {
        const itemNames = await this._getCurrentTabItemNames();
        const blockedPurchaseItems = foundry.utils.deepClone(game.settings.get(MODULE_ID, "blockedPurchaseItems"));
        itemNames.forEach(name => delete blockedPurchaseItems[name]);
        await game.settings.set(MODULE_ID, "blockedPurchaseItems", blockedPurchaseItems);
    }

    async _onDisableAllPurchase(event, target) {
        const itemNames = await this._getCurrentTabItemNames();
        const blockedPurchaseItems = foundry.utils.deepClone(game.settings.get(MODULE_ID, "blockedPurchaseItems"));
        itemNames.forEach(name => blockedPurchaseItems[name] = true);
        await game.settings.set(MODULE_ID, "blockedPurchaseItems", blockedPurchaseItems);
    }

    async _onMakeAllSellable(event, target) {
        const itemNames = await this._getCurrentTabItemNames();
        const blockedSaleItems = foundry.utils.deepClone(game.settings.get(MODULE_ID, "blockedSaleItems"));
        itemNames.forEach(name => delete blockedSaleItems[name]);
        await game.settings.set(MODULE_ID, "blockedSaleItems", blockedSaleItems);
    }

    async _onDisableAllSale(event, target) {
        const itemNames = await this._getCurrentTabItemNames();
        const blockedSaleItems = foundry.utils.deepClone(game.settings.get(MODULE_ID, "blockedSaleItems"));
        itemNames.forEach(name => blockedSaleItems[name] = true);
        await game.settings.set(MODULE_ID, "blockedSaleItems", blockedSaleItems);
    }

    async _onLockAllItems(event, target) {
        const itemNames = await this._getCurrentTabItemNames();
        const lockedItems = foundry.utils.deepClone(game.settings.get(MODULE_ID, "lockedItems"));
        itemNames.forEach(name => lockedItems[name] = true);
        await game.settings.set(MODULE_ID, "lockedItems", lockedItems);
    }

    async _onUnlockAllItems(event, target) {
        const itemNames = await this._getCurrentTabItemNames();
        const lockedItems = foundry.utils.deepClone(game.settings.get(MODULE_ID, "lockedItems"));
        itemNames.forEach(name => delete lockedItems[name]);
        await game.settings.set(MODULE_ID, "lockedItems", lockedItems);
    }

    async _onResetAllPrices(event, target) {
        try {
            await game.settings.set(MODULE_ID, "priceOverrides", {});
        } catch (err) {
            console.error(`${MODULE_ID} | Failed to reset all prices`, err);
            ui.notifications.error("Failed to reset all prices.");
        }
    }
}
