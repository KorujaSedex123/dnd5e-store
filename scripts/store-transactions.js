/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

import { StockManager } from "./stock-manager.js";
import { MODULE_ID, NEGOTIATION_FLAG_KEY } from "./store-constants.js";
import {
    getCurrencyRatesCp,
    getCurrencyMode,
    getSingleCurrency,
    getSystemCurrency,
    normalizePriceCp,
    formatPrice,
    formatInputPrice,
    parsePriceInput,
    getActorWealth,
    deductGold,
    addGold,
    addOrStackItem,
    removeUnits,
    getProjectedEncumbrance,
    getChatWhisperRecipients,
    buildChatCard,
    showStoreDialog,
    escapeHtml
} from "./store-utils.js";
import {
    queryDepositToParty,
    queryWithdrawFromParty,
    querySellFromParty,
    queryStartNegotiation,
    queryCancelNegotiation,
    queryAdjustVendorReserve
} from "./socket.js";
import { PlayerNegotiationApp } from "./store-negotiation-player.js";

const { DialogV2 } = foundry.applications.api;

/**
 * Prevents double-click races on async transaction buttons.
 * @param {HTMLElement} target
 * @param {Function} fn
 */
async function _withActionLock(target, fn) {
    if (!target || target.disabled) return;
    target.disabled = true;
    try {
        return await fn();
    } finally {
        if (target.isConnected) target.disabled = false;
    }
}

/**
 * Determines the border color for chat messages based on settings.
 * @param {string|null} type - 'buy' | 'sell' | 'party' | 'transfer'
 * @returns {string} Hex color code
 */
