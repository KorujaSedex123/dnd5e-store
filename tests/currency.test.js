import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";

import {
    getCurrencyRatesCp,
    getBundleQuantity,
    normalizePriceCp,
    itemPriceToCp,
    getUnitPriceCp,
    formatPrice,
    formatInputPrice,
    parsePriceInput,
    computeActorWealthCp,
    computeDeduction,
    computeAddition
} from "../scripts/currency.js";
import { getRarityFallbackPriceCp } from "../scripts/price-data.js";

afterEach(() => {
    delete globalThis.CONFIG;
    delete globalThis.foundry;
});

describe("price-data — fallback de raridade (DMG)", () => {
    it("retorna preços cheios para equipamentos e metade para consumíveis", () => {
        assert.equal(getRarityFallbackPriceCp("common", "equipment"), 10000);
        assert.equal(getRarityFallbackPriceCp("uncommon", "equipment"), 40000);
        assert.equal(getRarityFallbackPriceCp("uncommon", "consumable"), 20000);
        assert.equal(getRarityFallbackPriceCp("rare", "consumable"), 200000);
        assert.equal(getRarityFallbackPriceCp("mundane", "weapon"), 0);
        assert.equal(getRarityFallbackPriceCp("artifact", "weapon"), 0);
    });
});

describe("currency — normalização e resolução de preços", () => {
    it("elimina ruído de ponto flutuante IEEE-754 em normalizePriceCp", () => {
        // 300 * 1.1 = 330.00000000000006 em JS
        assert.equal(normalizePriceCp(300 * 1.1, { mode: "all", rounding: "ceil" }), 330);
        assert.equal(normalizePriceCp(-10, { mode: "all" }), 0);
    });

    it("arredonda para unidades inteiras no modo single currency", () => {
        assert.equal(normalizePriceCp(150, { mode: "single", singleCurrency: "gp", rounding: "ceil" }), 200);
        assert.equal(normalizePriceCp(150, { mode: "single", singleCurrency: "gp", rounding: "floor" }), 100);
        assert.equal(normalizePriceCp(150, { mode: "single", singleCurrency: "gp", rounding: "round" }), 200);
    });

    it("respeita prioridade de preço: flag da loja > preço nativo > fallback por raridade", () => {
        const withFlag = {
            flags: { "dnd5e-store": { price: 250 } },
            system: { price: { value: 50, denomination: "gp" }, rarity: "rare" }
        };
        assert.equal(itemPriceToCp(withFlag), 250);

        const withNative = {
            system: { price: { value: 15, denomination: "sp" } }
        };
        assert.equal(itemPriceToCp(withNative), 150);

        const withFallback = {
            type: "consumable",
            system: { rarity: "uncommon" }
        };
        assert.equal(itemPriceToCp(withFallback, { useRarityFallback: true }), 20000);
        assert.equal(itemPriceToCp(withFallback, { useRarityFallback: false }), 0);
    });

    it("calcula preço unitário corretamente para pacotes (ex.: 20 flechas por 1 gp)", () => {
        const arrows = {
            system: { price: { value: 1, denomination: "gp" }, quantity: 20 }
        };
        assert.equal(getBundleQuantity(arrows), 20);
        assert.equal(getUnitPriceCp(arrows), 5);
    });
});

