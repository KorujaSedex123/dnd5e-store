/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

import { StockManager } from "./stock-manager.js";
import { CompendiumCache } from "./item-catalog.js";
import {
    MODULE_ID,
    STANDARD_CATEGORIES,
    CATEGORY_ITEM_TYPES,
    RARITY_KEYS,
    RARITY_CONFIG,
    DEFAULT_ALLOWED_RARITIES,
    getExcludedSystemPacks,
    CATEGORY_ICONS,
    VENDOR_RELATION_LEVELS
} from "./store-constants.js";
import {
    CURRENCY_KEYS,
    CURRENCY_LABELS,
    getDnD5eRulesVersion,
    getDefaultCompendiumPacks,
    getValidItemTypes,
    classifyItemCategory,
    matchesCustomCategory,
    getItemRarity,
    formatInputPrice,
    parsePriceInput,
    showStoreDialog
} from "./store-utils.js";
import {
    getActorNegotiationScore,
    getRelationMultiplier,
    getCharismaMultiplier,
    formatRelationBadge,
    formatCharismaBadge,
    formatTotalBadge
} from "./vendor-pricing.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

function _parseNonNegativeInt(val, fallback) {
    const parsed = parseInt(val, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/**
 * GM Configuration Application (Application V2)
 */
export class StoreConfig extends HandlebarsApplicationMixin(ApplicationV2) {
    constructor(options) {
        super(options);
        const savedTab = game.user.getFlag(MODULE_ID, "configTab") ?? "general";
        this.currentTab = savedTab === "tiers" ? "rarities" : savedTab;
    }

    static DEFAULT_OPTIONS = {
        id: "dnd5e-store-config",
        tag: "form",
        window: { title: "Store Configuration (GM)", icon: "fas fa-cogs", resizable: true },
        position: { width: 780, height: 740 },
        form: { handler: StoreConfig.prototype._updateSettings, closeOnSubmit: true },
        actions: {
            addCompendium: StoreConfig.prototype._onAddCompendium,
            removeCompendium: StoreConfig.prototype._onRemoveCompendium,
            addCustomTabCompendium: StoreConfig.prototype._onAddCustomTabCompendium,
            removeCustomTabCompendium: StoreConfig.prototype._onRemoveCustomTabCompendium,
            applyStockDefaults: StoreConfig.prototype._onApplyStockDefaults,
            restockAll: StoreConfig.prototype._onRestockAll,
            openInstructions: StoreConfig.prototype._onOpenInstructions
        }
    };

    static BASE_APPLICATION = foundry.applications.api.ApplicationV2;

    static PARTS = { form: { template: "modules/dnd5e-store/templates/store-config.hbs" } };

    async _prepareContext(_options) {
        const priceMod = game.settings.get(MODULE_ID, "priceModifier") ?? 100;
        const saleDiscount = game.settings.get(MODULE_ID, "saleDiscount") ?? 10;
        const sellRatio = game.settings.get(MODULE_ID, "sellRatio") ?? 0.5;

        const allowedRarities = game.settings.get(MODULE_ID, "allowedRarities") || {};
        const hiddenCategories = game.settings.get(MODULE_ID, "hiddenCategories") || {};
        const customCompendiums = game.settings.get(MODULE_ID, "customCompendiums") || [];
        const selectedPartyActor = game.settings.get(MODULE_ID, "partyActorId");

        const storeName = game.settings.get(MODULE_ID, "storeName");
        const customTabName = game.settings.get(MODULE_ID, "customTabName");
        const customTabCompendiums = game.settings.get(MODULE_ID, "customTabCompendiums") || [];
        const customTabRarityGroup = game.settings.get(MODULE_ID, "customTabRarityGroup");
        const useDefaultCompendiums = game.settings.get(MODULE_ID, "useDefaultCompendiums");

        // Ruleset, Currency, Stacking & Merchant Reserve Settings
        const rulesVersion = getDnD5eRulesVersion();
        const currencyMode = game.settings.get(MODULE_ID, "currencyMode") || "all";
        const singleCurrency = game.settings.get(MODULE_ID, "singleCurrency") || "gp";
        const includeElectrum = game.settings.get(MODULE_ID, "includeElectrum") ?? false;
        const useRarityFallbackPrices = game.settings.get(MODULE_ID, "useRarityFallbackPrices") ?? true;
        const stackPurchases = game.settings.get(MODULE_ID, "stackPurchases") ?? true;
        const vendorGoldEnabled = game.settings.get(MODULE_ID, "vendorGoldEnabled") ?? false;
        const vendorGoldReserve = game.settings.get(MODULE_ID, "vendorGoldReserve") ?? 0;
        const vendorGoldReserveInput = formatInputPrice(vendorGoldReserve);
        const currencyOptions = CURRENCY_KEYS.map(k => ({ key: k, label: CURRENCY_LABELS[k] }));
        const rulesVersionLabel = rulesVersion === "legacy" ? "2014 (Legacy)" : "2024 (Modern)";
        const defaultPackNames = getDefaultCompendiumPacks().join(", ");

        // Epic Settings
        const epicIcon = game.settings.get(MODULE_ID, "epicIcon");
        const epicColor = game.settings.get(MODULE_ID, "epicColor");
        const epicLabel = game.settings.get(MODULE_ID, "epicLabel");
        const epicEffect = game.settings.get(MODULE_ID, "epicEffect");

        // Stock System Data
        const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
        const hasPartyActor = !!(partyActorId && game.actors.get(partyActorId));
        const stockEnabled = game.settings.get(MODULE_ID, "stockEnabled");
        const showStockQuantity = game.settings.get(MODULE_ID, "showStockQuantity") ?? true;
        const negotiationsEnabled = game.settings.get(MODULE_ID, "negotiationsEnabled");

        const storeActor = StockManager.getStoreActor();
        const stockKey = StockManager.getStockKey();
        const defaultCategorySettings = StockManager._getDefaultCategorySettings();
        const categoryDefaults = storeActor?.getFlag(MODULE_ID, `${stockKey}.categoryDefaults`) || defaultCategorySettings;

        // D&D 5e uses "group" actors for parties
        const partyActors = game.actors
            .filter(a => a.type === "group")
            .map(a => ({ id: a.id, name: a.name }))
            .sort((a, b) => a.name.localeCompare(b.name));

        // Linked NPC Actor list for Token HUD shop button
        const vendorActorId = game.settings.get(MODULE_ID, "vendorActorId") || "";
        const vendorNpcActors = game.actors
            .filter(a => a.type === "npc")
            .map(a => ({ id: a.id, name: a.name }))
            .sort((a, b) => a.name.localeCompare(b.name));

        // Filter packs concurrently via Promise.all
        const validItemTypes = getValidItemTypes();
        const excludedPacks = getExcludedSystemPacks(rulesVersion);
        const candidatePacks = game.packs.filter(p =>
            p.documentName === "Item" && !excludedPacks.includes(p.collection)
        );

        const packEntries = await Promise.all(
            candidatePacks.map(async (pack) => {
                const index = await pack.getIndex();
                const hasValidType = index.some(entry => validItemTypes.includes(entry.type));
                return hasValidType
                    ? { id: pack.collection, label: `${pack.metadata.label} (${pack.collection})` }
                    : null;
            })
        );
        const availablePacks = packEntries
            .filter(Boolean)
            .sort((a, b) => a.label.localeCompare(b.label));

        // Group / Party Actor Ownership Info (players need at least Observer >= 2)
        let partyActorOwnership = "";
        let partyActorOwnershipOk = false;
        if (selectedPartyActor) {
            const partyActor = game.actors.get(selectedPartyActor);
            if (partyActor) {
                const defaultOwnership = partyActor.ownership.default ?? 0;
                const ownershipLevels = { 0: "None", 1: "Limited", 2: "Observer", 3: "Owner" };
                partyActorOwnership = ownershipLevels[defaultOwnership] || "None";
                partyActorOwnershipOk = defaultOwnership >= 2;
            }
        }

        const allCategories = foundry.utils.deepClone(STANDARD_CATEGORIES);
        if (customTabCompendiums.some(p => p && p.trim() !== "")) {
            allCategories.push({
                id: "custom-tab",
                label: customTabName || "General",
                key: "CustomTab"
            });
        }

        const rarityColumns = RARITY_KEYS.map(k => RARITY_CONFIG[k]);

        const categoryConfigList = allCategories.map(cat => ({
            key: cat.key,
            label: cat.label,
            icon: CATEGORY_ICONS[cat.key] || "fa-box",
            rarities: allowedRarities[cat.key]
                ? { ...DEFAULT_ALLOWED_RARITIES, ...allowedRarities[cat.key] }
                : { ...DEFAULT_ALLOWED_RARITIES },
            isVisible: !hiddenCategories[cat.key]
        }));

        const stockCategoryDefaults = STANDARD_CATEGORIES.map(cat => {
            const defaults = {};
            for (const r of RARITY_KEYS) {
                defaults[r] = categoryDefaults[cat.key]?.[r]
                    ?? defaultCategorySettings[cat.key]?.[r]
                    ?? 0;
            }
            return { key: cat.key, label: cat.label, defaults };
        });

        // Vendor settings — loaded for the Vendor tab
        const vendorName = game.settings.get(MODULE_ID, "vendorName");
        const vendorDescription = game.settings.get(MODULE_ID, "vendorDescription");
        const vendorImage = game.settings.get(MODULE_ID, "vendorImage") ?? "";
        const vendorRelationLevels = game.settings.get(MODULE_ID, "vendorRelationLevels") ||
            { "-2": 25, "-1": 10, "0": 0, "1": 10, "2": 25 };
        const vendorRelationships = foundry.utils.deepClone(
            game.settings.get(MODULE_ID, "vendorRelationships") || {}
        );
        const vendorCharismaEnabled = game.settings.get(MODULE_ID, "vendorCharismaEnabled") ?? false;
        const vendorCharismaModifier = game.settings.get(MODULE_ID, "vendorCharismaModifier") ?? 1.5;
        const vendorCharismaSource = game.settings.get(MODULE_ID, "vendorCharismaSource") || "cha";

        const linkedActors = [];
        const cleanedRelationships = {};

        for (const [actorId, level] of Object.entries(vendorRelationships)) {
            if (game.actors.get(actorId)) cleanedRelationships[actorId] = level;
        }

        for (const user of game.users) {
            const actor = user.character;
            if (!actor) continue;
            const level = cleanedRelationships[actor.id] ?? 0;
            const pct = vendorRelationLevels[String(level)] ?? 0;
            const relationBadge = formatRelationBadge(level, pct);

            let charismaEffect = "—";
            let charismaEffectClass = "effect-neutral";
            let totalEffect = "—";
            let totalEffectClass = "effect-neutral";
            let charismaPctRaw = 0;

            const chaValue = getActorNegotiationScore(actor, "cha");
            const perValue = getActorNegotiationScore(actor, "per");
            const charismaValue = vendorCharismaSource === "per" ? perValue : chaValue;

            if (vendorCharismaEnabled) {
                charismaPctRaw = charismaValue * vendorCharismaModifier;

                const charismaBadge = formatCharismaBadge(charismaValue, charismaPctRaw);
                charismaEffect = charismaBadge.text;
                charismaEffectClass = charismaBadge.className;

                const combinedMultiplier = getRelationMultiplier(level, pct)
                    * getCharismaMultiplier(charismaValue, vendorCharismaModifier);
                const totalBadge = formatTotalBadge((combinedMultiplier - 1) * 100);
                totalEffect = totalBadge.text;
                totalEffectClass = totalBadge.className;
            }

            linkedActors.push({
                id: actor.id,
                name: actor.name,
                img: actor.img,
                relationLevel: level,
                relationEffect: relationBadge.text,
                effectClass: relationBadge.className,
                charismaEffect,
                charismaEffectClass,
                charismaPctRaw,
                charismaValue,
                chaValue,
                perValue,
                totalEffect,
                totalEffectClass
            });
        }
        linkedActors.sort((a, b) => a.name.localeCompare(b.name));

        const vendorRelationLevelsArray = VENDOR_RELATION_LEVELS.map(r => ({
            ...r,
            pct: vendorRelationLevels[String(r.level)] ?? 0
        }));

        return {
            storeName,
            customTabName,
            customTabCompendiums,
            customTabRarityGroup,
            useDefaultCompendiums,
            currencyMode,
            singleCurrency,
            currencyOptions,
            includeElectrum,
            useRarityFallbackPrices,
            stackPurchases,
            vendorGoldEnabled,
            vendorGoldReserve,
            vendorGoldReserveInput,
            vendorActorId,
            vendorNpcActors,
            rulesVersionLabel,
            defaultPackNames,
            priceModifier: priceMod,
            saleDiscount,
            sellRatioPercent: Math.round(sellRatio * 100),
            rarityColumns,
            categories: categoryConfigList,
            customCompendiums,
            availableCategories: STANDARD_CATEGORIES.map(c => c.key),
            availablePacks,
            partyActors,
            selectedPartyActor,
            partyActorOwnership,
            partyActorOwnershipOk,
            stockReady: hasPartyActor,
            activeTab: this.currentTab,
            hasPartyActor,
            stockEnabled,
            showStockQuantity,
            negotiationsEnabled,
            stockCategoryDefaults,
            epicIcon,
            epicColor,
            epicLabel,
            epicEffect,
            vendorName,
            vendorDescription,
            vendorImage,
            vendorRelationLevels,
            vendorRelationships: cleanedRelationships,
            linkedActors,
            vendorRelationOptions: VENDOR_RELATION_LEVELS,
            vendorRelationLevelsArray,
            vendorCharismaEnabled,
            vendorCharismaModifier,
            vendorCharismaSource
        };
    }

    _onRender(context, options) {
        super._onRender(context, options);
        const html = this.element;
        const tabs = html.querySelectorAll(".sheet-tabs .item");

        tabs.forEach(tab => {
            tab.addEventListener("click", (e) => {
                e.preventDefault();
                const tabId = e.currentTarget.dataset.tab;
                this.currentTab = tabId;
                game.user.setFlag(MODULE_ID, "configTab", tabId);

                tabs.forEach(t => t.classList.remove("active"));
                e.currentTarget.classList.add("active");

                html.querySelectorAll(".tab-content").forEach(c => c.classList.remove("active"));
                html.querySelector(`.tab-content[data-tab="${tabId}"]`)?.classList.add("active");
            });
        });

        html.querySelectorAll("input[type='range']").forEach(range => {
            const display = range.nextElementSibling;
            if (display?.classList.contains("range-value")) {
                range.addEventListener("input", (e) => {
                    display.innerText = `${e.target.value}%`;
                });
            }
        });

        // Currency mode selector: toggle singleCurrency vs includeElectrum groups
        const currencyModeSelect = html.querySelector("select[name='currencyMode']");
        const singleCurrencyGroup = html.querySelector(".single-currency-group");
        const electrumGroup = html.querySelector(".electrum-group");
        if (currencyModeSelect) {
            const syncCurrencyGroups = () => {
                const mode = currencyModeSelect.value;
                if (singleCurrencyGroup) singleCurrencyGroup.style.display = mode === "single" ? "" : "none";
                if (electrumGroup) electrumGroup.style.display = mode === "all" ? "" : "none";
            };
            syncCurrencyGroups();
            currencyModeSelect.addEventListener("change", syncCurrencyGroups);
        }

        // Group / Party Actor ownership update
        const partySelect = html.querySelector("select[name='partyActorId']");
        if (partySelect) {
            partySelect.addEventListener("change", (e) => {
                const actorId = e.target.value;
                const ownershipInfo = html.querySelector(".ownership-info");

                let hasActor = false;
                let isOk = false;
                let ownershipText = "None";

                if (actorId) {
                    const actor = game.actors.get(actorId);
                    if (actor) {
                        hasActor = true;
                        const defaultOwnership = actor.ownership.default ?? 0;
                        const ownershipLevels = { 0: "None", 1: "Limited", 2: "Observer", 3: "Owner" };
                        ownershipText = ownershipLevels[defaultOwnership] || "None";
                        isOk = defaultOwnership >= 2;
                    }
                }

                if (ownershipInfo) {
                    if (hasActor) {
                        ownershipInfo.style.display = "flex";
                        const valueSpan = ownershipInfo.querySelector(".ownership-value");
                        const statusSpan = ownershipInfo.querySelector(".ownership-status");
                        if (valueSpan) valueSpan.textContent = ownershipText;
                        if (statusSpan) {
                            statusSpan.textContent = isOk ? "Status: OK" : "Status: WARNING (Set Observer+)";
                            statusSpan.classList.remove("status-ok", "status-warning");
                            statusSpan.classList.add(isOk ? "status-ok" : "status-warning");
                        }
                    } else {
                        ownershipInfo.style.display = "none";
                    }
                }

                const stockReady = hasActor;
                const gatedCheckboxes = [
                    {
                        cb: html.querySelector("#stockEnabledCheckbox"),
                        readyText: "Tracks item quantities and prevents purchases when out of stock.",
                        blockedText: '<em class="warning">Requires a Group / Party Actor to be configured in the General tab.</em>'
                    },
                    {
                        cb: html.querySelector("#negotiationsEnabledCheckbox"),
                        readyText: "Allows players to bargain prices with the GM before buying or selling.",
                        blockedText: '<em class="warning">Requires a Group / Party Actor to be configured in the General tab.</em>'
                    }
                ];

                for (const { cb, readyText, blockedText } of gatedCheckboxes) {
                    const card = cb?.closest(".stock-toggle-card");
                    if (!card || !cb) continue;
                    cb.disabled = !stockReady;
                    if (stockReady) {
                        card.classList.remove("disabled");
                    } else {
                        card.classList.add("disabled");
                        card.classList.remove("active");
                        cb.checked = false;
                    }
                    const descSpan = card.querySelector(".stock-description");
                    if (descSpan) descSpan.innerHTML = stockReady ? readyText : blockedText;
                }
            });
        }

        // Category Cards Toggle Visual
        html.querySelectorAll(".category-card").forEach(card => {
            card.addEventListener("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                const checkbox = card.querySelector("input[type='checkbox']");
                if (checkbox) {
                    checkbox.checked = !checkbox.checked;
                    card.classList.toggle("active", checkbox.checked);
                }
            });
        });

        // Toggle Card Visual
        html.querySelectorAll(".stock-toggle-card").forEach(card => {
            card.addEventListener("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (card.classList.contains("disabled")) return;
                const checkbox = card.querySelector("input[type='checkbox']");
                if (checkbox && !checkbox.disabled) {
                    checkbox.checked = !checkbox.checked;
                    card.classList.toggle("active", checkbox.checked);
                }
            });
        });

        // Charisma / Persuasion toggle & live column refresh
        const charismaToggleCard = html.querySelector("#charismaEnabledCard");
        const charismaModifierInput = html.querySelector("#charismaModifierInput");
        const charismaSourceSelect = html.querySelector("select[name='vendorCharismaSource']");
        if (charismaToggleCard) {
            charismaToggleCard.addEventListener("click", () => {
                const cb = charismaToggleCard.querySelector("input[type='checkbox']");
                if (cb) {
                    charismaModifierInput?.classList.toggle("charisma-input-inactive", !cb.checked);
                    charismaSourceSelect?.classList.toggle("charisma-input-inactive", !cb.checked);
                    this._refreshCharismaColumns(html);
                }
            });
        }
        charismaModifierInput?.addEventListener("input", () => {
            if (charismaToggleCard?.querySelector("input[type='checkbox']")?.checked) {
                this._refreshCharismaColumns(html);
            }
        });
        charismaSourceSelect?.addEventListener("change", () => {
            if (charismaToggleCard?.querySelector("input[type='checkbox']")?.checked) {
                this._refreshCharismaColumns(html);
            }
        });

        // Rarity Matrix toggles
        html.querySelectorAll(".rarity-btn").forEach(btn => {
            btn.addEventListener("click", (e) => {
                e.preventDefault();
                const checkbox = btn.querySelector("input[type='checkbox']");
                if (checkbox) {
                    checkbox.checked = !checkbox.checked;
                    btn.classList.toggle("active", checkbox.checked);
                    this._updateBulkCheckboxes(html);
                }
            });
        });

        html.querySelectorAll(".bulk-col-toggle").forEach(toggle => {
            toggle.addEventListener("change", (e) => {
                const rarity = e.target.dataset.rarity;
                const isChecked = e.target.checked;
                html.querySelectorAll(`.rarities-matrix input[name^="rarities."][name$=".${rarity}"]`).forEach(cb => {
                    cb.checked = isChecked;
                    cb.closest(".rarity-btn")?.classList.toggle("active", isChecked);
                });
                this._updateBulkRowCheckboxes(html);
            });
        });

        html.querySelectorAll(".bulk-row-toggle").forEach(toggle => {
            toggle.addEventListener("change", (e) => {
                const isChecked = e.target.checked;
                const row = e.target.closest("tr");
                row?.querySelectorAll(".rarity-btn input[type='checkbox']").forEach(cb => {
                    cb.checked = isChecked;
                    cb.closest(".rarity-btn")?.classList.toggle("active", isChecked);
                });
                this._updateBulkColCheckboxes(html);
            });
        });

        // Merged Compendiums: Filter category options based on selected pack's item types
        html.querySelectorAll("select[name^='customCompendiums.'][name$='.pack']").forEach(packSelect => {
            this._filterCategoryOptions(packSelect);
            packSelect.addEventListener("change", () => this._filterCategoryOptions(packSelect));
        });

        // Vendor tab: update Rel. Bonus and Total columns live
        const refreshRelationRow = (select) => {
            const actorId = select.dataset.actorId;
            const level = parseInt(select.value, 10) || 0;
            const effectEl = html.querySelector(`.vendor-relation-effect[data-actor-id="${actorId}"]`);
            if (!effectEl) return;

            const pctInput = html.querySelector(`.vendor-relation-pct-input[data-level="${level}"]`);
            const pct = pctInput ? _parseNonNegativeInt(pctInput.value, 0) : 0;

            const relBadge = formatRelationBadge(level, pct);
            effectEl.textContent = relBadge.text;
            effectEl.className = `vendor-relation-effect ${relBadge.className}`;

            const row = select.closest(".vendor-relation-row");
            if (!row?.classList.contains("has-charisma")) return;
            const totalEl = row.querySelector(".vr-col-total .vendor-relation-effect");
            if (!totalEl) return;

            const source = charismaSourceSelect?.value || "cha";
            const actor = game.actors.get(actorId);
            const rowCharismaValue = actor
                ? getActorNegotiationScore(actor, source)
                : (parseFloat(row.dataset.charismaValue) || 0);
            const currentMod = parseFloat(charismaModifierInput?.value) || 0;
            const combinedMultiplier = getRelationMultiplier(level, pct)
                * getCharismaMultiplier(rowCharismaValue, currentMod);
            const totalBadge = formatTotalBadge((combinedMultiplier - 1) * 100);
            totalEl.textContent = totalBadge.text;
            totalEl.className = `vendor-relation-effect ${totalBadge.className}`;
        };

        const relationSelects = html.querySelectorAll(".vendor-relation-select");
        relationSelects.forEach(select => {
            select.addEventListener("change", () => refreshRelationRow(select));
        });
        html.querySelectorAll(".vendor-relation-pct-input[data-level]").forEach(pctInput => {
            pctInput.addEventListener("input", () => {
                relationSelects.forEach(select => refreshRelationRow(select));
            });
        });

        // Vendor image filepicker
        const browseBtn = html.querySelector(".vendor-image-browse");
        browseBtn?.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();

            const pathInput = html.querySelector(".vendor-image-path");
            const FilePickerClass = foundry.applications.apps.FilePicker.implementation ?? foundry.applications.apps.FilePicker;
            const picker = new FilePickerClass({
                type: "image",
                current: pathInput?.value ?? "",
                callback: (path) => {
                    if (pathInput) {
                        pathInput.value = path;
                        pathInput.dispatchEvent(new Event("input", { bubbles: true }));
                    }
                    let preview = html.querySelector(".vendor-image-preview");
                    if (preview) {
                        preview.src = path;
                    } else {
                        const img = document.createElement("img");
                        img.className = "vendor-image-preview";
                        img.src = path;
                        img.alt = "Vendor Image";
                        pathInput?.parentElement?.insertBefore(img, pathInput);
                    }
                    if (!html.querySelector(".vendor-image-clear")) {
                        const btn = document.createElement("button");
                        btn.type = "button";
                        btn.className = "config-btn icon-only vendor-image-clear";
                        btn.title = "Clear image";
                        btn.style.color = "#ff9999";
                        btn.innerHTML = '<i class="fas fa-times"></i>';
                        pathInput?.parentElement?.appendChild(btn);
                        btn.addEventListener("click", async () => {
                            pathInput.value = "";
                            html.querySelector(".vendor-image-preview")?.remove();
                            btn.remove();
                            await game.settings.set(MODULE_ID, "vendorImage", "");
                        });
                    }
                }
            });
            picker.render(true);
        });

        const clearBtn = html.querySelector(".vendor-image-clear");
        clearBtn?.addEventListener("click", async () => {
            const pathInput = html.querySelector(".vendor-image-path");
            if (pathInput) pathInput.value = "";
            html.querySelector(".vendor-image-preview")?.remove();
            clearBtn.remove();
            await game.settings.set(MODULE_ID, "vendorImage", "");
        });

        this._updateBulkCheckboxes(html);
    }

    async _filterCategoryOptions(packSelect) {
        const packId = packSelect.value;
        const row = packSelect.closest(".compendium-row");
        if (!row) return;

        const categorySelect = row.querySelector("select[name$='.category']");
        if (!categorySelect) return;

        const currentCategory = categorySelect.value;
        const allCategories = STANDARD_CATEGORIES.map(c => c.key);

        if (!packId) {
            this._updateCategorySelectOptions(categorySelect, allCategories, currentCategory);
            return;
        }

        const pack = game.packs.get(packId);
        if (!pack) {
            this._updateCategorySelectOptions(categorySelect, allCategories, currentCategory);
            return;
        }

        const index = await pack.getIndex();
        const typesInPack = new Set(index.map(entry => entry.type));
        const validCategories = allCategories.filter(categoryKey =>
            (CATEGORY_ITEM_TYPES[categoryKey] || []).some(t => typesInPack.has(t))
        );

        this._updateCategorySelectOptions(categorySelect, validCategories, currentCategory);
    }

    _updateCategorySelectOptions(categorySelect, validCategories, currentValue) {
        categorySelect.innerHTML = "";

        for (const cat of validCategories) {
            const option = document.createElement("option");
            option.value = cat;
            option.textContent = cat;
            if (cat === currentValue) option.selected = true;
            categorySelect.appendChild(option);
        }

        if (!validCategories.includes(currentValue) && validCategories.length > 0) {
            categorySelect.value = validCategories[0];
        }
    }

    _updateBulkCheckboxes(html) {
        this._updateBulkColCheckboxes(html);
        this._updateBulkRowCheckboxes(html);
    }

    _updateBulkColCheckboxes(html) {
        for (const rarity of RARITY_KEYS) {
            const colToggle = html.querySelector(`.bulk-col-toggle[data-rarity="${rarity}"]`);
            if (colToggle) {
                const rarityCheckboxes = html.querySelectorAll(`.rarities-matrix input[name^="rarities."][name$=".${rarity}"]`);
                colToggle.checked = rarityCheckboxes.length > 0
                    && Array.from(rarityCheckboxes).every(cb => cb.checked);
            }
        }
    }

    _updateBulkRowCheckboxes(html) {
        html.querySelectorAll(".bulk-row-toggle").forEach(toggle => {
            const row = toggle.closest("tr");
            if (row) {
                const rarityCheckboxes = row.querySelectorAll(".rarity-btn input[type='checkbox']");
                toggle.checked = rarityCheckboxes.length > 0
                    && Array.from(rarityCheckboxes).every(cb => cb.checked);
            }
        });
    }

    _refreshCharismaColumns(html) {
        const charismaToggleCb = html.querySelector("#charismaEnabledCard input[type='checkbox']");
        const charismaModInput = html.querySelector("#charismaModifierInput");
        const charismaSourceSelect = html.querySelector("select[name='vendorCharismaSource']");
        const header = html.querySelector(".vendor-relations-header");
        const rows = html.querySelectorAll(".vendor-relation-row");

        const enabled = charismaToggleCb?.checked ?? false;
        const modifierPct = parseFloat(charismaModInput?.value) || 0;
        const source = charismaSourceSelect?.value || "cha";

        if (header) {
            header.classList.toggle("has-charisma", enabled);
            const charismaHeader = header.querySelector(".vr-col-charisma");
            const totalHeader = header.querySelector(".vr-col-total");
            if (charismaHeader) {
                charismaHeader.style.display = enabled ? "" : "none";
                charismaHeader.textContent = source === "per" ? "Persuasion" : "Charisma";
            }
            if (totalHeader) totalHeader.style.display = enabled ? "" : "none";
        }

        rows.forEach(row => {
            row.classList.toggle("has-charisma", enabled);

            const charismaCol = row.querySelector(".vr-col-charisma");
            const totalCol = row.querySelector(".vr-col-total");
            if (charismaCol) charismaCol.style.display = enabled ? "" : "none";
            if (totalCol) totalCol.style.display = enabled ? "" : "none";

            if (!enabled) return;

            const relSelect = row.querySelector(".vendor-relation-select");
            const actorId = relSelect?.dataset.actorId;
            const actor = actorId ? game.actors.get(actorId) : null;
            const charismaValue = actor
                ? getActorNegotiationScore(actor, source)
                : (parseFloat(row.dataset.charismaValue) || 0);
            const charismaPctRaw = charismaValue * modifierPct;

            row.dataset.charismaValue = String(charismaValue);
            row.dataset.charismaPct = String(charismaPctRaw);

            const charismaEffectEl = charismaCol?.querySelector(".vendor-relation-effect");
            if (charismaEffectEl) {
                const charismaBadge = formatCharismaBadge(charismaValue, charismaPctRaw);
                charismaEffectEl.textContent = charismaBadge.text;
                charismaEffectEl.className = `vendor-relation-effect ${charismaBadge.className}`;
            }

            const totalEffectEl = totalCol?.querySelector(".vendor-relation-effect");
            if (totalEffectEl) {
                const level = parseInt(relSelect?.value, 10) || 0;
                const pctInput = html.querySelector(`.vendor-relation-pct-input[data-level="${level}"]`);
                const pct = pctInput ? _parseNonNegativeInt(pctInput.value, 0) : 0;

                const combinedMultiplier = getRelationMultiplier(level, pct)
                    * getCharismaMultiplier(charismaValue, modifierPct);
                const totalBadge = formatTotalBadge((combinedMultiplier - 1) * 100);
                totalEffectEl.textContent = totalBadge.text;
                totalEffectEl.className = `vendor-relation-effect ${totalBadge.className}`;
            }
        });
    }

    async _onOpenInstructions() {
        const uuid = "Compendium.dnd5e-store.journals.JournalEntry.fIXCeXWeDbAu3uFg.JournalEntryPage.bbQY9zgHxE3hTplw";
        const page = await fromUuid(uuid);
        if (page?.parent) {
            page.parent.sheet.render(true, { pageId: page.id });
        } else {
            ui.notifications.warn("Instructions journal not found in the compendium.");
        }
    }

    async _onAddCompendium() {
        const currentFormValues = [];
        this.element.querySelectorAll("select[name^='customCompendiums.'][name$='.pack']").forEach((packSelect, index) => {
            const categorySelect = this.element.querySelector(`select[name='customCompendiums.${index}.category']`);
            currentFormValues.push({
                pack: packSelect.value || "",
                category: categorySelect?.value || "Magic & Loot"
            });
        });

        currentFormValues.push({ pack: "", category: "Magic & Loot" });
        await game.settings.set(MODULE_ID, "customCompendiums", currentFormValues);
        this.render();
    }

    async _onRemoveCompendium(_event, target) {
        const idx = parseInt(target.dataset.index, 10);
        const currentFormValues = [];
        this.element.querySelectorAll("select[name^='customCompendiums.'][name$='.pack']").forEach((packSelect, index) => {
            const categorySelect = this.element.querySelector(`select[name='customCompendiums.${index}.category']`);
            currentFormValues.push({
                pack: packSelect.value || "",
                category: categorySelect?.value || "Magic & Loot"
            });
        });

        currentFormValues.splice(idx, 1);
        await game.settings.set(MODULE_ID, "customCompendiums", currentFormValues);
        this.render();
    }

    async _onAddCustomTabCompendium() {
        const currentFormValues = [];
        this.element.querySelectorAll("select[name^='customTabCompendiums.']").forEach(select => {
            if (select.value) currentFormValues.push(select.value);
        });
        currentFormValues.push("");
        await game.settings.set(MODULE_ID, "customTabCompendiums", currentFormValues);
        this.render();
    }

    async _onRemoveCustomTabCompendium(_event, target) {
        const idx = parseInt(target.dataset.index, 10);
        const currentFormValues = [];
        this.element.querySelectorAll("select[name^='customTabCompendiums.']").forEach(select => {
            currentFormValues.push(select.value || "");
        });
        currentFormValues.splice(idx, 1);
        await game.settings.set(MODULE_ID, "customTabCompendiums", currentFormValues);
        this.render();
    }

    async _onApplyStockDefaults() {
        const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
        const hasPartyActor = !!(partyActorId && game.actors.get(partyActorId));

        if (!hasPartyActor) {
            return ui.notifications.error("Configure a Group / Party Actor before managing stock.");
        }

        const confirmed = await showStoreDialog({
            title: "Apply Stock Defaults",
            icon: "fas fa-magic",
            headerText: "Apply Defaults",
            headerColor: "#D4AF37",
            message: "This will set quantities for <b>ALL items</b> based on category/rarity defaults.",
            description: "Already configured items will be overwritten. Continue?"
        });

        if (!confirmed) return;

        const storeActor = StockManager.getStoreActor();
        const categoryDefaults = {};

        const stockInputs = this.element.querySelectorAll("input.stock-rarity-input");
        if (stockInputs.length > 0) {
            stockInputs.forEach(input => {
                const match = input.name.match(/^stockDefaults\.(.+)\.([^.]+)$/);
                if (match) {
                    const [, categoryKey, rarityKey] = match;
                    if (!categoryDefaults[categoryKey]) categoryDefaults[categoryKey] = {};
                    categoryDefaults[categoryKey][rarityKey] = _parseNonNegativeInt(input.value, 0);
                }
            });

            if (Object.keys(categoryDefaults).length > 0) {
                const applyStockKey = StockManager.getStockKey();
                await storeActor.update({
                    [`flags.${MODULE_ID}.${applyStockKey}.categoryDefaults`]: categoryDefaults
                });
            }
        }

        const finalDefaults = Object.keys(categoryDefaults).length > 0
            ? categoryDefaults
            : (storeActor?.getFlag(MODULE_ID, `${StockManager.getStockKey()}.categoryDefaults`)
                || StockManager._getDefaultCategorySettings());

        const validTypes = getValidItemTypes();
        const catalogEntries = [];
        const seenUuids = new Set();

        if (game.settings.get(MODULE_ID, "useDefaultCompendiums")) {
            for (const packId of [...new Set(getDefaultCompendiumPacks())]) {
                const docs = await CompendiumCache.getPackDocuments(packId);
                for (const doc of docs) {
                    if (!validTypes.includes(doc.type)) continue;
                    if (seenUuids.has(doc.uuid)) continue;
                    seenUuids.add(doc.uuid);
                    catalogEntries.push({
                        uuid: doc.uuid,
                        categoryKey: classifyItemCategory(doc),
                        rarity: getItemRarity(doc)
                    });
                }
            }
        }

        const customCompendiums = game.settings.get(MODULE_ID, "customCompendiums") || [];
        for (const custom of customCompendiums) {
            if (!custom?.pack || !custom?.category) continue;
            const docs = await CompendiumCache.getPackDocuments(custom.pack);
            for (const doc of docs) {
                if (!matchesCustomCategory(doc, custom.category)) continue;
                if (seenUuids.has(doc.uuid)) continue;
                seenUuids.add(doc.uuid);
                catalogEntries.push({
                    uuid: doc.uuid,
                    categoryKey: custom.category,
                    rarity: getItemRarity(doc)
                });
            }
        }

        const totalItems = await StockManager.batchApplyDefaults(finalDefaults, catalogEntries);
        ui.notifications.info(`Stock defaults applied to ${totalItems} items!`);
        this.render();
    }

    async _onRestockAll() {
        const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
        const hasPartyActor = !!(partyActorId && game.actors.get(partyActorId));

        if (!hasPartyActor) {
            return ui.notifications.error("Configure a Group / Party Actor before managing stock.");
        }

        const confirmed = await showStoreDialog({
            title: "Restock All",
            icon: "fas fa-redo",
            headerText: "Restock All Items",
            headerColor: "#D4AF37",
            message: "This will restore <b>ALL items</b> to their original stock quantities.",
            description: "Items will be reset to their default values. Continue?"
        });

        if (!confirmed) return;

        await StockManager.resetAllStock();
        ui.notifications.info("All items restocked!");
        this.render();
    }

    async _updateSettings(_event, _form, formData) {
        const expanded = foundry.utils.expandObject(formData.object);

        const allKeys = STANDARD_CATEGORIES.map(c => c.key);
        const hasCustomTabEntries = expanded.customTabCompendiums
            && Object.values(expanded.customTabCompendiums).some(v => typeof v === "string" && v.trim() !== "");
        if (hasCustomTabEntries) allKeys.push("CustomTab");

        const finalHiddenMap = {};
        allKeys.forEach(key => {
            const isVisible = expanded.visibility && expanded.visibility[key];
            finalHiddenMap[key] = !isVisible;
        });

        await game.settings.set(MODULE_ID, "storeName", expanded.storeName);
        await game.settings.set(MODULE_ID, "customTabName", expanded.customTabName);

        if (expanded.customTabCompendiums) {
            const tabCompendiumArray = Object.values(expanded.customTabCompendiums).filter(v => typeof v === "string");
            await game.settings.set(MODULE_ID, "customTabCompendiums", tabCompendiumArray);
        }

        await game.settings.set(MODULE_ID, "customTabRarityGroup", Boolean(expanded.customTabRarityGroup));
        await game.settings.set(MODULE_ID, "useDefaultCompendiums", expanded.useDefaultCompendiums !== false);

        // Ruleset, Currency, Stacking & Merchant Reserve settings
        if (expanded.currencyMode) {
            await game.settings.set(MODULE_ID, "currencyMode", expanded.currencyMode);
        }
        if (expanded.singleCurrency) {
            await game.settings.set(MODULE_ID, "singleCurrency", expanded.singleCurrency);
        }
        if (Object.prototype.hasOwnProperty.call(expanded, "includeElectrum")) {
            await game.settings.set(MODULE_ID, "includeElectrum", Boolean(expanded.includeElectrum));
        }
        if (Object.prototype.hasOwnProperty.call(expanded, "useRarityFallbackPrices")) {
            await game.settings.set(MODULE_ID, "useRarityFallbackPrices", Boolean(expanded.useRarityFallbackPrices));
        }
        if (Object.prototype.hasOwnProperty.call(expanded, "stackPurchases")) {
            await game.settings.set(MODULE_ID, "stackPurchases", Boolean(expanded.stackPurchases));
        }
        if (Object.prototype.hasOwnProperty.call(expanded, "vendorGoldEnabled")) {
            await game.settings.set(MODULE_ID, "vendorGoldEnabled", Boolean(expanded.vendorGoldEnabled));
        }
        if (Object.prototype.hasOwnProperty.call(expanded, "vendorGoldReserve")) {
            const parsedReserve = parsePriceInput(expanded.vendorGoldReserve);
            if (parsedReserve !== null && parsedReserve >= 0) {
                await game.settings.set(MODULE_ID, "vendorGoldReserve", parsedReserve);
            }
        }

        await game.settings.set(MODULE_ID, "priceModifier", Number(expanded.priceModifier ?? 100));

        const epicLabelVal = (expanded.epicLabel || "Epic").slice(0, 15);
        await game.settings.set(MODULE_ID, "epicLabel", epicLabelVal);
        await game.settings.set(MODULE_ID, "epicIcon", expanded.epicIcon || "fa-star");
        await game.settings.set(MODULE_ID, "epicColor", expanded.epicColor || "#9b59b6");
        await game.settings.set(MODULE_ID, "epicEffect", expanded.epicEffect || "shine");
        await game.settings.set(MODULE_ID, "saleDiscount", Number(expanded.saleDiscount ?? 10));

        const sellRatioDecimal = Number(expanded.sellRatioPercent ?? 50) / 100;
        await game.settings.set(MODULE_ID, "sellRatio", sellRatioDecimal);

        await game.settings.set(MODULE_ID, "allowedRarities", expanded.rarities || {});
        await game.settings.set(MODULE_ID, "hiddenCategories", finalHiddenMap);
        await game.settings.set(MODULE_ID, "partyActorId", expanded.partyActorId);

        if (expanded.customCompendiums) {
            await game.settings.set(MODULE_ID, "customCompendiums", Object.values(expanded.customCompendiums));
        }

        // Vendor settings + Linked NPC Actor flag sync (preserves flags owned by other profiles)
        await game.settings.set(MODULE_ID, "vendorName", expanded.vendorName || "");
        await game.settings.set(MODULE_ID, "vendorDescription", expanded.vendorDescription || "");
        await game.settings.set(MODULE_ID, "vendorImage", expanded.vendorImage || "");

        const prevVendorActorId = game.settings.get(MODULE_ID, "vendorActorId") || "";
        const nextVendorActorId = expanded.vendorActorId || "";
        const activeProfile = game.settings.get(MODULE_ID, "currentProfile") || "Default";
        if (prevVendorActorId !== nextVendorActorId) {
            if (prevVendorActorId) {
                const prevNpc = game.actors.get(prevVendorActorId);
                if (prevNpc && prevNpc.getFlag(MODULE_ID, "profileName") === activeProfile) {
                    await prevNpc.unsetFlag(MODULE_ID, "profileName").catch(() => {});
                }
            }
            if (nextVendorActorId) {
                const nextNpc = game.actors.get(nextVendorActorId);
                if (nextNpc) await nextNpc.setFlag(MODULE_ID, "profileName", activeProfile).catch(() => {});
            }
            await game.settings.set(MODULE_ID, "vendorActorId", nextVendorActorId);
        } else if (nextVendorActorId) {
            const npc = game.actors.get(nextVendorActorId);
            if (npc && npc.getFlag(MODULE_ID, "profileName") !== activeProfile) {
                await npc.setFlag(MODULE_ID, "profileName", activeProfile).catch(() => {});
            }
        }

        const relationLevels = {
            "-2": _parseNonNegativeInt(expanded.vendorRelationLevels?.["-2"], 25),
            "-1": _parseNonNegativeInt(expanded.vendorRelationLevels?.["-1"], 10),
            "0": 0,
            "1":  _parseNonNegativeInt(expanded.vendorRelationLevels?.["1"],  10),
            "2":  _parseNonNegativeInt(expanded.vendorRelationLevels?.["2"],  25)
        };
        await game.settings.set(MODULE_ID, "vendorRelationLevels", relationLevels);

        const savedRelationships = {};
        if (expanded.vendorRelationships) {
            for (const [actorId, level] of Object.entries(expanded.vendorRelationships)) {
                const numLevel = parseInt(level, 10) || 0;
                if (!game.actors.get(actorId)) continue;
                if (numLevel !== 0) savedRelationships[actorId] = numLevel;
            }
        }
        await game.settings.set(MODULE_ID, "vendorRelationships", savedRelationships);

        // Charisma / Persuasion Modifier Settings
        await game.settings.set(MODULE_ID, "vendorCharismaEnabled", Boolean(expanded.vendorCharismaEnabled));
        const currentCharismaMod = game.settings.get(MODULE_ID, "vendorCharismaModifier") ?? 1.5;
        const charismaModVal = parseFloat(expanded.vendorCharismaModifier ?? currentCharismaMod);
        await game.settings.set(
            MODULE_ID,
            "vendorCharismaModifier",
            isNaN(charismaModVal) ? 1.5 : Math.max(0, charismaModVal)
        );
        const charismaSource = expanded.vendorCharismaSource === "per" ? "per" : "cha";
        await game.settings.set(MODULE_ID, "vendorCharismaSource", charismaSource);

        // Stock & Negotiation Settings — Validate Group / Party Actor before enabling
        const partyActorId = expanded.partyActorId || game.settings.get(MODULE_ID, "partyActorId");
        const hasPartyActor = !!(partyActorId && game.actors.get(partyActorId));

        if (expanded.stockEnabled && !hasPartyActor) {
            ui.notifications.error(
                "Cannot enable stock system without a Group / Party Actor configured. " +
                "Configure a Group / Party Actor in the General tab first."
            );
            expanded.stockEnabled = false;
        }

        await game.settings.set(MODULE_ID, "stockEnabled", Boolean(expanded.stockEnabled));
        if (Object.prototype.hasOwnProperty.call(expanded, "showStockQuantity")) {
            await game.settings.set(MODULE_ID, "showStockQuantity", Boolean(expanded.showStockQuantity));
        }
        await game.settings.set(MODULE_ID, "negotiationsEnabled", Boolean(expanded.negotiationsEnabled) && hasPartyActor);

        if (expanded.stockDefaults) {
            const actor = StockManager.getStoreActor();
            if (actor) {
                const settingsStockKey = StockManager.getStockKey();
                await actor.update({
                    [`flags.${MODULE_ID}.${settingsStockKey}.categoryDefaults`]: expanded.stockDefaults
                });
            }
        }
    }
}