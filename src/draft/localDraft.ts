import { basicLandColours } from "@engine/abilities/BasicLandMana";
import { CardType,cardColours,colourNames,definitionColours } from "~/defs";
import type { DraftPlan } from "~/ai/draftProtocol.mjs";
import { basicLands,type DraftDeck,draftDeckMinimum } from "./deck";
import type { DraftCard } from "./draft";
import { printedManaValue } from "./manaCurve";

function score(card: DraftCard) {
    const def = card.definition;
    if (def.types.includes(CardType.Land)) return basicLands.some(land => land === def.name) ? -4 : 1;
    const text = (def.abilities ?? []).map(ability => ability.rulesText ?? ability.keyword ?? "").join(" ");
    const cost = printedManaValue(def.cost);
    const creature = def.types.includes(CardType.Creature);
    let value = creature ? 4 + Math.min(4, ((def.power ?? 0) * 2 + (def.toughness ?? 0)) / Math.max(3, cost)) : 2;
    if (/destroy target|exile target|damage to any target|damage to target creature|gain control of target/i.test(text)) value += 6;
    if (/flying|first strike|draw (two|three) cards|damage to each/i.test(text)) value += 2;
    if (creature && cost <= 3) value += 1;
    if (/defender|can't attack(?! or block)/i.test(text)) value -= 2.5;
    if (cost >= 6) value -= 1.5;
    return value;
}

export function localPick(pack: readonly DraftCard[], pool: readonly DraftCard[], plan?: DraftPlan) {
    const weight = (card: DraftCard) => score(card) + definitionColours(card.definition)
        .filter(colour => plan?.colours.includes(colour)).length * Math.min(pool.length / 4, 4);
    const choice = pack.reduce((best, card) => weight(card) > weight(best) ? card : best);
    const drafted = [...pool, choice];
    const strengths = cardColours.map(colour => ({
        colour, value: drafted.reduce((total, card) =>
            total + (definitionColours(card.definition).includes(colour) ? Math.max(0, score(card)) : 0), 0),
    })).sort((a, b) => b.value - a.value);
    const colours = strengths.filter(({ value }) => value >= strengths[0].value * .45 && value > 0)
        .slice(0, 2).map(({ colour }) => colour);
    const spells = drafted.filter(({ definition }) =>
        !definition.types.includes(CardType.Land) && definitionColours(definition).every(colour => colours.includes(colour)));
    const keyCards = [...new Set(spells.sort((a, b) => score(b) - score(a)).map(card => card.definition.name))].slice(0, 2);
    const earlyCreatures = spells.filter(({ definition }) => definition.types.includes(CardType.Creature)
        && printedManaValue(definition.cost) <= 3).length;
    const priority = earlyCreatures < 5 ? "Look for early creatures and efficient removal." : "Look for removal, evasion and repeatable value.";
    const strategy = keyCards.length ? `Build around ${keyCards.join(" and ")}. ${priority}` : priority;
    return { id: choice.id, plan: { colours, archetype: plan?.archetype ?? "Creature midrange", strategy } satisfies DraftPlan };
}

export function suggestDraftDeck(pool: readonly DraftCard[], plan?: DraftPlan): { deck: DraftDeck; guidance: string } {
    const spells = pool.filter(card => !card.definition.types.includes(CardType.Land))
        .sort((a, b) => score(b) - score(a));
    const colourPairs = cardColours.flatMap((colour, index) => cardColours.slice(index + 1).map(other => [colour, other]));
    const best = colourPairs.map(colours => {
        const onColour = spells.filter(card => definitionColours(card.definition).every(colour => colours.includes(colour)));
        const deck = onColour.slice(0, 23);
        const value = deck.reduce((total, card) => total + score(card), 0)
            + colours.filter(colour => plan?.colours.includes(colour)).length * 4;
        return { deck, value };
    }).reduce((bestDeck, option) => option.value > bestDeck.value ? option : bestDeck).deck;
    if (best.length < 20) {
        const splash = cardColours.map(colour => spells.filter(card => !best.includes(card)
            && definitionColours(card.definition).includes(colour))).sort((a, b) => b.length - a.length)[0];
        best.push(...splash.slice(0, 23 - best.length));
    }

    const pips = basicLands.map(land => {
        const colour = basicLandColours[land];
        return { land, colour, count: 0, demand: best.reduce((total, { definition }) =>
            total + (definition.cost?.match(new RegExp(`\\{${colour}\\}`, "g"))?.length ?? 0), 0) };
    });
    for (let i = best.length; i < draftDeckMinimum; i++) {
        const next = pips.reduce((a, b) => b.demand / (b.count + 1) > a.demand / (a.count + 1) ? b : a);
        next.count++;
    }
    const lands = Object.fromEntries(pips.map(({ land, count }) => [land, count]));
    const colours = pips.filter(({ demand }) => demand).map(({ colour }) => colourNames[colour]).join("/");
    return {
        deck: { cards: best.map(card => card.id), lands },
        guidance: `${colours || "Colorless"} ${plan?.archetype ?? "midrange"}. Use the creature curve to build a board and save removal for threats you cannot race or block.`,
    };
}
