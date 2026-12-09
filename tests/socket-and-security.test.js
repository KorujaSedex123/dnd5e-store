import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import { registerQueryHandlers, queryGMRespondNeg } from "../scripts/socket.js";
import { sanitizeTooltipHtml } from "../scripts/store-tooltips.js";
import { escapeHtml, matchesCustomCategory } from "../scripts/store-utils.js";
import { formatPrice } from "../scripts/currency.js";
import { MODULE_ID, NEGOTIATION_FLAG_KEY, NEGOTIATION_STAGES } from "../scripts/store-constants.js";

function setByPath(obj, path, value) {
    const parts = path.split(".");
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
        if (!cur[parts[i]] || typeof cur[parts[i]] !== "object") cur[parts[i]] = {};
        cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = value;
}

function getByPath(obj, path) {
    return path.split(".").reduce((acc, part) => (acc != null ? acc[part] : undefined), obj);
}

function createMockActor({ id, currency = { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 }, items = [] }) {
    return {
        id,
        system: { currency: { ...currency } },
        flags: {},
        items: new Map(items.map(i => [i.id, i])),
        getFlag(scope, key) {
            return getByPath(this.flags?.[scope], key);
        },
        async setFlag(scope, key, value) {
            if (!this.flags[scope]) this.flags[scope] = {};
            setByPath(this.flags[scope], key, structuredClone(value));
        },
        async unsetFlag(scope, key) {
            if (!this.flags[scope]) return;
            delete this.flags[scope][key];
        },
        async update(changes) {
            for (const [path, value] of Object.entries(changes)) {
                setByPath(this, path, structuredClone(value));
            }
        }
    };
}

describe("socket.js — segurança, permissões e negociações", () => {
    let settings;
    let partyActor;
    let victimActor;
    let playerActor;

    beforeEach(() => {
        settings = new Map([
            ["partyActorId", "party-1"],
            ["currencyMode", "all"],
            ["singleCurrency", "gp"],
            ["includeElectrum", false],
            ["negotiationsEnabled", true],
            ["stockEnabled", true],
            ["currentProfile", "Default"],
            ["vendorGoldEnabled", true],
            ["vendorGoldReserve", 500]
        ]);

        partyActor = createMockActor({
            id: "party-1",
            currency: { pp: 0, gp: 50, ep: 0, sp: 0, cp: 0 }
        });

        victimActor = createMockActor({
            id: "other-actor",
            currency: { pp: 0, gp: 100, ep: 0, sp: 0, cp: 0 },
            items: [{ id: "item-1", system: { quantity: 1 }, delete: async () => {}, update: async () => {} }]
        });

        playerActor = createMockActor({
            id: "pc-1",
            currency: { pp: 0, gp: 20, ep: 0, sp: 0, cp: 0 }
        });

        globalThis.CONFIG = { queries: {} };
        globalThis.foundry = {
            utils: { deepClone: (obj) => structuredClone(obj) }
        };
        globalThis.game = {
            user: { isGM: true },
            settings: {
                get: (_mod, key) => settings.get(key),
                set: async (_mod, key, val) => { settings.set(key, val); }
            },
            actors: new Map([
                [partyActor.id, partyActor],
                [victimActor.id, victimActor],
                [playerActor.id, playerActor]
            ]),
            users: new Map([
                ["u1", { id: "u1", character: playerActor }]
            ])
        };

        registerQueryHandlers();
    });

    afterEach(() => {
        delete globalThis.CONFIG;
        delete globalThis.foundry;
        delete globalThis.game;
    });

    it("bloqueia operações financeiras em Atores que não são o partyActorId configurado", async () => {
        const dep = await CONFIG.queries[`${MODULE_ID}.depositToParty`]({ partyActorId: "other-actor", amount: 500 });
        const wd = await CONFIG.queries[`${MODULE_ID}.withdrawFromParty`]({ partyActorId: "other-actor", amount: 500 });
        const sell = await CONFIG.queries[`${MODULE_ID}.sellFromParty`]({ partyActorId: "other-actor", itemId: "item-1", amount: 500, qty: 1 });

        assert.deepEqual(dep, { ok: false, reason: "no_party_actor" });
        assert.deepEqual(wd, { ok: false, reason: "no_party_actor" });
        assert.deepEqual(sell, { ok: false, reason: "no_party_actor" });
        assert.equal(victimActor.system.currency.gp, 100);
        assert.equal(victimActor.items.size, 1);
    });

    it("impede autoaprovação remota de barganha e permite apenas aceitar contraproposta do GM", async () => {
        const startRes = await CONFIG.queries[`${MODULE_ID}.startNegotiation`]({
            playerId: "u1",
            playerName: "Alice",
            itemUuid: "Compendium.dnd5e.equipment24.Item.sword1",
            itemId: null,
            itemName: "Longsword",
            basePrice: 1500,
            type: "buy",
            itemSource: "personal",
            playerOffer: 100
        });
        assert.equal(startRes.ok, true);

        // Jogador remoto tentando aprovar a própria oferta ou enviar contraproposta
        const selfAccept = await CONFIG.queries[`${MODULE_ID}.gmRespondNeg`]({ action: "accept" });
        const fakeCounter = await CONFIG.queries[`${MODULE_ID}.gmRespondNeg`]({ action: "counter", value: 100 });
        const fakeReject = await CONFIG.queries[`${MODULE_ID}.gmRespondNeg`]({ action: "reject" });

        assert.deepEqual(selfAccept, { ok: false, reason: "gm_only" });
        assert.deepEqual(fakeCounter, { ok: false, reason: "gm_only" });
        assert.deepEqual(fakeReject, { ok: false, reason: "gm_only" });

        // GM local envia contraproposta válida (12 gp = 1200 cp)
        const gmCounter = await queryGMRespondNeg("counter", 1200);
        assert.equal(gmCounter.ok, true);
        assert.equal(partyActor.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY).stage, NEGOTIATION_STAGES.PENDING_PLAYER);

        // Jogador remoto aceita a contraproposta do GM
        const playerAccept = await CONFIG.queries[`${MODULE_ID}.gmRespondNeg`]({ action: "accept" });
        assert.equal(playerAccept.ok, true);
        const flag = partyActor.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY);
        assert.equal(flag.stage, NEGOTIATION_STAGES.ACCEPTED);
        assert.equal(flag.agreedPrice, 1200);
    });

    it("bloqueia aceite de venda negociada quando a reserva do mercador é insuficiente", async () => {
        await CONFIG.queries[`${MODULE_ID}.startNegotiation`]({
            playerId: "u1",
            playerName: "Alice",
            itemUuid: "Compendium.dnd5e.equipment24.Item.gem1",
            itemId: "inv-1",
            itemName: "Ruby",
            basePrice: 1000,
            type: "sell",
            itemSource: "personal",
            playerOffer: 800 // Reserva atual é 500 cp
        });

        const acceptRes = await queryGMRespondNeg("accept");
        assert.deepEqual(acceptRes, { ok: false, reason: "merchant_no_gold" });
        assert.equal(partyActor.getFlag(MODULE_ID, NEGOTIATION_FLAG_KEY).stage, NEGOTIATION_STAGES.PENDING_GM);
    });

    it("valida perícias permitidas e impede sobrescrever rolagem de barganha", async () => {
        await CONFIG.queries[`${MODULE_ID}.startNegotiation`]({
            playerId: "u1",
            playerName: "Alice",
            itemUuid: "Compendium.dnd5e.equipment24.Item.sword1",
            itemId: null,
            itemName: "Longsword",
            basePrice: 1500,
            type: "buy",
            itemSource: "personal",
            playerOffer: 1200
        });

        const invalid = await CONFIG.queries[`${MODULE_ID}.recordNegotiationRoll`]({ skill: "ath", label: "Athletics", total: 20 });
        assert.deepEqual(invalid, { ok: false, reason: "invalid_roll" });

        const first = await CONFIG.queries[`${MODULE_ID}.recordNegotiationRoll`]({ skill: "per", label: "Persuasion", total: 18 });
        assert.equal(first.ok, true);

        const second = await CONFIG.queries[`${MODULE_ID}.recordNegotiationRoll`]({ skill: "dec", label: "Deception", total: 22 });
        assert.deepEqual(second, { ok: false, reason: "roll_already_recorded" });
    });

    it("impede débito acima da reserva de ouro do mercador", async () => {
        const tooMuch = await CONFIG.queries[`${MODULE_ID}.adjustVendorReserve`]({ deltaCp: -600 });
        assert.deepEqual(tooMuch, { ok: false, reason: "merchant_no_gold" });
        assert.equal(settings.get("vendorGoldReserve"), 500);

        const ok = await CONFIG.queries[`${MODULE_ID}.adjustVendorReserve`]({ deltaCp: -200 });
        assert.deepEqual(ok, { ok: true, newReserve: 300 });
    });
});

