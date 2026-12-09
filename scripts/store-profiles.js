/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

import { StockManager } from "./stock-manager.js";
import { MODULE_ID, SHOP_PRESETS, PROFILE_SETTINGS } from "./store-constants.js";
import { showStoreDialog, escapeHtml } from "./store-utils.js";

const { DialogV2 } = foundry.applications.api;

export const FACTORY_DEFAULT_PROFILE = Object.freeze({
    storeName: "D&D 5e: Store",
    priceModifier: 100,
    allowedRarities: {},
    hiddenCategories: {},
    customCompendiums: [],
    priceOverrides: {},
    saleDiscount: 10,
    saleItems: {},
    hiddenItems: {},
    blockedSaleItems: {},
    blockedPurchaseItems: {},
    lockedItems: {},
    epicItems: {},
    epicIcon: "fa-star",
    epicColor: "#9b59b6",
    epicLabel: "Epic",
    epicEffect: "shine",
    partyActorId: "",
    customTabName: "General",
    customTabCompendiums: ["dnd5e-store.general-items"],
    customTabRarityGroup: true,
    useDefaultCompendiums: true,
    sellRatio: 0.5,
    stockEnabled: false,
    showStockQuantity: true,
    randomizerSettings: {},
    currencyMode: "all",
    singleCurrency: "gp",
    includeElectrum: false,
    useRarityFallbackPrices: true,
    stackPurchases: true,
    vendorName: "",
    vendorDescription: "",
    vendorImage: "",
    vendorActorId: "",
    vendorGoldEnabled: false,
    vendorGoldReserve: 0,
    vendorRelationships: {},
    vendorRelationLevels: { "-2": 25, "-1": 10, "0": 0, "1": 10, "2": 25 },
    vendorCharismaEnabled: false,
    vendorCharismaModifier: 1.5,
    vendorCharismaSource: "cha",
    negotiationsEnabled: false
});

function _valuesEqual(a, b) {
    if (a === b) return true;
    if (a && b && typeof a === "object" && typeof b === "object") {
        if (Array.isArray(a) !== Array.isArray(b)) return false;
        if (Array.isArray(a)) {
            if (a.length !== b.length) return false;
            return a.every((item, idx) => _valuesEqual(item, b[idx]));
        }
        return foundry.utils.objectsEqual(a, b);
    }
    return false;
}

async function _syncLinkedNpcProfileName(oldName, newName) {
    if (!oldName || oldName === newName) return;
    for (const actor of game.actors) {
        if (actor.getFlag(MODULE_ID, "profileName") === oldName) {
            if (newName) {
                await actor.setFlag(MODULE_ID, "profileName", newName).catch(() => {});
            } else {
                await actor.unsetFlag(MODULE_ID, "profileName").catch(() => {});
            }
        }
    }
}

/**
 * Applies a saved store profile or built-in starter preset to world settings.
 * Skips unchanged settings to minimize network broadcasts.
 * @param {string} profileName
 */
export async function applyProfileByName(profileName) {
    let profileData;

    if (profileName === "Default") {
        profileData = foundry.utils.deepClone(FACTORY_DEFAULT_PROFILE);
    } else {
        const profiles = game.settings.get(MODULE_ID, "storeProfiles") || {};
        if (profiles[profileName]) {
            profileData = profiles[profileName];
        } else if (SHOP_PRESETS[profileName]) {
            profileData = {
                ...foundry.utils.deepClone(FACTORY_DEFAULT_PROFILE),
                // Preserve the world's configured party actor & currency settings when loading a starter preset
                partyActorId: game.settings.get(MODULE_ID, "partyActorId") || "",
                currencyMode: game.settings.get(MODULE_ID, "currencyMode") || "all",
                singleCurrency: game.settings.get(MODULE_ID, "singleCurrency") || "gp",
                includeElectrum: game.settings.get(MODULE_ID, "includeElectrum") ?? false,
                negotiationsEnabled: game.settings.get(MODULE_ID, "negotiationsEnabled") ?? false,
                ...foundry.utils.deepClone(SHOP_PRESETS[profileName])
            };
        } else {
            ui.notifications.error(`Profile "${profileName}" not found.`);
            return;
        }
    }

    for (const key of PROFILE_SETTINGS) {
        if (!Object.prototype.hasOwnProperty.call(profileData, key)) continue;
        const currentVal = game.settings.get(MODULE_ID, key);
        if (!_valuesEqual(currentVal, profileData[key])) {
            await game.settings.set(MODULE_ID, key, profileData[key]);
        }
    }

    if (game.settings.get(MODULE_ID, "currentProfile") !== profileName) {
        await game.settings.set(MODULE_ID, "currentProfile", profileName);
    }

    if (game.user.isGM) {
        await StockManager.initializeStockData();
    }
}

