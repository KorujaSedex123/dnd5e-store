/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

/**
 * GM-side negotiation window for the D&D 5e Store.
 * Auto-opens when a player starts a negotiation (via the module.js updateActor hook).
 * Reacts to Party (Group) Actor flag changes in real time. Closing this window cancels
 * the negotiation.
 */

import { MODULE_ID, NEGOTIATION_FLAG_KEY, NEGOTIATION_STAGES } from "./store-constants.js";
import {
    getSystemCurrency,
    getCurrencyMode,
    getActorWealth,
    formatInputPrice,
    parsePriceInput
} from "./store-utils.js";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export class GMNegotiationApp extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
        id: "dnd5e-store-negotiation-gm",
        window: {
            title:     "Negotiation Request",
            icon:      "fas fa-handshake",
            resizable: false,
            controls:  []
        },
        position: { width: 340, height: "auto" },
        classes:  ["dnd5e-store-negotiation-gm"],
        actions: {
            counter:  GMNegotiationApp.prototype._onCounter,
            accept:   GMNegotiationApp.prototype._onAccept,
            reject:   GMNegotiationApp.prototype._onReject,
            viewItem: GMNegotiationApp.prototype._onViewItem
        }
    };

    static BASE_APPLICATION = foundry.applications.api.ApplicationV2;

    static PARTS = {
        main: { template: "modules/dnd5e-store/templates/gm-negotiation.hbs" }
    };

    // ---------------------------------------------------------------
    // Constructor
    // ---------------------------------------------------------------

    constructor(options = {}) {
        super(options);

        this._onPartyUpdate = this._handlePartyActorUpdate.bind(this);
        Hooks.on("updateActor", this._onPartyUpdate);
    }

    // ---------------------------------------------------------------
    // Lifecycle
    // ---------------------------------------------------------------

    /**
     * Cleans up the updateActor hook on window close.
     * @param {object} options
     */
    _onClose(options) {
        Hooks.off("updateActor", this._onPartyUpdate);
        super._onClose?.(options);
    }

    /**
     * Intercepts manual close to confirm cancellation.
     * Skipped for programmatic closes (options.force = true).
     * @param {object} options
     * @returns {Promise<boolean|void>} false to abort the close
     */
    async _preClose(options) {
        if (options?.force) return;

        const flag = this._getFlag();
        if (!flag?.active) return;

        const confirmed = await DialogV2.confirm({
            window:  { title: "Cancel Negotiation" },
            content: "<p>Close and cancel the active negotiation?</p>"
        });
        if (!confirmed) return false;

        await this._cancelFlag();
    }

    // ---------------------------------------------------------------
    // Data
    // ---------------------------------------------------------------

    /**
     * Builds the Handlebars context from the current negotiation flag.
     * @param {object} options
     * @returns {Promise<object>}
     */
    async _prepareContext(options) {
        const flag  = this._getFlag() ?? {};
        const stage = flag.stage ?? NEGOTIATION_STAGES.PENDING_GM;

        let itemImg = "icons/svg/item-bag.svg";
        if (flag.itemUuid) {
            try {
                const item = await fromUuid(flag.itemUuid);
                if (item?.img) itemImg = item.img;
            } catch (err) {
                console.warn(`${MODULE_ID} | GMNegotiationApp: could not resolve item image for ${flag.itemUuid}`, err);
            }
        }

        const basePrice = flag.basePrice ?? 0;

        return {
            flag,
            stage,
            playerName:        flag.playerName  ?? "Unknown",
            itemName:          flag.itemName    ?? "",
            itemImg,
            itemUuid:          flag.itemUuid    ?? "",
            basePrice,
            type:              flag.type        ?? "buy",
            itemSource:        flag.itemSource  ?? "personal",
            playerOffer:       flag.playerOffer ?? 0,
            gmCounter:         flag.gmCounter   ?? null,
            counterInputValue: formatInputPrice(basePrice),
            currency:          getSystemCurrency(),
            currencyMode:      getCurrencyMode(),
            isPendingGm:       stage === NEGOTIATION_STAGES.PENDING_GM,
            isPendingGmFinal:  stage === NEGOTIATION_STAGES.PENDING_GM_FINAL
        };
    }

    // ---------------------------------------------------------------
    // Actions
    // ---------------------------------------------------------------

    /**
     * GM sends a counter-offer, advancing stage to PENDING_PLAYER.
     * Parses free-form currency text (e.g. "15 gp", "5 sp", or bare number) to integer cp.
     * @param {PointerEvent} event
     * @param {HTMLElement}  target
     */
    async _onCounter(event, target) {
        const input        = this.element?.querySelector("input[name='counterOffer']");
        const counterOffer = parsePriceInput(input?.value ?? "");

        if (counterOffer === null || counterOffer <= 0) {
            return ui.notifications.warn("Please enter a valid counter-offer amount (e.g. 15 gp or 5 sp).");
        }

        const partyActor = this._getPartyActor();
        const flag       = partyActor?.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY);
        if (!flag?.active) return;

        try {
            await partyActor.setFlag(MODULE_ID, NEGOTIATION_FLAG_KEY, {
                ...flag,
                gmCounter: counterOffer,
                stage:     NEGOTIATION_STAGES.PENDING_PLAYER
            });
        } catch (err) {
            console.error(`${MODULE_ID} | GMNegotiationApp._onCounter failed:`, err);
            ui.notifications.error("Could not send counter-offer.");
        }
    }

    /**
     * GM accepts the player's current offer (initial or final), triggering purchase.
     * @param {PointerEvent} event
     * @param {HTMLElement}  target
     */
    async _onAccept(event, target) {
        const partyActor = this._getPartyActor();
        const flag       = partyActor?.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY);
        if (!flag?.active) return;

        const agreedPrice = flag.playerOffer;

        if (flag.type === "buy" && getCurrencyMode() !== "disabled") {
            const playerActor = game.users.get(flag.playerId)?.character;
            if (playerActor && getActorWealth(playerActor) < agreedPrice) {
                return ui.notifications.warn(`${flag.playerName} does not have enough funds to cover this offer.`);
            }
        }

        try {
            await partyActor.setFlag(MODULE_ID, NEGOTIATION_FLAG_KEY, {
                ...flag,
                agreedPrice,
                stage: NEGOTIATION_STAGES.ACCEPTED
            });
        } catch (err) {
            console.error(`${MODULE_ID} | GMNegotiationApp._onAccept failed:`, err);
            ui.notifications.error("Could not accept the offer.");
        }
    }

    /**
     * GM rejects the player's final offer, ending the negotiation without a purchase.
     * @param {PointerEvent} event
     * @param {HTMLElement}  target
     */
    async _onReject(event, target) {
        const partyActor = this._getPartyActor();
        const flag       = partyActor?.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY);
        if (!flag?.active) return;

        try {
            await this._cancelFlag();
            this.close({ force: true });
        } catch (err) {
            console.error(`${MODULE_ID} | GMNegotiationApp._onReject failed:`, err);
            ui.notifications.error("Could not reject the offer.");
        }
    }

    /**
     * Opens the item's sheet for a quick reference look.
     * @param {PointerEvent} event
     * @param {HTMLElement}  target
     */
    async _onViewItem(event, target) {
        const uuid = target.dataset.uuid;
        if (!uuid) return;
        const doc = await fromUuid(uuid);
        if (doc?.sheet) doc.sheet.render(true);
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
        const flag = this._getFlag();

        if (!flag?.active || flag?.stage === NEGOTIATION_STAGES.CANCELLED) {
            this.close({ force: true });
            return;
        }

        if (flag?.stage === NEGOTIATION_STAGES.ACCEPTED) {
            this.render();
            return;
        }

        this.render();
    }

    async _cancelFlag() {
        const partyActor = this._getPartyActor();
        const flag       = partyActor?.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY);
        if (!flag) return;

        await partyActor.setFlag(MODULE_ID, NEGOTIATION_FLAG_KEY, {
            ...flag,
            active: false,
            stage:  NEGOTIATION_STAGES.CANCELLED
        });
        await partyActor.unsetFlag(MODULE_ID, NEGOTIATION_FLAG_KEY);
    }

    _getFlag() {
        return this._getPartyActor()?.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY) ?? null;
    }

    _getPartyActor() {
        const id = game.settings.get(MODULE_ID, "partyActorId");
        return id ? (game.actors.get(id) ?? null) : null;
    }
}
