import { BasicLandType,CardRarity,CardSet,type CardDef } from "~/defs";
import { cardData } from "~/index";
import { boosterSets,type BoosterSet } from "./formats";

export enum PrintSheet {
    Common,
    Uncommon,
    Rare,
}

export type BoosterCard = {
    readonly definition: Readonly<CardDef>;
    readonly set: BoosterSet;
    readonly sheet: PrintSheet;
};

const basics = Object.values(BasicLandType).map(name => cardData.find(card => card.name === name));
const alpha = cardData.filter(card => card.printing?.set === CardSet.Alpha && !basics.includes(card));
const beta = [...alpha, ...cardData.filter(card => card.printing?.set === CardSet.Beta)];
const arabian = cardData.filter(card => card.printing?.set === CardSet.ArabianNights);
const rarities = [CardRarity.Common, CardRarity.Uncommon, CardRarity.Rare];

function coreSheets(cards: readonly CardDef[], landCounts: readonly number[][]) {
    return rarities.map((rarity, row) => [
        ...cards.filter(card => card.printing?.rarity === rarity),
        ...basics.flatMap((card, i) => Array<CardDef>(landCounts[row][i]).fill(card)),
    ]);
}

// Early core boosters could contain basics in every slot, including Island in the rare slot.
const alphaSheets = coreSheets(alpha, [[9, 10, 9, 9, 10], [6, 2, 6, 6, 6], [0, 5, 0, 0, 0]]);
const betaSheets = coreSheets(beta, [[8, 10, 9, 10, 9], [6, 2, 6, 6, 6], [0, 4, 0, 0, 0]]);
// Arabian Nights had two sheets. Cards now categorized as rare were on its uncommon sheet.
const arabianSheets = [
    [...arabian.filter(card => card.printing.rarity === CardRarity.Common)
        .flatMap(card => Array<CardDef>(card.name === "Desert" ? 11 : 4).fill(card)),
    basics.find(card => card.name === BasicLandType.Mountain)],
    arabian.filter(card => card.printing.rarity !== CardRarity.Common)
        .flatMap(card => Array<CardDef>(card.printing.rarity === CardRarity.Rare ? 2 : 3).fill(card)),
];

const sheets: Readonly<Record<BoosterSet, readonly (readonly CardDef[])[]>> = {
    [CardSet.Alpha]: alphaSheets,
    [CardSet.Beta]: betaSheets,
    [CardSet.Unlimited]: betaSheets,
    [CardSet.ArabianNights]: arabianSheets,
};

export function generateBooster(set: BoosterSet, random: () => number = Math.random): BoosterCard[] {
    return boosterSets[set].slots.flatMap((count, sheet) => {
        const available = [...sheets[set][sheet]];
        return Array.from({ length: count }, () => {
            const index = Math.floor(random() * available.length);
            const [definition] = available.splice(index, 1);
            return { definition, set, sheet };
        });
    });
}
