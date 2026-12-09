/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

/**
 * Player-side negotiation window for the D&D 5e Store.
 * Opens when a player initiates a price bargain. Reacts to Party (Group) Actor flag
 * changes (via the updateActor hook) to reflect GM responses in real time.
 * Supports D&D 5e Persuasion / Deception / Intimidation haggle rolls.
 * Closing this window cancels the negotiation.
 */

import { MODULE_ID, NEGOTIATION_FLAG_KEY, NEGOTIATION_STAGES } from "./store-constants.js";
import {
    getChatWhisperRecipients,
    buildChatCard,
    getSystemCurrency,
    getCurrencyMode,
    formatPrice,
    formatInputPrice,
    parsePriceInput
} from "./store-utils.js";
import {
    queryCancelNegotiation,
    queryAcceptCounter,
    querySubmitFinalOffer,
    queryRecordNegotiationRoll
} from "./socket.js";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

const SKILL_FALLBACK_LABELS = {
    per: "Persuasion",
    dec: "Deception",
    itm: "Intimidation"
};

export class PlayerNegotiationApp extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
        id: "dnd5e-store-negotiation-player",
        window: {
            title: "Negotiate Price",
            icon: "fas fa-handshake",
            resizable: false,
            controls: []
        },
        position: { width: 320, height: "auto" },
        classes: ["dnd5e-store-negotiation-player"],
        actions: {
            acceptCounter: PlayerNegotiationApp.prototype._onAcceptCounter,
            submitFinal: PlayerNegotiationApp.prototype._onSubmitFinal,
            rollSkill: PlayerNegotiationApp.prototype._onRollSkill
        }
    };

    static BASE_APPLICATION = foundry.applications.api.ApplicationV2;

    static PARTS = {
        main: { template: "modules/dnd5e-store/templates/player-negotiation.hbs" }
    };

    // ---------------------------------------------------------------
    // Constructor
    // ---------------------------------------------------------------

    /**
     * @param {object} options
     * @param {string} options.itemUuid  - Compendium UUID of the item being negotiated
     * @param {string} options.itemName  - Display name of the item
     * @param {number} options.basePrice - The listed price in integer cp before any negotiation
     * @param {string} options.type      - "buy" or "sell"
     */
    constructor(options = {}) {
        super(options);

        this._onPartyUpdate = this._handlePartyActorUpdate.bind(this);
        Hooks.on("updateActor", this._onPartyUpdate);
    }

    // ---------------------------------------------------------------
    // Lifecycle
    // ---------------------------------------------------------------

    _onClose(options) {
        Hooks.off("updateActor", this._onPartyUpdate);
        super._onClose?.(options);
    }

    async _preClose(options) {
        if (options?.force) return;

        const partyActor = this._getPartyActor();
        const flag = partyActor?.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY);
        if (!flag?.active || flag.playerId !== game.user.id) return;

        const confirmed = await DialogV2.confirm({
            window: { title: "Cancel Negotiation" },
            content: "<p>Close and cancel the active negotiation?</p>"
        });
        if (!confirmed) return false;

        await queryCancelNegotiation();
    }

    // ---------------------------------------------------------------
    // Data
    // ---------------------------------------------------------------

    async _prepareContext(options) {
        const partyActor = this._getPartyActor();
        const flag = partyActor?.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY) ?? {};
        const stage = flag.stage ?? NEGOTIATION_STAGES.PENDING_GM;
        const basePrice = flag.basePrice ?? this.options.basePrice ?? 0;
        const gmCounter = flag.gmCounter ?? null;

        return {
            flag,
            stage,
            itemName: flag.itemName ?? this.options.itemName,
            basePrice,
            type: flag.type ?? this.options.type,
            playerOffer: flag.playerOffer ?? null,
            gmCounter,
            skillRoll: flag.skillRoll ?? null,
            finalInputValue: formatInputPrice(gmCounter ?? basePrice),
            currency: getSystemCurrency(),
            currencyMode: getCurrencyMode(),
            isPendingGm: stage === NEGOTIATION_STAGES.PENDING_GM,
            isPendingPlayer: stage === NEGOTIATION_STAGES.PENDING_PLAYER,
            isPendingGmFinal: stage === NEGOTIATION_STAGES.PENDING_GM_FINAL
        };
    }

    // ---------------------------------------------------------------
    // Actions
    // ---------------------------------------------------------------

    async _onRollSkill(event, target) {
        const skill = target.dataset.skill;
        if (!skill) return;

        const partyActor = this._getPartyActor();
        const flag = partyActor?.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY);
        if (!flag?.active || flag.skillRoll) return;

        const actor = game.user.character;
        if (!actor) return ui.notifications.error("You need an assigned character to roll a skill check.");

        if (typeof actor.rollSkill !== "function") {
            return ui.notifications.warn("Skill rolling is unavailable on this actor.");
        }

        try {
            const rolls = await actor.rollSkill({ skill });
            const roll = Array.isArray(rolls) ? rolls[0] : rolls;
            const total = roll?.total;
            if (total === undefined || total === null) return;

            const rawLabel = CONFIG?.DND5E?.skills?.[skill]?.label;
            const label = rawLabel
                ? (game.i18n?.localize?.(rawLabel) ?? rawLabel)
                : (SKILL_FALLBACK_LABELS[skill] || skill);

            const result = await queryRecordNegotiationRoll({ skill, label, total });
            if (!result.ok) {
                ui.notifications.error(`${MODULE_ID} | Could not record skill check: ${result.reason}`);
            }
        } catch (err) {
            console.error(`${MODULE_ID} | PlayerNegotiationApp._onRollSkill failed:`, err);
            ui.notifications.error("Could not complete the skill check.");
        }
    }

    async _onAcceptCounter(event, target) {
        const partyActor = this._getPartyActor();
        const flag = partyActor?.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY);
        if (!flag?.gmCounter) return;

        const result = await queryAcceptCounter(flag.gmCounter);
        if (!result.ok) {
            if (result.reason === "insufficient_funds") {
                ui.notifications.warn("You do not have enough funds to cover this offer.");
            } else if (result.reason === "merchant_no_gold") {
                ui.notifications.warn(game.i18n.localize("DND5E_STORE.Notifications.MerchantNoGold"));
            }
            else {
                ui.notifications.error(`${MODULE_ID} | Could not accept counter: ${result.reason}`);
            }
        }
    }

    async _onSubmitFinal(event, target) {
        const input = this.element?.querySelector("input[name='finalOffer']");
        const finalOffer = parsePriceInput(input?.value ?? "");

        if (finalOffer === null || finalOffer <= 0) {
            return ui.notifications.warn("Please enter a valid offer amount (e.g. 15 gp or 5 sp).");
        }

        const flag = this._getPartyActor()?.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY);
        if (flag?.type === "sell" && finalOffer < (flag.basePrice ?? 0)) {
            return ui.notifications.warn("Sell offer cannot be lower than the base price.");
        }

        const result = await querySubmitFinalOffer(finalOffer);
        if (!result.ok) {
            ui.notifications.error(`${MODULE_ID} | Could not submit final offer: ${result.reason}`);
        }
    }

    // ---------------------------------------------------------------
    // Internal helpers
    // ---------------------------------------------------------------

    _handlePartyActorUpdate(actor, changes) {
        const partyActorId = game.settings.get(MODULE_ID, "partyActorId");
        if (actor.id !== partyActorId) return;

        const negChanges = foundry.utils.getProperty(changes, `flags.${MODULE_ID}.${NEGOTIATION_FLAG_KEY}`);
        if (negChanges === undefined) return;

        this._onFlagChanged();
    }

    _onFlagChanged() {
        const flag = this._getPartyActor()?.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY);

        if (flag?.stage === NEGOTIATION_STAGES.ACCEPTED && flag.playerId === game.user.id) {
            this._postNegotiationChat("accepted", flag.agreedPrice, flag);
            this.close({ force: true });
            return;
        }

        if (!flag?.active || flag?.stage === NEGOTIATION_STAGES.CANCELLED) {
            this._postNegotiationChat("cancelled", null, flag);
            this.close({ force: true });
            return;
        }

        this.render();
    }

    async _postNegotiationChat(result, agreedPrice, flag) {
        if (!flag?.playerId || flag.playerId !== game.user.id) return;

        const isBuy = (flag?.type ?? this.options.type) === "buy";
        const itemName = flag?.itemName ?? this.options.itemName;
        const playerName = flag?.playerName ?? game.user.name;

        let title, borderColor, body;

        if (result === "accepted") {
            borderColor = "#27ae60";
            title = "Negotiation Accepted";
            body = `
                <strong>${playerName}</strong> ${isBuy ? "bought" : "sold"}
                <strong>${itemName}</strong> for
                <strong>${formatPrice(agreedPrice)}</strong>
                <span style="color:var(--color-text-secondary)"> (listed: ${flag?.basePrice != null ? formatPrice(flag.basePrice) : "?"})</span>`;
        } else {
            borderColor = "#C9A060";
            title = "Negotiation Cancelled";
            body = `The negotiation for <strong>${itemName}</strong> was cancelled.`;
        }

        const ChatMessageCls = foundry?.documents?.ChatMessage ?? ChatMessage;
        const chatData = {
            content: buildChatCard({ title, borderColor, body }),
            speaker: ChatMessageCls.getSpeaker({ actor: game.user.character })
        };
        const whisperTo = getChatWhisperRecipients();
        if (whisperTo) chatData.whisper = whisperTo;

        await ChatMessageCls.create(chatData);
    }

    _getPartyActor() {
        const id = game.settings.get(MODULE_ID, "partyActorId");
        return id ? (game.actors.get(id) ?? null) : null;
    }
}