export function getBorderColor(type) {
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
 * Reads the quantity input next to a buy/sell action button.
 * @param {HTMLElement} target
 * @param {number} [max=99]
 * @returns {number}
 */
export function readRowQuantity(target, max = 99) {
    const container = target.closest(".player-controls, .row-right, .store-row");
    const qtyInput = container?.querySelector(".row-qty-input");
    const parsed = parseInt(qtyInput?.value, 10) || 1;
    return Math.max(1, Math.min(max, parsed));
}

function _postChatCard({ title, borderColor, body, speakerActor = null, forcePublic = false }) {
    const ChatMessageCls = foundry?.documents?.ChatMessage ?? ChatMessage;
    const chatData = {
        content: buildChatCard({ title, borderColor, body }),
        speaker: speakerActor ? ChatMessageCls.getSpeaker({ actor: speakerActor }) : ChatMessageCls.getSpeaker()
    };
    if (!forcePublic) {
        const whisperTo = getChatWhisperRecipients();
        if (whisperTo) chatData.whisper = whisperTo;
    }
    return ChatMessageCls.create(chatData);
}

function _playStoreAudio(src = "modules/dnd5e-store/assets/audio/coins.mp3") {
    if (game.audio) {
        foundry.audio.AudioHelper.play({ src, volume: 0.8, loop: false }, false);
    }
}

// ---------------------------------------------------------------
// Purchase & Split Payment
// ---------------------------------------------------------------

export async function executePurchase(storeApp, { itemUuid, itemName, price, qty = 1, recipient, payers, source = null }) {
    const itemFromPack = await fromUuid(itemUuid);
    if (!itemFromPack) return ui.notifications.error("Item data not found.");

    const partyId = game.settings.get(MODULE_ID, "partyActorId");
    const hasPartyActor = !!(partyId && game.actors.get(partyId));
    const usedPartyFunds = payers.some(p => p.amount > 0 && (p.actor.id === partyId || p.name === "Party Funds"));
    const resolvedSource = source ?? (usedPartyFunds ? "party" : "personal");

    // Emit documented API fields alongside legacy aliases for backwards compatibility
    const hookPayload = {
        actor: recipient,
        item: itemFromPack,
        quantity: qty,
        totalPriceCp: price,
        source: resolvedSource,
        itemUuid,
        itemName,
        price,
        qty,
        recipient,
        payers
    };
    if (Hooks.call(`${MODULE_ID}.prePurchase`, hookPayload) === false) return;

    const currencyDisabled = getCurrencyMode() === "disabled";
    const stockEnabled = Boolean(game.settings.get(MODULE_ID, "stockEnabled")) && hasPartyActor;

    let stockDecremented = false;
    const completedPayers = [];

    const rollback = async () => {
        for (const payer of completedPayers) {
            try {
                if (payer.actor.id === partyId) {
                    await queryDepositToParty(payer.actor.id, payer.amount);
                } else {
                    await addGold(payer.actor, payer.amount);
                }
            } catch (err) {
                console.error(`${MODULE_ID} | Failed to refund ${payer.name}:`, err);
            }
        }
        if (stockDecremented) {
            await StockManager.incrementStock(itemUuid, qty);
        }
    };

    // 1. Reserve limited stock first (atomic via GM write mutex)
    if (stockEnabled) {
        const stockOk = await StockManager.decrementStock(itemUuid, qty);
        if (!stockOk) {
            return ui.notifications.warn("Stock depleted or GM unavailable. Purchase cancelled.");
        }
        stockDecremented = true;
    }

    // 2. Deduct funds from payers with full rollback on any failure
    if (!currencyDisabled) {
        for (const payer of payers) {
            if (payer.amount <= 0) continue;
            if (payer.actor.id === partyId) {
                const result = await queryWithdrawFromParty(payer.actor.id, payer.amount);
                if (!result.ok) {
                    await rollback();
                    return ui.notifications.error("Failed to deduct party funds. Purchase cancelled.");
                }
            } else {
                try {
                    await deductGold(payer.actor, payer.amount);
                } catch (err) {
                    await rollback();
                    return ui.notifications.error("Insufficient personal funds. Purchase cancelled.");
                }
            }
            completedPayers.push(payer);
        }
    }

    // 3. Grant item (rollback gold & stock if document creation fails)
    try {
        const stack = game.settings.get(MODULE_ID, "stackPurchases") ?? true;
        await addOrStackItem(recipient, itemFromPack, qty, { stack });
    } catch (err) {
        console.error(`${MODULE_ID} | Failed to grant purchased item:`, err);
        await rollback();
        return ui.notifications.error("Could not add item to inventory. Transaction rolled back.");
    }

    // 4. Credit merchant reserve
    if (!currencyDisabled && game.settings.get(MODULE_ID, "vendorGoldEnabled") && price > 0) {
        await queryAdjustVendorReserve(price);
    }

    Hooks.callAll(`${MODULE_ID}.purchase`, hookPayload);

    const payerText = payers
        .filter(p => p.amount > 0)
        .map(p => `<strong>${escapeHtml(p.name)}</strong> (${formatPrice(p.amount)})`)
        .join(" & ");
    const itemLink = itemFromPack.link;
    const qtyPrefix = qty > 1 ? `${qty}× ` : "";
    const borderColor = getBorderColor(usedPartyFunds ? "party" : "buy");

    const body = `
        <span style="color: #ffffff !important; font-size: 1.1em; font-weight: bold; font-family: var(--store-font-body, sans-serif); line-height: 1.4;">
            <strong>${escapeHtml(recipient.name)}</strong> purchased ${qtyPrefix}${itemLink}
        </span>
        <span style="color: #bbb; font-size: 0.9em; margin-top: 5px;">
            Paid by: ${payerText || `<strong>${escapeHtml(recipient.name)}</strong>`}
        </span>
        <span style="color: #d4af37; font-size: 1.2em; font-weight: bold; margin-top: 5px;">
            -${formatPrice(price)}
        </span>`;

    await _postChatCard({
        title: "Store Purchase",
        borderColor,
        body,
        speakerActor: recipient,
        forcePublic: usedPartyFunds
    });

    const epicItems = game.settings.get(MODULE_ID, "epicItems") || {};
    _playStoreAudio(epicItems[itemName]
        ? "modules/dnd5e-store/assets/audio/epic.mp3"
        : "modules/dnd5e-store/assets/audio/coins.mp3");

    storeApp.render();
}

export async function handleSplitPurchase(storeApp, itemUuid, itemName, price, userActor, partyActor, qty = 1) {
    const currencyMode = getCurrencyMode();
    const isDisabled = currencyMode === "disabled";
    const isSingle = currencyMode === "single";
    const rates = getCurrencyRatesCp();
    const unit = isSingle ? (rates[getSingleCurrency()] ?? rates.gp) : rates.gp;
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
    const displayTitle = qty > 1 ? `${qty}× ${escapeHtml(itemName)}` : escapeHtml(itemName);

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
                        <span class="split-payment-label">${escapeHtml(userActor.name)}</span>
                        <span class="split-payment-wealth">(${formatPrice(userGold)})</span>
                    </div>
                    <div class="split-payment-input-wrapper">
                        <i class="fas fa-coins"></i>
                        <input type="number" id="user-share" name="user-share" value="${toDisplayVal(defaultUserPayCp)}" min="0" step="${step}"${maxUserAttr} title="${escapeHtml(unitLabel)}">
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
                        <input type="number" id="party-share" name="party-share" value="${toDisplayVal(defaultPartyPayCp)}" min="0" step="${step}"${maxPartyAttr} title="${escapeHtml(unitLabel)}">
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
                action: "confirm",
                label: "Purchase",
                icon: "fas fa-check",
                callback: async (_event, button) => {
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
                    await executePurchase(storeApp, {
                        itemUuid,
                        itemName,
                        price,
                        qty,
                        recipient: userActor,
                        payers: [
                            { actor: partyActor, amount: partyPayCp, name: "Party Funds" },
                            { actor: userActor, amount: userPayCp, name: userActor.name }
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

export async function handleBuyItem(storeApp, _event, target) {
    return _withActionLock(target, async () => {
        const itemUuid = target.dataset.uuid;
        const itemPrice = parseInt(target.dataset.price, 10) || 0;
        const itemName = target.dataset.name;
        const buySource = target.dataset.source;
        const userActor = game.user.character;
        if (!userActor) return ui.notifications.error("You need an assigned character.");

        const qty = readRowQuantity(target, 99);
        const totalPrice = itemPrice * qty;

        const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
        const hasPartyActor = !!(partyActorId && game.actors.get(partyActorId));
        const stockEnabled = Boolean(game.settings.get(MODULE_ID, "stockEnabled")) && hasPartyActor;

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
            return handleSplitPurchase(storeApp, itemUuid, itemName, totalPrice, userActor, partyActor, qty);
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

        await executePurchase(storeApp, {
            itemUuid,
            itemName,
            price: totalPrice,
            qty,
            recipient: userActor,
            payers: [{ actor: userActor, amount: totalPrice, name: userActor.name }],
            source: "personal"
        });
    });
}

// ---------------------------------------------------------------
// Sell (Personal & Party) & Buyback
// ---------------------------------------------------------------

export async function handleSellItem(storeApp, _event, target) {
    return _withActionLock(target, async () => {
        const itemName = target.dataset.name;
        const itemUuid = target.dataset.uuid;
        const itemId = target.dataset.itemId;
        const sellPrice = parseInt(target.dataset.price, 10) || 0;
        const userActor = game.user.character;
        if (!userActor) return ui.notifications.error("You need an assigned character to sell items.");

        const blockedSaleItems = game.settings.get(MODULE_ID, "blockedSaleItems") || {};
        if (blockedSaleItems[itemName]) return ui.notifications.warn("This item cannot be sold.");

        const itemToDelete = userActor.items.get(itemId);
        if (!itemToDelete) return ui.notifications.warn(`You do not have a "${itemName}" to sell.`);

        const maxQty = Math.max(1, Number(itemToDelete.system?.quantity ?? 1));
        const qty = readRowQuantity(target, maxQty);
        const totalSell = sellPrice * qty;

        const currencyDisabled = getCurrencyMode() === "disabled";
        const vendorGoldEnabled = !currencyDisabled && Boolean(game.settings.get(MODULE_ID, "vendorGoldEnabled"));

        // Atomically reserve merchant funds via GM query before removing the player's item
        let reserveDeducted = false;
        if (vendorGoldEnabled && totalSell > 0) {
            const reserveRes = await queryAdjustVendorReserve(-totalSell);
            if (!reserveRes.ok) {
                if (reserveRes.reason === "merchant_no_gold") {
                    const reserve = StockManager.getVendorReserve();
                    return ui.notifications.warn(`The merchant only has ${formatPrice(reserve)} available and cannot afford this sale.`);
                }
                return ui.notifications.error("Could not update merchant gold reserve. Sale cancelled.");
            }
            reserveDeducted = true;
        }

        const snapshotData = itemToDelete.toObject();

        try {
            await removeUnits(itemToDelete, qty);
            await addGold(userActor, totalSell);
        } catch (err) {
            console.error(`${MODULE_ID} | Failed to complete personal sale:`, err);
            if (reserveDeducted) await queryAdjustVendorReserve(totalSell);
            return ui.notifications.error("Could not complete the sale.");
        }

        const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
        const hasPartyActor = !!(partyActorId && game.actors.get(partyActorId));
        const stockEnabled = Boolean(game.settings.get(MODULE_ID, "stockEnabled")) && hasPartyActor;
        if (stockEnabled && itemUuid) await StockManager.incrementStock(itemUuid, qty);

        // Push to session buyback buffer (max 10 entries)
        storeApp.sessionBuyback.unshift({
            name: itemName,
            img: itemToDelete.img,
            price: sellPrice,
            totalPrice: totalSell,
            qty,
            catalogUuid: itemUuid || null,
            itemData: snapshotData
        });
        if (storeApp.sessionBuyback.length > 10) storeApp.sessionBuyback.length = 10;

        Hooks.callAll(`${MODULE_ID}.sell`, {
            actor: userActor,
            itemName,
            itemUuid,
            quantity: qty,
            totalPriceCp: totalSell,
            qty,
            totalPrice: totalSell,
            source: "personal"
        });

        const borderColor = getBorderColor("sell");
        const qtyPrefix = qty > 1 ? `${qty}× ` : "";
        const body = `
            <span style="color: #ffffff; font-size: 1.1em; font-weight: bold; font-family: var(--store-font-body, sans-serif);">
                <strong>${escapeHtml(userActor.name)}</strong> sold ${qtyPrefix}<strong>${escapeHtml(itemName)}</strong>
            </span>
            <span style="color: #d4af37; font-size: 1.2em; font-weight: bold; margin-top: 10px;">
                +${formatPrice(totalSell)}
            </span>`;

        await _postChatCard({ title: "Item Sold", borderColor, body, speakerActor: userActor });
        _playStoreAudio();
        storeApp.render();
    });
}

export async function handleSellPartyItem(storeApp, _event, target) {
    return _withActionLock(target, async () => {
        const itemName = target.dataset.name;
        const itemUuid = target.dataset.uuid;
        const itemId = target.dataset.itemId;
        const sellPrice = parseInt(target.dataset.price, 10) || 0;

        const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
        const partyActor = partyActorId ? game.actors.get(partyActorId) : null;
        if (!partyActor) return ui.notifications.error("Group / Party sheet is not configured.");
        if (!partyActor.isOwner) return ui.notifications.error("You no longer have permission to sell from the party inventory.");

        const blockedSaleItems = game.settings.get(MODULE_ID, "blockedSaleItems") || {};
        if (blockedSaleItems[itemName]) return ui.notifications.warn("This item cannot be sold.");
        if (!itemId) return ui.notifications.warn(`Could not find "${itemName}" in the party inventory.`);

        const partyItem = partyActor.items.get(itemId);
        const maxQty = Math.max(1, Number(partyItem?.system?.quantity ?? 1));
        const qty = readRowQuantity(target, maxQty);
        const totalSell = sellPrice * qty;

        const currencyDisabled = getCurrencyMode() === "disabled";
        const vendorGoldEnabled = !currencyDisabled && Boolean(game.settings.get(MODULE_ID, "vendorGoldEnabled"));

        let reserveDeducted = false;
        if (vendorGoldEnabled && totalSell > 0) {
            const reserveRes = await queryAdjustVendorReserve(-totalSell);
            if (!reserveRes.ok) {
                if (reserveRes.reason === "merchant_no_gold") {
                    const reserve = StockManager.getVendorReserve();
                    return ui.notifications.warn(`The merchant only has ${formatPrice(reserve)} available and cannot afford this sale.`);
                }
                return ui.notifications.error("Could not update merchant gold reserve. Sale cancelled.");
            }
            reserveDeducted = true;
        }

        const result = await querySellFromParty(partyActorId, itemId, totalSell, qty);
        if (!result.ok) {
            if (reserveDeducted) await queryAdjustVendorReserve(totalSell);
            if (result.reason === "item_not_found") {
                return ui.notifications.warn(`The party no longer has a "${itemName}" to sell.`);
            }
            return ui.notifications.error("Failed to sell the item from the party inventory.");
        }

        const stockEnabled = Boolean(game.settings.get(MODULE_ID, "stockEnabled")) && !!partyActor;
        if (stockEnabled && itemUuid) await StockManager.incrementStock(itemUuid, qty);

        Hooks.callAll(`${MODULE_ID}.sell`, {
            actor: partyActor,
            itemName,
            itemUuid,
            quantity: qty,
            totalPriceCp: totalSell,
            qty,
            totalPrice: totalSell,
            source: "party"
        });

        const borderColor = getBorderColor("sell");
        const sellerName = game.user.character?.name ?? game.user.name;
        const qtyPrefix = qty > 1 ? `${qty}× ` : "";
        const body = `
            <span style="color: #ffffff; font-size: 1.1em; font-weight: bold; font-family: var(--store-font-body, sans-serif);">
                <strong>${escapeHtml(sellerName)}</strong> sold ${qtyPrefix}<strong>${escapeHtml(itemName)}</strong> from the party inventory
            </span>
            <span style="color: #d4af37; font-size: 1.2em; font-weight: bold; margin-top: 10px;">
                +${formatPrice(totalSell)}
            </span>`;

        await _postChatCard({
            title: "Item Sold",
            borderColor,
            body,
            speakerActor: game.user.character ?? partyActor
        });
        _playStoreAudio();
        storeApp.render();
    });
}

export async function handleBuybackItem(storeApp, _event, target) {
    return _withActionLock(target, async () => {
        const idx = parseInt(target.dataset.index, 10);
        if (isNaN(idx) || !storeApp.sessionBuyback[idx]) return;

        const userActor = game.user.character;
        if (!userActor) return ui.notifications.error("You need an assigned character.");

        const entry = storeApp.sessionBuyback[idx];
        const totalCost = entry.totalPrice ?? (entry.price * entry.qty);
        const currencyDisabled = getCurrencyMode() === "disabled";

        if (!currencyDisabled && getActorWealth(userActor) < totalCost) {
            return ui.notifications.warn("Insufficient funds to buy back this item.");
        }

        const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
        const hasPartyActor = !!(partyActorId && game.actors.get(partyActorId));
        const stockEnabled = Boolean(game.settings.get(MODULE_ID, "stockEnabled")) && hasPartyActor;

        // Reserve stock first so buyback cannot duplicate items already purchased by someone else
        let stockDecremented = false;
        if (stockEnabled && entry.catalogUuid) {
            const stockOk = await StockManager.decrementStock(entry.catalogUuid, entry.qty);
            if (!stockOk) {
                return ui.notifications.warn("This item is no longer available in stock for buyback.");
            }
            stockDecremented = true;
        }

        let goldDeducted = false;
        try {
            if (!currencyDisabled && totalCost > 0) {
                await deductGold(userActor, totalCost);
                goldDeducted = true;
            }

            // Normalize snapshot quantity to 1 so addOrStackItem adds exactly `entry.qty` units
            const restoredTemplate = foundry.utils.deepClone(entry.itemData);
            delete restoredTemplate._id;
            restoredTemplate.system = { ...(restoredTemplate.system || {}), quantity: 1 };

            const stack = game.settings.get(MODULE_ID, "stackPurchases") ?? true;
            await addOrStackItem(userActor, restoredTemplate, entry.qty, { stack });
        } catch (err) {
            console.error(`${MODULE_ID} | Failed to complete buyback:`, err);
            if (goldDeducted) await addGold(userActor, totalCost);
            if (stockDecremented) await StockManager.incrementStock(entry.catalogUuid, entry.qty);
            return ui.notifications.error("Could not complete buyback. Transaction rolled back.");
        }

        if (!currencyDisabled && game.settings.get(MODULE_ID, "vendorGoldEnabled") && totalCost > 0) {
            await queryAdjustVendorReserve(totalCost);
        }

        storeApp.sessionBuyback.splice(idx, 1);

        const borderColor = getBorderColor("buy");
        const qtyPrefix = entry.qty > 1 ? `${entry.qty}× ` : "";
        const body = `
            <span style="color: #ffffff; font-size: 1.1em; font-weight: bold; font-family: var(--store-font-body, sans-serif);">
                <strong>${escapeHtml(userActor.name)}</strong> bought back ${qtyPrefix}<strong>${escapeHtml(entry.name)}</strong>
            </span>
            <span style="color: #d4af37; font-size: 1.2em; font-weight: bold; margin-top: 10px;">
                -${formatPrice(totalCost)}
            </span>`;

        await _postChatCard({ title: "Item Buyback", borderColor, body, speakerActor: userActor });
        _playStoreAudio();
        storeApp.render();
    });
}

// ---------------------------------------------------------------
// Party Transfers
// ---------------------------------------------------------------

export async function handleTransferFunds(storeApp) {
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
            <label>Amount (${escapeHtml(currency)}):</label>
            <input type="text" name="amount" placeholder="${placeholderStr}">
        </div>
    `;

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
                callback: async (_event, button) => {
                    const direction = button.form.elements.direction.value;
                    const amount = parsePriceInput(button.form.elements.amount.value);
                    if (amount === null || amount <= 0) {
                        return ui.notifications.warn("Invalid amount (e.g. 15 gp or 5 sp).");
                    }

                    if (direction === "deposit") {
                        if (currencyMode !== "disabled" && amount > getActorWealth(userActor)) {
                            return ui.notifications.warn("Insufficient funds.");
                        }
                        await deductGold(userActor, amount);
                        const depositResult = await queryDepositToParty(partyActor.id, amount);
                        if (!depositResult.ok) {
                            await addGold(userActor, amount);
                            return ui.notifications.error("Failed to deposit funds. Your funds have been refunded.");
                        }
                        await _postTransferChat(userActor, partyActor, amount, "deposit");
                    } else {
                        const withdrawResult = await queryWithdrawFromParty(partyActor.id, amount);
                        if (!withdrawResult.ok) {
                            if (withdrawResult.reason === "insufficient_funds") return ui.notifications.warn("Insufficient party funds.");
                            return ui.notifications.error("Failed to withdraw funds. Please try again.");
                        }
                        await addGold(userActor, amount);
                        await _postTransferChat(userActor, partyActor, amount, "withdraw");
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
                e.preventDefault();
                e.stopPropagation();
                buttons.forEach(b => b.classList.remove("selected"));
                btn.classList.add("selected");
                if (hiddenInput) hiddenInput.value = btn.dataset.direction;
            });
        });
    });

    dialog.render(true);
}

async function _postTransferChat(userActor, partyActor, amount, type) {
    const title = type === "deposit" ? "Funds Deposited" : "Funds Withdrawn";
    const message = type === "deposit"
        ? `<strong>${escapeHtml(userActor.name)}</strong> deposited funds to <strong>${escapeHtml(partyActor.name)}</strong>.`
        : `<strong>${escapeHtml(userActor.name)}</strong> withdrew funds from <strong>${escapeHtml(partyActor.name)}</strong>.`;
    const borderColor = getBorderColor("transfer");

    const body = `
        <span style="color: #ffffff; font-size: 1.1em; font-family: var(--store-font-body, sans-serif);">
            ${message}
        </span>
        <span style="color: #d4af37; font-size: 1.3em; font-weight: bold; margin-top: 10px;">
            ${formatPrice(amount)}
        </span>`;

    await _postChatCard({ title, borderColor, body, speakerActor: userActor });
    _playStoreAudio();
}

// ---------------------------------------------------------------
// Negotiation
// ---------------------------------------------------------------

export async function handleNegotiateItem(_storeApp, _event, target) {
    if (!game.settings.get(MODULE_ID, "negotiationsEnabled")) return;
    if (game.user.isGM) return;

    const itemUuid   = target.dataset.uuid   ?? "";
    const itemId     = target.dataset.itemId ?? null;
    const itemName   = target.dataset.name   ?? "";
    const itemImg    = target.dataset.img    ?? "icons/svg/item-bag.svg";
    const basePrice  = parseInt(target.dataset.price ?? "0", 10) || 0;
    const type       = target.dataset.type   ?? "buy";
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
    const rates        = getCurrencyRatesCp();
    const minUnit      = currencyMode === "single"
        ? (rates[getSingleCurrency()] ?? rates.gp)
        : rates.gp;
    const defaultOfferCp = basePrice > 0
        ? Math.max(1, normalizePriceCp(isBuy ? basePrice * 0.8 : basePrice * 1.2, { rounding: isBuy ? "floor" : "ceil" }))
        : minUnit;
    const defaultOfferStr = formatInputPrice(defaultOfferCp);
    const placeholderStr  = currencyMode === "single" ? "e.g. 15" : "e.g. 15 gp, 5 sp";
    const listedText = basePrice > 0
        ? `Listed: <i class="fas fa-coins"></i> ${formatPrice(basePrice)}`
        : `Listed: <em>no fixed price</em>`;

    const content = `
        <div class="negotiate-offer-content">
            <div class="negotiate-offer-header">
                <span class="negotiate-offer-action ${isBuy ? "is-buy" : "is-sell"}">${isBuy ? "Buying" : "Selling"}</span>
                <div class="negotiate-offer-item">
                    <img src="${escapeHtml(itemImg)}" class="negotiate-offer-icon" data-uuid="${escapeHtml(itemUuid)}"
                         title="Click to view item" width="40" height="40">
                    <span class="negotiate-offer-name">${escapeHtml(itemName)}</span>
                </div>
                <span class="negotiate-offer-listed">${listedText}</span>
            </div>
            <div class="negotiate-offer-input-group">
                <label>Your Offer (${escapeHtml(currency)})</label>
                <div class="negotiate-offer-input-wrapper">
                    <i class="fas fa-coins"></i>
                    <input type="text" name="playerOffer" value="${escapeHtml(defaultOfferStr)}" placeholder="${placeholderStr}">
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
                    callback: (_ev, button) => resolve({ confirmed: true, value: button.form.elements["playerOffer"]?.value })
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

    const borderColor = getBorderColor(isBuy ? "buy" : "sell");
    const body = `
        <p><strong>${escapeHtml(game.user.name)}</strong> is negotiating for
        <strong>${escapeHtml(itemName)}</strong>.</p>
        <p style="color:var(--color-text-secondary);font-size:0.9em;">
            Listed: ${formatPrice(basePrice)} &mdash; Offer: ${formatPrice(playerOffer)}
        </p>`;
    await _postChatCard({ title: "Negotiation Started", borderColor, body, speakerActor: userActor });
}

export async function handleCancelNegotiation() {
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

    const borderColor = getBorderColor(null);
    const body = "<p>The GM cancelled the active negotiation.</p>";
    await _postChatCard({ title: "Negotiation Cancelled", borderColor, body });
}