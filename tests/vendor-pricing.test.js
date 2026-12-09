import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    getActorNegotiationScore,
    getRelationMultiplier,
    getCharismaMultiplier,
    formatRelationBadge,
    formatCharismaBadge,
    formatTotalBadge
} from "../scripts/vendor-pricing.js";

describe("vendor-pricing — pontuação e multiplicadores", () => {
    it("lê modificador de Carisma ou total de Persuasão com fallback 0", () => {
        const actor = {
            system: {
                abilities: { cha: { mod: 3 } },
                skills: { per: { total: 8 } }
            }
        };

        assert.equal(getActorNegotiationScore(actor, "cha"), 3);
        assert.equal(getActorNegotiationScore(actor, "per"), 8);
        assert.equal(getActorNegotiationScore(null, "cha"), 0);
        assert.equal(getActorNegotiationScore({}, "per"), 0);
    });

    it("calcula multiplicador de relacionamento (negativo encarece, positivo barateia)", () => {
        assert.equal(getRelationMultiplier(-2, 25), 1.25);
        assert.equal(getRelationMultiplier(-1, 10), 1.1);
        assert.equal(getRelationMultiplier(0, 0), 1);
        assert.equal(getRelationMultiplier(1, 10), 0.9);
        assert.equal(getRelationMultiplier(2, 25), 0.75);
    });

    it("aplica limite inferior e superior no multiplicador de Carisma/Persuasão", () => {
        assert.equal(getCharismaMultiplier(4, 1.5), 0.94);
        assert.equal(getCharismaMultiplier(-2, 5), 1.1);
        assert.equal(getCharismaMultiplier(100, 2), 0.1);
        assert.equal(getCharismaMultiplier(-200, 2), 3.0);
        assert.equal(getCharismaMultiplier(100, 2, { minMultiplier: 0.25 }), 0.25);
    });
});

describe("vendor-pricing — formatação de badges", () => {
    it("formata badges de relacionamento", () => {
        assert.deepEqual(formatRelationBadge(-2, 25), { text: "+25%", className: "effect-up" });
        assert.deepEqual(formatRelationBadge(1, 10), { text: "-10%", className: "effect-down" });
        assert.deepEqual(formatRelationBadge(0, 0), { text: "—", className: "effect-neutral" });
    });

    it("formata badges de Carisma/Persuasão", () => {
        assert.deepEqual(formatCharismaBadge(3, 4.5), { text: "-4.5%", className: "effect-down" });
        assert.deepEqual(formatCharismaBadge(-2, -3), { text: "+3.0%", className: "effect-up" });
        assert.deepEqual(formatCharismaBadge(0, 0), { text: "—", className: "effect-neutral" });
    });

    it("formata badge total e trata variações menores que 0.05% como neutras", () => {
        assert.deepEqual(formatTotalBadge(-12.34), { text: "-12.3%", className: "effect-down" });
        assert.deepEqual(formatTotalBadge(5.67), { text: "+5.7%", className: "effect-up" });
        assert.deepEqual(formatTotalBadge(0.04), { text: "—", className: "effect-neutral" });
        assert.deepEqual(formatTotalBadge(-0.04), { text: "—", className: "effect-neutral" });
    });
});