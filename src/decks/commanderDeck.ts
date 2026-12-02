import type { DeckList } from "./deckCollections";
import { BasicLandType,type CardColour,type CardDef,CardSupertype,CardType,definitionColours,isCardColour } from "~/defs";
import { basicLandColours } from "@engine/abilities/BasicLandMana";
import { cardData } from "~/index";

export type CommanderDeckList = DeckList & { readonly commander: string };

// Commander and all-format bans relevant to the implemented catalogue.
// https://magic.wizards.com/en/banned-restricted-list#commander-banned-cards
const banned = new Set([
    "Ancestral Recall", "Balance", "Black Lotus", "Chaos Orb", "Channel", "Falling Star", "Fastbond", "Karakas",
    "Library of Alexandria", "Mox Emerald", "Mox Jet", "Mox Pearl", "Mox Ruby", "Mox Sapphire", "Shahrazad",
    "Time Vault", "Time Walk", "Cleanse", "Crusade", "Imprison", "Invoke Prejudice", "Jihad", "Pradesh Gypsies",
    "Stone-Throwing Devils",
]);

// CR 903.4: Printed characteristics and mana symbols determine identity before play.
export function colourIdentity(card: CardDef): ReadonlySet<CardColour> {
    const colours = new Set(definitionColours(card));
    const abilities = [...(card.abilities ?? []), ...(card.spellModes ?? []).flatMap(mode => mode.abilities)];
    const text = [card.cost, ...abilities.map(ability => ability.rulesText?.replace(/\([^()]*\)/g, ""))].join(" ");
    for (const [, symbols] of text.matchAll(/\{([^{}]+)\}/g))
        for (const symbol of symbols.split("/"))
            if (isCardColour(symbol)) colours.add(symbol);
    return colours;
}

export function resolveCommanderDeck(list: CommanderDeckList) {
    const getCard = (name: string) => {
        const card = cardData.find(entry => entry.name === name);
        if (!card) throw new Error(`Unknown card ${name} in ${list.name}`);
        if (banned.has(name)) throw new Error(`${name} is banned in Commander`);
        return card;
    };

    const commander = getCard(list.commander);
    if (!commander.supertypes?.includes(CardSupertype.Legendary) || !commander.types.includes(CardType.Creature))
        throw new Error(`${commander.name} cannot be a commander in the supported catalogue`);
    const allowed = colourIdentity(commander);
    const deck = Object.entries(list.cards).flatMap(([name, copies]) => {
        const card = getCard(name);
        if (card === commander || !Number.isInteger(copies) || copies < 1 || copies > 99)
            throw new Error(`Invalid count for ${name} in ${list.name}`);
        // CR 903.5b–d: Only basic lands may repeat; basic land types also limit deck inclusion.
        const isLand = card.types.includes(CardType.Land);
        if (copies > 1 && !(isLand && card.supertypes?.includes(CardSupertype.Basic)))
            throw new Error(`${name} must be a singleton in ${list.name}`);
        const types = isLand ? Object.values(BasicLandType).filter(type => card.subtypes?.includes(type)) : [];
        const colours = [...colourIdentity(card), ...types.map(type => basicLandColours[type])];
        if (colours.some(colour => !allowed.has(colour)))
            throw new Error(`${name} is outside ${commander.name}'s color identity`);
        return Array<CardDef>(copies).fill(card);
    });
    if (deck.length !== 99) throw new Error(`${list.name} must contain 99 cards plus its commander`);
    return { deck, commander };
}