describe("segurança de HTML, categorias customizadas e hook formatPrice", () => {
    afterEach(() => {
        delete globalThis.foundry;
    });

    it("remove tags perigosas e atributos de evento em sanitizeTooltipHtml", () => {
        const dirty = '<p class="x" onclick="alert(1)">Dano<br/><span onmouseover="steal()">+1</span><!-- segredo --><script>evil()</script></p>';
        assert.equal(sanitizeTooltipHtml(dirty), "<p>Dano<br><span>+1</span>evil()</p>");
    });

    it("escapa caracteres HTML críticos em escapeHtml", () => {
        assert.equal(
            escapeHtml(`<option value="A'&B">`),
            "&lt;option value=&quot;A&#39;&amp;B&quot;&gt;"
        );
    });

    it("filtra corretamente armaduras e equipamentos em matchesCustomCategory", () => {
        const armor = { type: "equipment", system: { type: { value: "heavy" } } };
        const ring = { type: "equipment", system: { type: { value: "ring" } } };
        const weapon = { type: "weapon", system: {} };

        assert.equal(matchesCustomCategory(armor, "Armor & Shields"), true);
        assert.equal(matchesCustomCategory(armor, "Gear & Tools"), false);
        assert.equal(matchesCustomCategory(ring, "Armor & Shields"), false);
        assert.equal(matchesCustomCategory(ring, "Magic & Loot"), true);
        assert.equal(matchesCustomCategory(weapon, "Weapons"), true);
        assert.equal(matchesCustomCategory(weapon, "Consumables"), false);
    });

    it("expõe singleCurrency no payload do hook dnd5e-store.formatPrice", () => {
        let captured = null;
        globalThis.foundry = {
            helpers: {
                Hooks: {
                    callAll(hookName, data) {
                        if (hookName === `${MODULE_ID}.formatPrice`) {
                            captured = { ...data };
                            data.text = `${data.text} [hook]`;
                        }
                    }
                }
            }
        };

        const formatted = formatPrice(250, { mode: "single", singleCurrency: "sp", label: true });
        assert.equal(formatted, "25 sp [hook]");
        assert.equal(captured.singleCurrency, "sp");
        assert.equal(captured.mode, "single");
        assert.equal(captured.amount, 250);
    });
});