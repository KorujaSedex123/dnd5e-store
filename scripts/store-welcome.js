/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

import { MODULE_ID } from "./store-constants.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Welcome Screen Application
 * Displays introductory information and links to the manual.
 */
export class StoreWelcome extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
        id: "dnd5e-store-welcome",
        tag: "form",
        window: {
            title: "Welcome",
            icon: "fas fa-door-open",
            resizable: false,
            controls: []
        },
        position: { width: 500, height: "auto" },
        classes: ["dnd5e-store-welcome"],
        actions: {
            openJournal: StoreWelcome.prototype._onOpenJournal,
            closeWelcome: StoreWelcome.prototype._onCloseWelcome
        }
    };

    static BASE_APPLICATION = foundry.applications.api.ApplicationV2;

    static PARTS = {
        main: {
            template: "modules/dnd5e-store/templates/welcome.hbs"
        }
    };

    async _prepareContext(options) {
        return {
            journalUuid: "Compendium.dnd5e-store.journals.JournalEntry.fIXCeXWeDbAu3uFg"
        };
    }

    /**
     * Opens the linked Journal Entry from the compendium
     */
    async _onOpenJournal(event, target) {
        const uuid = target.dataset.uuid;
        try {
            const doc = await fromUuid(uuid);
            if (doc) {
                doc.sheet.render(true);
            } else {
                ui.notifications.warn(`${MODULE_ID} | Journal Entry not found. Please ensure the module content is active.`);
            }
        } catch (err) {
            console.error(`${MODULE_ID} | Error loading journal:`, err);
            ui.notifications.error("Could not load the Read Me journal.");
        }
    }

    /**
     * Closes the window and saves the preference if checkbox is checked
     */
    async _onCloseWelcome(event, target) {
        const form = this.element;
        const checkbox = form.querySelector("input[name='doNotShow']");

        if (checkbox && checkbox.checked) {
            await game.settings.set(MODULE_ID, "welcomeScreenShown", true);
        }

        this.close();
    }
}
