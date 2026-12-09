import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    getItemRarity,
    classifyItemCategory,
    isActorProficientWithItem,
    getProjectedEncumbrance,
    addOrStackItem
} from "../scripts/store-utils.js";
import {
    cleanDescription,
    cleanDescriptionString,
    parseDamageValue
} from "../scripts/item-display.js";

describe("store-utils — raridade e classificação de categorias", () => {
    it("resolve raridade a partir de flag, system.rarity e system.rarities", () => {
        assert.equal(getItemRarity({ flags: { "dnd5e-store": { rarity: "legendary" } } }), "legendary");
        assert.equal(getItemRarity({ system: { rarity: "Very Rare" } }), "veryRare");
        assert.equal(getItemRarity({ system: { rarities: ["uncommon"] } }), "uncommon");
        assert.equal(getItemRarity({ system: {} }), "mundane");
    });

    it("roteia contêineres e ferramentas mágicas para Magic & Loot", () => {
        const backpack = { type: "container", system: { rarity: "" } };
        const bagOfHolding = { type: "container", system: { rarity: "uncommon" } };
        const magicTool = { type: "tool", system: { properties: new Set(["mgc"]) } };
        const shield = { type: "equipment", system: { type: { value: "shield" } } };

        assert.equal(classifyItemCategory(backpack), "Gear & Tools");
        assert.equal(classifyItemCategory(bagOfHolding), "Magic & Loot");
        assert.equal(classifyItemCategory(magicTool), "Magic & Loot");
        assert.equal(classifyItemCategory(shield), "Armor & Shields");
    });
});

describe("store-utils — proficiência, carga e empilhamento", () => {
    it("verifica proficiência com armas, armaduras, ferramentas e traços customizados", () => {
        const actor = {
            system: {
                traits: {
                    weaponProf: { value: new Set(["sim"]), custom: "Longsword; Whip" },
                    armorProf: { value: new Set(["lgt", "med"]) },
                    toolProf: { value: new Set([]) }
                },
                tools: { thief: { value: 1 } }
            }
        };

        const longsword = { name: "Longsword", type: "weapon", system: { type: { value: "martialM", baseItem: "longsword" } } };
        const greataxe = { name: "Greataxe", type: "weapon", system: { type: { value: "martialM", baseItem: "greataxe" } } };
        const plate = { name: "Plate", type: "equipment", system: { type: { value: "heavy" } } };
        const thievesTools = { name: "Thieves' Tools", type: "tool", system: { type: { value: "art", baseItem: "thief" } } };
        const potion = { name: "Potion of Healing", type: "consumable", system: {} };

        assert.equal(isActorProficientWithItem(actor, longsword), true);
        assert.equal(isActorProficientWithItem(actor, greataxe), false);
        assert.equal(isActorProficientWithItem(actor, plate), false);
        assert.equal(isActorProficientWithItem(actor, thievesTools), true);
        assert.equal(isActorProficientWithItem(actor, potion), null);
    });

    it("projeta sobrecarga considerando quantidade do pacote e número de compras", () => {
        const actor = { system: { attributes: { encumbrance: { value: 90, max: 100 } } } };
        const arrows = { system: { weight: { value: 0.05 }, quantity: 20 } }; // 1 lb por pacote

        const ok = getProjectedEncumbrance(actor, arrows, 5);
        assert.equal(ok.addedWeight, 5);
        assert.equal(ok.wouldEncumber, false);

        const heavy = getProjectedEncumbrance(actor, arrows, 15);
        assert.equal(heavy.addedWeight, 15);
        assert.equal(heavy.wouldEncumber, true);
    });

    it("empilha consumíveis desequipados e cria documentos separados para armas", async () => {
        let updatedPayload = null;
        const existingPotion = {
            name: "Potion of Healing",
            type: "consumable",
            system: { equipped: false, identified: true, quantity: 2 },
            _stats: { compendiumSource: "Compendium.dnd5e.equipment24.Item.pot1" },
            update: async (payload) => { updatedPayload = payload; return payload; }
        };

        let createdDocs = null;
        const actor = {
            items: [existingPotion],
            createEmbeddedDocuments: async (_type, docs) => { createdDocs = docs; return docs; }
        };

        const packPotion = {
            uuid: "Compendium.dnd5e.equipment24.Item.pot1",
            name: "Potion of Healing",
            type: "consumable",
            system: { quantity: 1, identified: true }
        };

        await addOrStackItem(actor, packPotion, 3, { stack: true });
        assert.deepEqual(updatedPayload, { "system.quantity": 5 });
        assert.equal(createdDocs, null);

        const packSword = {
            uuid: "Compendium.dnd5e.equipment24.Item.swd1",
            name: "Longsword",
            type: "weapon",
            system: { quantity: 1 }
        };

        await addOrStackItem(actor, packSword, 2, { stack: true });
        assert.equal(createdDocs.length, 2);
        assert.equal(createdDocs[0]._stats.compendiumSource, packSword.uuid);
    });
});

describe("item-display — sanitização e média de dano", () => {
    it("remove tags HTML inseguras preservando apenas <p> e <br>", () => {
        const dirty = '<p>Afiada<br><script>alert(1)</script><img src=x onerror=alert(1)></p>';
        assert.equal(cleanDescriptionString(dirty), "<p>Afiada<br>alert(1)</p>");
        assert.equal(cleanDescription("a".repeat(400)).length, 300);
    });

    it("calcula dano médio esperado de fórmulas D&D 5e", () => {
        assert.equal(parseDamageValue("1d8+2 (Slashing)"), 6.5);
        assert.equal(parseDamageValue("2d6 - 1"), 6);
        assert.equal(parseDamageValue("1d10"), 5.5);
        assert.equal(parseDamageValue("Custom"), null);
        assert.equal(parseDamageValue(""), null);
    });
});