describe("currency — formatação e parsing de entrada", () => {
    it("formata valores nos modos all e single", () => {
        assert.equal(formatPrice(0, { mode: "all" }), "0 gp");
        assert.equal(formatPrice(155, { mode: "all" }), "1 gp 5 sp 5 cp");
        assert.equal(formatPrice(-55, { mode: "all" }), "-5 sp 5 cp");
        assert.equal(formatPrice(150, { mode: "single", singleCurrency: "gp", label: true }), "1.5 gp");
        assert.equal(formatPrice(150, { mode: "single", singleCurrency: "gp", label: false }), "1.5");
        assert.equal(formatInputPrice(250, { mode: "single", singleCurrency: "gp" }), "2.5");
    });

    it("interpreta strings de preço compostas, números puros e entradas inválidas", () => {
        assert.equal(parsePriceInput("15 gp", { mode: "all" }), 1500);
        assert.equal(parsePriceInput("1 gp 5 sp", { mode: "all" }), 150);
        assert.equal(parsePriceInput("5sp", { mode: "all" }), 50);
        assert.equal(parsePriceInput("2pp 3gp 4cp", { mode: "all" }), 2304);
        assert.equal(parsePriceInput("15", { mode: "all" }), 1500);
        assert.equal(parsePriceInput("15", { mode: "single", singleCurrency: "sp" }), 150);
        assert.equal(parsePriceInput("0", { mode: "all" }), 0);

        assert.equal(parsePriceInput("", { mode: "all" }), null);
        assert.equal(parsePriceInput("abc", { mode: "all" }), null);
        assert.equal(parsePriceInput("10 xyz", { mode: "all" }), null);
        assert.equal(parsePriceInput("-5 gp", { mode: "all" }), null);
    });

    it("aceita abreviações localizadas de CONFIG.DND5E.currencies (ex.: PT-BR)", () => {
        globalThis.CONFIG = {
            DND5E: {
                currencies: {
                    pp: { abbreviation: "pl", conversion: 0.1 },
                    gp: { abbreviation: "po", conversion: 1 },
                    ep: { abbreviation: "pe", conversion: 2 },
                    sp: { abbreviation: "pp", conversion: 10 },
                    cp: { abbreviation: "pc", conversion: 100 }
                }
            }
        };

        assert.deepEqual(getCurrencyRatesCp(), { pp: 1000, gp: 100, ep: 50, sp: 10, cp: 1 });
        assert.equal(parsePriceInput("2 po 5 pp 3 pc", { mode: "all" }), 253);
    });
});

describe("currency — matemática de carteira (débito e crédito)", () => {
    it("calcula riqueza total nos modos all e single", () => {
        const wallet = { pp: 1, gp: 2, ep: 1, sp: 3, cp: 4 };
        assert.equal(computeActorWealthCp(wallet, { mode: "all" }), 1284);
        assert.equal(computeActorWealthCp(wallet, { mode: "single", singleCurrency: "gp" }), 200);
    });

    it("preserva platina e electrum quando gp/sp/cp cobrem o valor", () => {
        const wallet = { pp: 2, gp: 5, ep: 4, sp: 0, cp: 0 };

        const withoutEp = computeDeduction(wallet, 150, { mode: "all", includeElectrum: false });
        assert.deepEqual(withoutEp, { pp: 2, gp: 3, ep: 4, sp: 5, cp: 0 });

        const withEp = computeDeduction(wallet, 150, { mode: "all", includeElectrum: true });
        assert.deepEqual(withEp, { pp: 2, gp: 3, ep: 5, sp: 0, cp: 0 });
    });

    it("quebra electrum antes de platina quando gp/sp/cp são insuficientes", () => {
        const wallet = { pp: 1, gp: 0, ep: 2, sp: 0, cp: 0 };
        const next = computeDeduction(wallet, 80, { mode: "all", includeElectrum: false });
        assert.deepEqual(next, { pp: 1, gp: 0, ep: 0, sp: 2, cp: 0 });
    });

    it("quebra platina e devolve troco correto quando necessário", () => {
        const wallet = { pp: 1, gp: 1, ep: 0, sp: 0, cp: 0 };
        const next = computeDeduction(wallet, 250, { mode: "all", includeElectrum: false });
        assert.deepEqual(next, { pp: 0, gp: 8, ep: 0, sp: 5, cp: 0 });
    });

    it("retorna null quando os fundos são insuficientes", () => {
        const wallet = { pp: 10, gp: 1, ep: 0, sp: 99, cp: 0 };
        assert.equal(computeDeduction(wallet, 200, { mode: "single", singleCurrency: "gp" }), null);
        assert.equal(computeDeduction({ pp: 0, gp: 1, ep: 0, sp: 0, cp: 0 }, 101, { mode: "all" }), null);
    });

    it("não altera a carteira no modo disabled", () => {
        const wallet = { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 };
        assert.deepEqual(computeDeduction(wallet, 9999, { mode: "disabled" }), wallet);
        assert.deepEqual(computeAddition(wallet, 9999, { mode: "disabled" }), wallet);
    });

    it("arredonda para baixo em vendas fracionadas no modo single currency", () => {
        const wallet = { pp: 0, gp: 10, ep: 0, sp: 0, cp: 0 };
        const next = computeAddition(wallet, 150, { mode: "single", singleCurrency: "gp" });
        assert.deepEqual(next, { pp: 0, gp: 11, ep: 0, sp: 0, cp: 0 });
    });
});