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
    RARITY_KEYS,
    RARITY_CONFIG,
    DEFAULT_ALLOWED_RARITIES,
    SHOP_PRESETS,
    SELL_TAB,
    PARTY_SELL_TAB,
    NEGOTIATION_FLAG_KEY
} from "./store-constants.js";
import {
    getCurrencyRatesCp,
    getCurrencyMode,
    getSingleCurrency,
    getDefaultCompendiumPacks,
    getValidItemTypes,
    classifyItemCategory,
    matchesCustomCategory,
    isArmorItem,
    getItemRarity,
    itemPriceToCp,
    getUnitPriceCp,
    normalizePriceCp,
    getItemHeader,
    formatInputPrice,
    parsePriceInput,
    getActorWealth,
    getEpicTextColor,
    getEpicBgColor,
    showStoreDialog,
    getUnidentifiedDisplayData,
    escapeHtml
} from "./store-utils.js";
import {
    getActorNegotiationScore,
    getRelationMultiplier,
    getCharismaMultiplier
} from "./vendor-pricing.js";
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
    getEquippedItem
} from "./item-comparison.js";
import { CompendiumCache, buildStoreCatalogIndex } from "./item-catalog.js";
import { TooltipManager } from "./store-tooltips.js";
import {
    applyProfileByName,
    openSavePresetDialog,
    openLoadPresetDialog,
    openDeletePresetDialog
} from "./store-profiles.js";
import {
    executePurchase,
    handleBuyItem,
    handleSellItem,
    handleSellPartyItem,
    handleBuybackItem,
    handleTransferFunds,
    handleNegotiateItem,
    handleCancelNegotiation
} from "./store-transactions.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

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
        /** @type {TooltipManager} */
        this._tooltips = new TooltipManager();
        /** @type {number|null} Debounce timer for cross-tab search re-renders */
        this._searchAllDebounce = null;
        /** @type {boolean} Whether to restore search input focus after a cross-tab search render */
        this._restoreSearchFocus = false;

        this.options.window.title = game.settings.get(MODULE_ID, "storeName");

        // Listen for actor item updates to refresh compare buttons
        this._onActorItemUpdate = (item, changes) => {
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
        this._tooltips.clearAll();
        super._onClose?.(options);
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

    // --- Item Data Builders ---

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
        const hasItem = Boolean(hasActor && userActor.items?.some(i => i.name === doc.name));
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
                const pct = parseInt(relationLevels[String(level)], 10) || 0;
                finalPrice = normalizePriceCp(finalPrice * getRelationMultiplier(level, pct), { rounding: "ceil" });
            }
        }

        // Charisma / Persuasion modifier — applied after relationship modifier, non-GM players only
        if (!isGMUser && hasActor && userActor && vendorCharismaEnabled) {
            const negotiationScore = getActorNegotiationScore(userActor, vendorCharismaSource);
            if (negotiationScore !== 0 && vendorCharismaModifier > 0) {
                const charismaMultiplier = getCharismaMultiplier(negotiationScore, vendorCharismaModifier);
                const adjusted = normalizePriceCp(finalPrice * charismaMultiplier, { rounding: "ceil" });
                const rates = getCurrencyRatesCp();
                const minUnit = currencyMode === "single"
                    ? (rates[singleCurrency] ?? rates.gp)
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
            epicIcon,
            epicColor,
            epicLabel,
            epicTextColor: getEpicTextColor(epicColor),
            epicBgColor: epicItems[doc.name] ? getEpicBgColor(epicColor) : null,
            epicEffect,
            isFavorited: !isGM && !!favoritedItems[doc.name]
        };
    }

    /**
     * Unified sell-list builder shared by "My Inventory" and "Party Inventory" tabs.
     */
    async _buildInventorySellItems(actor, {
        sellRatio, blockedSaleItems, priceOverrides, priceMod,
        useDefaultCompendiums, customCompendiums, customTabCompendiums
    }) {
        const catalogIndex = await buildStoreCatalogIndex({
            priceMod, priceOverrides, useDefaultCompendiums, customCompendiums, customTabCompendiums
        });
        const validTypes = getValidItemTypes();

        const sellItems = [];
        const unpricedItems = [];

        for (const ownedItem of actor.items) {
            const entry = catalogIndex.get(ownedItem.name);
            const isSaleBlocked = !!blockedSaleItems[ownedItem.name];
            const {
                isUnidentified,
                name: displayName,
                img: displayImg,
                maskedDescription
            } = getUnidentifiedDisplayData(ownedItem);

            if (!entry) {
                if (!validTypes.includes(ownedItem.type)) continue;

                const rawUnitCp = getUnitPriceCp(ownedItem);
                const fallbackDesc = maskedDescription ?? cleanDescriptionString(ownedItem.system?.description?.value ?? "");

                if (!rawUnitCp) {
                    unpricedItems.push({
                        name: displayName,
                        img: displayImg,
                        sellPrice: 0,
                        noPrice: true,
                        canSell: !isSaleBlocked,
                        isSaleBlocked,
                        catalogUuid: null,
                        description: fallbackDesc,
                        itemId: ownedItem.id,
                        quantity: ownedItem.system.quantity ?? 1
                    });
                    continue;
                }

                const basePrice = normalizePriceCp(Math.ceil(rawUnitCp * priceMod), { rounding: "ceil" });
                const sellPrice = normalizePriceCp(basePrice * sellRatio, { rounding: "floor" });

                sellItems.push({
                    name: displayName,
                    img: displayImg,
                    sellPrice,
                    canSell: !isSaleBlocked,
                    isSaleBlocked,
                    catalogUuid: null,
                    description: fallbackDesc,
                    itemId: ownedItem.id,
                    quantity: ownedItem.system.quantity ?? 1
                });
                continue;
            }

            const unitBasePrice = entry.unitBasePrice ?? entry.basePrice;
            const sellPrice = normalizePriceCp(unitBasePrice * sellRatio, { rounding: "floor" });

            sellItems.push({
                name: displayName,
                img: isUnidentified ? displayImg : (ownedItem.img || entry.img),
                sellPrice,
                canSell: !isSaleBlocked,
                isSaleBlocked,
                catalogUuid: entry.uuid,
                description: maskedDescription ?? (entry.description || ""),
                itemId: ownedItem.id,
                quantity: ownedItem.system.quantity ?? 1
            });
        }

        this._sortItems(sellItems);
        unpricedItems.sort((a, b) => a.name.localeCompare(b.name));
        return { items: sellItems, unpriced: unpricedItems };
    }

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

                    const cleanBasePrice = normalizePriceCp(Math.ceil(itemPriceToCp(doc) * priceMod), { rounding: "ceil" });
                    let basePrice = cleanBasePrice;
                    let isOverridden = false;

                    if (Object.prototype.hasOwnProperty.call(priceOverrides, doc.name)) {
                        basePrice = priceOverrides[doc.name];
                        isOverridden = (basePrice !== cleanBasePrice);
                    }

                    const header = getItemHeader(doc);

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

                    const { maskedDescription } = getUnidentifiedDisplayData(doc);
                    if (maskedDescription !== null) {
                        itemData.description = cleanDescriptionString(maskedDescription);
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
            packsToScan.map(async (packInfo) => ({
                packInfo,
                docs: await CompendiumCache.getPackDocuments(packInfo.id)
            }))
        );

        const seenNames = new Set();

        for (const { packInfo, docs } of packResults) {
            for (const doc of docs) {
                if (packInfo.isDefault) {
                    if (!validTypes.includes(doc.type)) continue;
                    if (classifyItemCategory(doc) !== cat.key) continue;
                } else {
                    if (!matchesCustomCategory(doc, cat.key)) continue;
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

                if (Object.prototype.hasOwnProperty.call(priceOverrides, doc.name)) {
                    basePrice = priceOverrides[doc.name];
                    isOverridden = (basePrice !== cleanBasePrice);
                }

                const header = getItemHeader(doc);
                const canCompare = !isGM && hasActor && isComparableCategory(cat.id);
                const hasEquippedItem = canCompare && !!getEquippedItem(userActor, cat.id, doc);

                const stockFields = this._getStockFields(doc.uuid, stockEnabled, showStockQuantity, stockMap);
                const itemData = this._buildItemData(doc, {
                    ...sharedOpts, basePrice, isOverridden, header,
                    canCompare, hasEquippedItem, compareCategory: canCompare ? cat.id : null
                });

                const { maskedDescription } = getUnidentifiedDisplayData(doc);
                if (maskedDescription !== null) {
                    itemData.description = cleanDescriptionString(maskedDescription);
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

    async _prepareContext(_options) {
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
        const profileKeys = [...new Set(["Default", ...Object.keys(SHOP_PRESETS), ...Object.keys(storeProfiles)])];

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

        Object.assign(context, {
            vendorName,
            vendorImage,
            vendorDescription: vendorDescRaw,
            vendorDescriptionAttr: (vendorDescRaw || "").replace(/"/g, "&quot;"),
            vendorRelationLabel,
            vendorRelationColor,
            hasVendorIdentity: !!vendorName
        });

        // Use nullish coalescing (`??`) so valid 0% values are preserved
        const priceMod = (game.settings.get(MODULE_ID, "priceModifier") ?? 100) / 100;
        const sellRatio = game.settings.get(MODULE_ID, "sellRatio") ?? 0.5;
        const saleDiscount = game.settings.get(MODULE_ID, "saleDiscount") ?? 10;
        const allowedRarities = game.settings.get(MODULE_ID, "allowedRarities") || {};
        const hiddenCategories = game.settings.get(MODULE_ID, "hiddenCategories") || {};
        const customCompendiums = game.settings.get(MODULE_ID, "customCompendiums") || [];
        const priceOverrides = game.settings.get(MODULE_ID, "priceOverrides") || {};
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

        const stockEnabled = Boolean(game.settings.get(MODULE_ID, "stockEnabled")) && !!partyActor;
        const showStockQuantity = game.settings.get(MODULE_ID, "showStockQuantity") ?? true;
        const stockMap = stockEnabled ? StockManager.getStockMap() : {};

        const negotiationsEnabled = Boolean(game.settings.get(MODULE_ID, "negotiationsEnabled")) && !!partyActor;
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

        if (customTabCompendiums.some(p => p && p.trim() !== "")) {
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

        if (categories.length > 0 && !categories.find(c => c.id === this.activeTab)) {
            this.activeTab = categories[0].id;
            context.activeTab = this.activeTab;
        }

        const collectArgs = {
            isGM, userActor, hasActor, sharedOpts, priceMod, priceOverrides,
            hiddenItems, allowedRarities, customCompendiums, customTabCompendiums,
            useDefaultCompendiums, validTypes, stockEnabled, showStockQuantity, stockMap
        };

        const sellArgs = {
            sellRatio, blockedSaleItems, priceOverrides, priceMod,
            useDefaultCompendiums, customCompendiums, customTabCompendiums
        };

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
                const { items, unpriced } = await this._buildInventorySellItems(userActor, sellArgs);
                context.sellItems = items;
                context.sellItemsUnpriced = unpriced;
                context.tabs["sell"] = [];
                continue;
            }

            if (cat.id === "party-sell") {
                const { items, unpriced } = await this._buildInventorySellItems(partyActor, sellArgs);
                context.partySellItems = items;
                context.partySellItemsUnpriced = unpriced;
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
                        allGroups.push({ id: `search-${shopCat.id}`, label: `${shopCat.label}`, items: matching });
                    }
                }

                context.tabs[cat.id] = isGM ? this._separateHiddenGroup(allGroups, true) : allGroups;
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

            context.tabs[cat.id] = this._groupStandardItems(items, isGM);
        }

        return context;
    }

    _groupStandardItems(items, isGM) {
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

        return isGM ? this._separateHiddenGroup(standardGroups, true) : standardGroups;
    }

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

    // --- _onRender & DOM Setup ---

    _onRender(context, options) {
        this._tooltips.clearAll();
        super._onRender(context, options);
        const html = this.element;

        if (this.window?.title) {
            this.window.title.textContent = this.options.window.title;
        }

        this._setupSearchInputs(html);
        this._setupSortSelects(html);
        this._setupSliders(html);
        this._setupPriceInputs(html);
        this._setupStockInputs(html);
        this._setupItemImages(html);
        this._tooltips.bindAll(html);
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
        html.querySelectorAll(".store-search").forEach(searchInput => {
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
        html.querySelectorAll(".store-sort-select").forEach(select => {
            select.value = this.sortBy;
            select.addEventListener("change", (e) => {
                this.sortBy = e.target.value || "name";
                this.render();
            });
        });
    }

    _setupSliders(html) {
        html.querySelectorAll("input[type='range']").forEach(range => {
            const display = range.nextElementSibling;
            if (display?.classList.contains("range-value")) {
                range.addEventListener("input", (e) => { display.innerText = `${e.target.value}%`; });
            }
        });
    }

    _setupPriceInputs(html) {
        html.querySelectorAll(".gm-price-input").forEach(input => {
            input.dataset.prevValue = input.value;
            input.addEventListener("focus", () => { input.dataset.prevValue = input.value; });
            input.addEventListener("change", this._onPriceOverrideChange.bind(this));
        });
    }

    _setupStockInputs(html) {
        html.querySelectorAll(".gm-stock-input").forEach(input => {
            input.addEventListener("change", async (e) => {
                const itemUuid = e.target.dataset.uuid;
                const value = e.target.value.trim();
                if (value === "" || value === "\u221E") {
                    await StockManager.setStock(itemUuid, 0, true);
                } else {
                    const qty = parseInt(value, 10);
                    if (!isNaN(qty) && qty >= 0) await StockManager.setStock(itemUuid, qty, false);
                }
            });
        });
    }

    _setupItemImages(html) {
        html.querySelectorAll(".item-image").forEach(img => {
            img.addEventListener("click", async (e) => {
                const uuid = e.currentTarget.dataset.uuid;
                if (!uuid) return;
                const doc = await fromUuid(uuid);
                if (doc?.sheet) doc.sheet.render(true);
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
        tabContent.querySelectorAll(".store-row").forEach(row => {
            const name = row.querySelector(".store-item-name")?.innerText.toLowerCase() ?? "";
            const matchesSearch = name.includes(query);
            const matchesFav = !this.showFavoritesOnly || row.dataset.itemName === undefined || !!favs[row.dataset.itemName];
            const matchesAffordable = !this.filterAffordable || row.dataset.affordable === undefined || row.dataset.affordable === "true";
            const matchesProficient = !this.filterProficient || row.dataset.proficient === undefined || row.dataset.proficient !== "false";
            const matchesInStock = !this.filterInStock || row.dataset.inStock === undefined || row.dataset.inStock !== "false";
            row.style.display = (matchesSearch && matchesFav && matchesAffordable && matchesProficient && matchesInStock)
                ? "flex"
                : "none";
        });

        tabContent.querySelectorAll(".rarity-group").forEach(group => {
            const groupRows = group.querySelectorAll(".store-row");
            if (groupRows.length === 0) return;
            const hasVisible = Array.from(groupRows).some(r => r.style.display !== "none");
            group.style.display = hasVisible ? "" : "none";
        });
    }

    _onClearSearch(_event, target) {
        this.searchQuery = "";
        const input = target.closest(".search-container")?.querySelector(".store-search");
        if (input) input.value = "";
        if (this.searchAllTabs && this.activeTab !== "sell" && this.activeTab !== "party-sell") {
            this.render();
            return;
        }
        const tabContent = target.closest(".tab");
        if (tabContent) this._applyRowFilters(tabContent);
    }

    // --- Favorites & Quick Filters ---

    async _onToggleFavorite(_event, target) {
        const itemName = target.dataset.itemName;
        if (!itemName) return;

        const current = foundry.utils.deepClone(game.user.getFlag(MODULE_ID, "favorites") ?? {});
        const nextState = !current[itemName];
        current[itemName] = nextState;

        await game.user.setFlag(MODULE_ID, "favorites", current);
        this.favoritedItems = current;
        target.classList.toggle("active", nextState);

        if (this.showFavoritesOnly) {
            const tabContent = target.closest(".tab");
            if (tabContent) this._applyRowFilters(tabContent);
        }
    }

    _toggleQuickFilter(prop, target) {
        this[prop] = !this[prop];
        target.classList.toggle("active", this[prop]);
        const tabContent = target.closest(".tab");
        if (tabContent) this._applyRowFilters(tabContent);
    }

    _onToggleFavoriteFilter(_event, target)   { this._toggleQuickFilter("showFavoritesOnly", target); }
    _onToggleAffordableFilter(_event, target) { this._toggleQuickFilter("filterAffordable", target); }
    _onToggleProficientFilter(_event, target) { this._toggleQuickFilter("filterProficient", target); }
    _onToggleInStockFilter(_event, target)    { this._toggleQuickFilter("filterInStock", target); }

    _onToggleSearchAll(_event, target) {
        this.searchAllTabs = !this.searchAllTabs;
        target.classList.toggle("active", this.searchAllTabs);
        if (this.searchQuery.trim().length > 0 && this.activeTab !== "sell" && this.activeTab !== "party-sell") {
            this._restoreSearchFocus = true;
            this.render();
        }
    }

    // --- Delegated Transactions & Negotiations ---

    _executePurchase(params)                { return executePurchase(this, params); }
    _onBuyItem(event, target)               { return handleBuyItem(this, event, target); }
    _onSellItem(event, target)              { return handleSellItem(this, event, target); }
    _onSellPartyItem(event, target)         { return handleSellPartyItem(this, event, target); }
    _onBuybackItem(event, target)           { return handleBuybackItem(this, event, target); }
    _onTransferFunds(event, target)         { return handleTransferFunds(this, event, target); }
    _onNegotiateItem(event, target)         { return handleNegotiateItem(this, event, target); }
    _onCancelNegotiation(event, target)     { return handleCancelNegotiation(this, event, target); }

    // --- Delegated Profiles & GM Windows ---

    applyProfileByName(profileName)         { return applyProfileByName(profileName); }
    _onSavePreset()                         { return openSavePresetDialog(this); }
    _onLoadPreset()                         { return openLoadPresetDialog(this); }
    _onDeletePreset()                       { return openDeletePresetDialog(this); }
    _onOpenConfig()                         { new StoreConfig().render(true); }
    _onOpenRandomizer()                     { new StoreRandomizer().render(true); }
    _onShowToAll()                          { globalThis.Store.Show(); }

    async _onShowToPlayer() {
        const players = game.users.filter(u => !u.isGM && u.active);
        if (players.length === 0) return ui.notifications.warn("No active players.");
        const options = players
            .map(p => `<option value="${escapeHtml(p.name)}">${escapeHtml(p.name)}</option>`)
            .join("");
        const selectHtml = `<div class="store-dialog-input-group"><label>Select Player:</label><select name="targetPlayer" style="width:100%">${options}</select></div>`;

        const result = await showStoreDialog({
            title: "Show Store to Player",
            icon: "fas fa-share",
            headerText: "Share Store",
            headerColor: "#D4AF37",
            message: "Select which player should receive the store window.",
            customContent: selectHtml,
            buttons: { confirm: "Show", confirmIcon: "fas fa-share" }
        });
        if (result.confirmed && result.formData?.targetPlayer) {
            await globalThis.Store.Show({ username: result.formData.targetPlayer });
        }
    }

    // --- Per-Item GM Toggles & Bulk Actions ---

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

    async _onResetPrice(_event, target) {
        const itemName = target.dataset.name;
        const overrides = foundry.utils.deepClone(game.settings.get(MODULE_ID, "priceOverrides") || {});
        if (Object.prototype.hasOwnProperty.call(overrides, itemName)) {
            delete overrides[itemName];
            await game.settings.set(MODULE_ID, "priceOverrides", overrides);
        }
    }

    async _toggleItemSetting(settingKey, itemName) {
        if (!itemName) return;
        const map = foundry.utils.deepClone(game.settings.get(MODULE_ID, settingKey) || {});
        if (map[itemName]) delete map[itemName];
        else map[itemName] = true;
        await game.settings.set(MODULE_ID, settingKey, map);
    }

    _onToggleSale(_event, target)          { return this._toggleItemSetting("saleItems", target.dataset.name); }
    _onToggleHidden(_event, target)        { return this._toggleItemSetting("hiddenItems", target.dataset.name); }
    _onToggleBlockSale(_event, target)     { return this._toggleItemSetting("blockedSaleItems", target.dataset.name); }
    _onToggleBlockPurchase(_event, target) { return this._toggleItemSetting("blockedPurchaseItems", target.dataset.name); }
    _onToggleLock(_event, target)          { return this._toggleItemSetting("lockedItems", target.dataset.name); }
    _onToggleEpic(_event, target)          { return this._toggleItemSetting("epicItems", target.dataset.name); }

    _getCurrentTabItemNames() {
        const itemNames = [];
        this.element?.querySelectorAll(`.tab[data-tab="${this.activeTab}"] .store-row`).forEach(row => {
            const btn = row.querySelector("[data-name]");
            if (btn) itemNames.push(btn.dataset.name);
        });
        return itemNames;
    }

    async _bulkUpdateTabSetting(settingKey, enabled) {
        const itemNames = this._getCurrentTabItemNames();
        const map = foundry.utils.deepClone(game.settings.get(MODULE_ID, settingKey) || {});
        for (const name of itemNames) {
            if (enabled) map[name] = true;
            else delete map[name];
        }
        await game.settings.set(MODULE_ID, settingKey, map);
    }

    _onMarkAllOnSale()       { return this._bulkUpdateTabSetting("saleItems", true); }
    _onRemoveAllFromSale()   { return this._bulkUpdateTabSetting("saleItems", false); }
    _onShowAllItems()        { return this._bulkUpdateTabSetting("hiddenItems", false); }
    _onHideAllItems()        { return this._bulkUpdateTabSetting("hiddenItems", true); }
    _onMakeAllPurchasable()  { return this._bulkUpdateTabSetting("blockedPurchaseItems", false); }
    _onDisableAllPurchase()  { return this._bulkUpdateTabSetting("blockedPurchaseItems", true); }
    _onMakeAllSellable()     { return this._bulkUpdateTabSetting("blockedSaleItems", false); }
    _onDisableAllSale()      { return this._bulkUpdateTabSetting("blockedSaleItems", true); }
    _onLockAllItems()        { return this._bulkUpdateTabSetting("lockedItems", true); }
    _onUnlockAllItems()      { return this._bulkUpdateTabSetting("lockedItems", false); }

    async _onResetAllPrices() {
        try {
            await game.settings.set(MODULE_ID, "priceOverrides", {});
        } catch (err) {
            console.error(`${MODULE_ID} | Failed to reset all prices`, err);
            ui.notifications.error("Failed to reset all prices.");
        }
    }
}