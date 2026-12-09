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
import { queryCancelNegotiation, queryAcceptCounter, querySubmitFinalOffer } from "./socket.js";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export class PlayerNegotiationApp extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
        id: "dnd5e-store-negotiation-player",
        window: {
            title:     "Negotiate Price",
            icon:      "fas fa-handshake",
            resizable: false,
            controls:  []
        },
        position: { width: 320, height: "auto" },
        classes:  ["dnd5e-store-negotiation-player"],
        actions: {
            acceptCounter: PlayerNegotiationApp.prototype._onAcceptCounter,
            submitFinal:   PlayerNegotiationApp.prototype._onSubmitFinal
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
        const flag       = partyActor?.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY);
        if (!flag?.active || flag.playerId !== game.user.id) return;

        const confirmed = await DialogV2.confirm({
            window:  { title: "Cancel Negotiation" },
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
        const flag       = partyActor?.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY) ?? {};
        const stage      = flag.stage ?? NEGOTIATION_STAGES.PENDING_GM;
        const basePrice  = flag.basePrice ?? this.options.basePrice ?? 0;
        const gmCounter  = flag.gmCounter ?? null;

        return {
            flag,
            stage,
            itemName:         flag.itemName  ?? this.options.itemName,
            basePrice,
            type:             flag.type      ?? this.options.type,
            playerOffer:      flag.playerOffer ?? null,
            gmCounter,
            finalInputValue:  formatInputPrice(gmCounter ?? basePrice),
            currency:         getSystemCurrency(),
            currencyMode:     getCurrencyMode(),
            isPendingGm:      stage === NEGOTIATION_STAGES.PENDING_GM,
            isPendingPlayer:  stage === NEGOTIATION_STAGES.PENDING_PLAYER,
            isPendingGmFinal: stage === NEGOTIATION_STAGES.PENDING_GM_FINAL
        };
    }

    // ---------------------------------------------------------------
    // Actions
    // ---------------------------------------------------------------

    async _onAcceptCounter(event, target) {
        const partyActor = this._getPartyActor();
        const flag       = partyActor?.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY);
        if (!flag?.gmCounter) return;

        const result = await queryAcceptCounter(flag.gmCounter);
        if (!result.ok) {
            if (result.reason === "insufficient_funds") {
                ui.notifications.warn("You do not have enough funds to cover this offer.");
            } else {
                ui.notifications.error(`${MODULE_ID} | Could not accept counter: ${result.reason}`);
            }
        }
    }

    async _onSubmitFinal(event, target) {
        const input      = this.element?.querySelector("input[name='finalOffer']");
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

        const isBuy      = (flag?.type ?? this.options.type) === "buy";
        const itemName   = flag?.itemName ?? this.options.itemName;
        const playerName = flag?.playerName ?? game.user.name;

        let title, borderColor, body;

        if (result === "accepted") {
            borderColor = "#27ae60";
            title       = "Negotiation Accepted";
            body        = `
                <strong>${playerName}</strong> ${isBuy ? "bought" : "sold"}
                <strong>${itemName}</strong> for
                <strong>${formatPrice(agreedPrice)}</strong>
                <span style="color:var(--color-text-secondary)"> (listed: ${flag?.basePrice != null ? formatPrice(flag.basePrice) : "?"})</span>`;
        } else {
            borderColor = "#C9A060";
            title       = "Negotiation Cancelled";
            body        = `The negotiation for <strong>${itemName}</strong> was cancelled.`;
        }

        const chatData = {
            content: buildChatCard({ title, borderColor, body }),
            speaker: ChatMessage.getSpeaker({ actor: game.user.character })
        };
        const whisperTo = getChatWhisperRecipients();
        if (whisperTo) chatData.whisper = whisperTo;

        await foundry.documents.ChatMessage.create(chatData);
    }

    _getPartyActor() {
        const id = game.settings.get(MODULE_ID, "partyActorId");
        return id ? (game.actors.get(id) ?? null) : null;
    }
}