export async function openSavePresetDialog(storeApp) {
    const profiles = foundry.utils.deepClone(game.settings.get(MODULE_ID, "storeProfiles")) || {};
    const currentProfile = game.settings.get(MODULE_ID, "currentProfile") || "Default";
    const existingNames = Object.keys(profiles).filter(n => n !== "Default");
    const defaultSelection = (currentProfile !== "Default" && existingNames.includes(currentProfile))
        ? currentProfile
        : "__new__";

    let selectOptions = `<option value="__new__" ${defaultSelection === "__new__" ? "selected" : ""}>Add a New Profile</option>`;
    for (const name of existingNames) {
        const escaped = escapeHtml(name);
        selectOptions += `<option value="${escaped}" ${defaultSelection === name ? "selected" : ""}>${escaped}</option>`;
    }

    const isNewDefault = defaultSelection === "__new__";
    const escapedDefault = isNewDefault ? "" : escapeHtml(defaultSelection);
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
            <input type="text" name="profileName" class="save-profile-name-input" maxlength="22" value="${escapedDefault}" placeholder="Enter profile name">
        </div>
        <div class="save-profile-overwrite-warning" style="display: ${isNewDefault ? "none" : "flex"};">
            <i class="fas fa-exclamation-triangle"></i>
            <span>The selected profile will be overwritten with the current store settings.</span>
        </div>`;

    const result = await new Promise((resolve) => {
        const dialog = new DialogV2({
            window: { title: "Save Store Profile", icon: "fas fa-save" },
            content: contentHtml,
            classes: ["dnd5e-store-dialog"],
            modal: true,
            buttons: [
                {
                    action: "confirm",
                    label: isNewDefault ? "Create New" : "Overwrite Profile",
                    icon: "fas fa-save",
                    callback: (_event, button) => {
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
                nameLabel.textContent = isNew
                    ? "Choose the New Profile Name:"
                    : "Update the Name of the Current Profile:";
                warning.style.display = isNew ? "none" : "flex";
                if (confirmBtn) {
                    const labelEl = confirmBtn.querySelector("label") || confirmBtn;
                    labelEl.textContent = isNew ? "Create New" : "Overwrite Profile";
                }
                if (isNew) {
                    nameInput.value = "";
                    nameInput.placeholder = "Enter profile name";
                } else {
                    nameInput.value = select.value;
                    nameInput.placeholder = "Rename or keep current name";
                }
            });
        });

        dialog.render(true);
    });

    if (!result.confirmed) return;

    const selectedProfile = result.formData?.profileSelect;
    const inputName = result.formData?.profileName?.trim();
    const isNew = selectedProfile === "__new__";

    let name;
    let renamedFrom = null;
    if (isNew) {
        name = inputName;
        if (!name) return ui.notifications.error("Please enter a name for the new profile.");
    } else {
        name = inputName || selectedProfile;
        if (name !== selectedProfile && profiles[selectedProfile]) {
            delete profiles[selectedProfile];
            renamedFrom = selectedProfile;
        }
    }

    if (name === "Default") {
        return ui.notifications.error("You cannot overwrite the factory 'Default' profile. Please choose another name.");
    }

    const currentSettings = {};
    for (const key of PROFILE_SETTINGS) {
        currentSettings[key] = game.settings.get(MODULE_ID, key);
    }

    profiles[name] = currentSettings;
    await game.settings.set(MODULE_ID, "storeProfiles", profiles);
    await game.settings.set(MODULE_ID, "currentProfile", name);

    if (renamedFrom) {
        await _syncLinkedNpcProfileName(renamedFrom, name);
    }

    const vendorActorId = game.settings.get(MODULE_ID, "vendorActorId");
    if (vendorActorId) {
        const npc = game.actors.get(vendorActorId);
        if (npc) await npc.setFlag(MODULE_ID, "profileName", name).catch(() => {});
    }

    storeApp.render();
}

export async function openLoadPresetDialog(storeApp) {
    const selectEl = storeApp.element?.querySelector(".preset-select");
    if (!selectEl) return;
    const profileName = selectEl.value;

    const confirm = await showStoreDialog({
        title: "Load Profile",
        icon: "fas fa-folder-open",
        headerText: "Load Profile",
        headerColor: "#D4AF37",
        message: `Are you sure you want to load the profile <b>"${escapeHtml(profileName)}"</b>?`,
        description: "This will overwrite current store settings."
    });
    if (!confirm) return;

    await applyProfileByName(profileName);
    storeApp.render();
}

export async function openDeletePresetDialog(storeApp) {
    const selectEl = storeApp.element?.querySelector(".preset-select");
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
        title: "Delete Profile",
        icon: "fas fa-trash",
        headerText: "Delete Profile",
        headerColor: "#D32F2F",
        message: `Are you sure you want to delete the profile <b>"${escapeHtml(profileName)}"</b>?`,
        description: "This action cannot be undone."
    });
    if (!confirm) return;

    delete profiles[profileName];
    await game.settings.set(MODULE_ID, "storeProfiles", profiles);
    await StockManager.clearProfileStock(profileName);
    await _syncLinkedNpcProfileName(profileName, null);
    await game.settings.set(MODULE_ID, "currentProfile", "Default");
    storeApp.render();
}