/*!
 * D&D 5e: Store
 * 2025 https://github.com/brunocalado
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3.
 */

import { buildComparisonData } from "./item-comparison.js";

const ALLOWED_TOOLTIP_TAGS = new Set([
    "p", "br", "b", "i", "em", "strong", "ul", "ol", "li", "span", "hr"
]);

/**
 * Sanitizes tooltip HTML by stripping comments, disallowed tags, and all HTML attributes
 * from allowed tags so event handlers (e.g. onmouseover) cannot execute.
 * @param {string} html
 * @returns {string}
 */
export function sanitizeTooltipHtml(html) {
    if (!html) return "";
    return String(html)
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/<(\/?)([a-z0-9]+)(?:\s[^>]*)?\/?>/gi, (_match, closing, tag) => {
            const lower = tag.toLowerCase();
            if (!ALLOWED_TOOLTIP_TAGS.has(lower)) return "";
            return closing ? `</${lower}>` : `<${lower}>`;
        });
}

/**
 * Manages tracked tooltip timers and DOM overlays for the main store window.
 */
export class TooltipManager {
    constructor() {
        /** @type {Set<number>} */
        this._timers = new Set();
    }

    schedule(fn, delay) {
        const id = setTimeout(() => {
            this._timers.delete(id);
            fn();
        }, delay);
        this._timers.add(id);
        return id;
    }

    cancel(id) {
        if (id !== null && id !== undefined) {
            clearTimeout(id);
            this._timers.delete(id);
        }
    }

    clearAll() {
        for (const id of this._timers) clearTimeout(id);
        this._timers.clear();
        document.querySelectorAll(".dnd5e-store-tooltip, .vendor-info-tooltip, .dnd5e-comparison-tooltip")
            .forEach(el => el.remove());
    }

    bindAll(html) {
        this.setupDescriptionTooltips(html);
        this.setupComparisonTooltips(html);
        this.setupVendorTooltip(html);
    }

    setupDescriptionTooltips(html) {
        const itemNames = html.querySelectorAll(".store-item-name[data-item-desc]");
        let tooltipTimeout = null;

        itemNames.forEach(nameEl => {
            nameEl.addEventListener("mouseenter", (e) => {
                const text = e.currentTarget.dataset.itemDesc;
                if (!text) return;
                const target = e.currentTarget;
                this.cancel(tooltipTimeout);

                tooltipTimeout = this.schedule(async () => {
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
                    tooltip.innerHTML = sanitizeTooltipHtml(resolvedText);
                    document.body.appendChild(tooltip);

                    const rect = target.getBoundingClientRect();
                    tooltip.style.left = `${rect.left}px`;
                    tooltip.style.top = `${rect.bottom + 8}px`;

                    const tooltipRect = tooltip.getBoundingClientRect();
                    if (tooltipRect.right > window.innerWidth - 10) {
                        tooltip.style.left = `${window.innerWidth - tooltipRect.width - 10}px`;
                    }
                    if (tooltipRect.bottom > window.innerHeight - 10) {
                        tooltip.style.top = `${rect.top - tooltipRect.height - 8}px`;
                    }
                }, 600);
            });

            nameEl.addEventListener("mouseleave", () => {
                this.cancel(tooltipTimeout);
                tooltipTimeout = null;
                document.querySelectorAll(".dnd5e-store-tooltip").forEach(t => t.remove());
            });
        });
    }

    setupVendorTooltip(html) {
        const trigger = html.querySelector(".vendor-info-trigger");
        if (!trigger) return;

        let tooltipEl = null;
        let showTimeout = null;

        trigger.addEventListener("mouseenter", () => {
            this.cancel(showTimeout);
            showTimeout = this.schedule(async () => {
                document.querySelectorAll(".vendor-info-tooltip").forEach(t => t.remove());

                const templateData = {
                    vendorName:          trigger.dataset.vendorName          ?? "",
                    vendorImage:         trigger.dataset.vendorImage         ?? "",
                    vendorDescription:   trigger.dataset.vendorDesc          ?? "",
                    vendorRelationLabel: trigger.dataset.vendorRelation      ?? "",
                    vendorRelationColor: trigger.dataset.vendorRelationColor ?? "#95a5a6"
                };

                const templatePath = "modules/dnd5e-store/templates/partials/vendor-tooltip.hbs";
                const tooltipHtml = await foundry.applications.handlebars.renderTemplate(templatePath, templateData);

                if (!trigger.isConnected) return;

                const container = document.createElement("div");
                container.innerHTML = tooltipHtml;
                tooltipEl = container.firstElementChild;
                document.body.appendChild(tooltipEl);

                const rect = trigger.getBoundingClientRect();
                const tipRect = tooltipEl.getBoundingClientRect();
                let top = rect.top - tipRect.height - 10;
                if (top < 10) top = rect.bottom + 10;
                let left = rect.left + (rect.width / 2) - (tipRect.width / 2);
                if (left < 10) left = 10;
                if (left + tipRect.width > window.innerWidth - 10) {
                    left = window.innerWidth - tipRect.width - 10;
                }

                tooltipEl.style.position = "fixed";
                tooltipEl.style.left = `${left}px`;
                tooltipEl.style.top = `${top}px`;
                tooltipEl.style.zIndex = "10000";
            }, 400);
        });

        trigger.addEventListener("mouseleave", () => {
            this.cancel(showTimeout);
            showTimeout = null;
            if (tooltipEl) {
                tooltipEl.remove();
                tooltipEl = null;
            }
        });
    }

    setupComparisonTooltips(html) {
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

                this.cancel(compareTooltipTimeout);
                this.cancel(compareTooltipRemoveTimeout);

                compareTooltipTimeout = this.schedule(async () => {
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
                    if (left + tooltipRect.width > window.innerWidth - 10) {
                        left = window.innerWidth - tooltipRect.width - 10;
                    }
                    if (top + tooltipRect.height > window.innerHeight - 10) {
                        top = window.innerHeight - tooltipRect.height - 10;
                    }

                    tooltip.style.position = "fixed";
                    tooltip.style.left = `${left}px`;
                    tooltip.style.top = `${top}px`;
                    tooltip.style.zIndex = "10000";

                    tooltip.addEventListener("mouseenter", () => {
                        this.cancel(compareTooltipRemoveTimeout);
                        compareTooltipRemoveTimeout = null;
                    });
                    tooltip.addEventListener("mouseleave", () => {
                        compareTooltipRemoveTimeout = this.schedule(() => { tooltip.remove(); }, 200);
                    });
                }, 400);
            });

            btn.addEventListener("mouseleave", () => {
                this.cancel(compareTooltipTimeout);
                compareTooltipTimeout = null;
                compareTooltipRemoveTimeout = this.schedule(() => {
                    document.querySelectorAll(".dnd5e-comparison-tooltip").forEach(t => t.remove());
                }, 200);
            });
        });
    }
}