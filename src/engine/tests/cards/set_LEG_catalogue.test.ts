import "@engine/abilities";
import { AbilityParts } from "@engine/abilities/registry";
import { CardSet,CardType,Keyword } from "~/defs";
import { cardData,keywordData } from "~/index";
import { abilityRulesText } from "~/rulesWords";

const legends = cardData.filter(card => card.printing?.set === CardSet.Legends);

test("Legends contains one entry per card and excludes the two ante cards", () => {
    expect(legends).toHaveLength(308);
    expect(new Set(legends.map(card => card.name)).size).toBe(legends.length);
    expect(legends.some(card => card.name === "Rebirth" || card.name === "Tempest Efreet")).toBe(false);
});

function checkParts(value: unknown) {
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
        if (key.startsWith("AbilityPart_")) expect(AbilityParts[key], key).toBeDefined();
        if (key === "keyword") expect(keywordData[child as Keyword], String(child)).toBeDefined();
        checkParts(child);
    }
}

test.each(legends.map(card => [card.name, card] as const))("%s has valid characteristics and registered rules parts", (_, card) => {
    checkParts(card.abilities);
    checkParts(card.spellModes);
    if (card.types.includes(CardType.Creature)) {
        expect(Number.isFinite(card.power)).toBe(true);
        expect(Number.isFinite(card.toughness)).toBe(true);
    } else expect(card.abilities.length || card.spellModes?.length).toBeTruthy();
    for (const ability of [...card.abilities, ...card.spellModes?.flatMap(mode => mode.abilities) ?? []]) {
        expect(abilityRulesText(ability)).toBeTruthy();
        expect(ability.keyword || Object.keys(ability.parts).length).toBeTruthy();
    }
});
