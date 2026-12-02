import { BasicLandType,CardRarity,CardSet,type CardDef } from "~/defs";
import { cardData } from "~/index";
import { boosterSets,type BoosterSet } from "./formats";
import { getLegendsSheets } from "./legendsSheets";
import { revisedNonbasicSheets } from "./revisedSheets";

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
const antiquities = cardData.filter(card => card.printing?.set === CardSet.Antiquities);
const rarities = [CardRarity.Common, CardRarity.Uncommon, CardRarity.Rare] as const;

function coreSheets(cards: readonly CardDef[], landCounts: readonly number[][],
    rarityOf = (card: CardDef) => card.printing?.rarity) {
    return rarities.map((rarity, row) => [
        ...cards.filter(card => rarityOf(card) === rarity),
        ...basics.flatMap((card, i) => Array<CardDef>(landCounts[row][i]).fill(card)),
    ]);
}

// Early core boosters could contain basics in every slot, including Island in the rare slot.
const alphaSheets = coreSheets(alpha, [[9, 10, 9, 9, 10], [6, 2, 6, 6, 6], [0, 5, 0, 0, 0]]);
const betaCommonLands = [8, 10, 9, 10, 9];
const betaUncommonLands = [6, 2, 6, 6, 6];
const betaSheets = coreSheets(beta, [betaCommonLands, betaUncommonLands, [0, 4, 0, 0, 0]]);

// Revised kept Beta's common and uncommon land weights and removed Island from the rare sheet.
// Reprints use their original card definitions, while their Revised rarity determines their sheet.
const revisedRarities = new Map<string, CardRarity>(
    rarities.flatMap(rarity => revisedNonbasicSheets[rarity].map(name => [name, rarity] as const)),
);
const revisedSheets = coreSheets(cardData, [betaCommonLands, betaUncommonLands, [0, 0, 0, 0, 0]],
    card => revisedRarities.get(card.name));

// Arabian Nights had two sheets. Cards now categorized as rare were on its uncommon sheet.
const arabianSheets = [
    [...arabian.filter(card => card.printing.rarity === CardRarity.Common)
        .flatMap(card => Array<CardDef>(card.name === "Desert" ? 11 : 4).fill(card)),
    basics.find(card => card.name === BasicLandType.Mountain)],
    arabian.filter(card => card.printing.rarity !== CardRarity.Common)
        .flatMap(card => Array<CardDef>(card.printing.rarity === CardRarity.Rare ? 2 : 3).fill(card)),
];

// https://www.lethe.xyz/mtg/collation/atq.html
// Sum the sheet positions of art variants into the single implemented printing. Bronze Tablet is absent from the catalogue.
type SheetCounts = readonly [common: number, uncommon: number];
const antiquitiesSheetCounts: Partial<Record<CardRarity, SheetCounts>> = {
    [CardRarity.Common]: [4, 0],
    [CardRarity.Uncommon]: [0, 3],
    [CardRarity.Rare]: [0, 1],
};
const antiquitiesSheetExceptions: Readonly<Record<string, SheetCounts>> = {
    "Cursed Rack": [1, 0],
    "Feldon's Cane": [1, 0],
    "Mishra's Factory": [1, 3],
    "Strip Mine": [1, 3],
    "Urza's Mine": [6, 0],
    "Urza's Power Plant": [6, 0],
    "Urza's Tower": [5, 0],
    "Armageddon Clock": [0, 2],
    "Ashnod's Altar": [0, 2],
    "Ashnod's Battle Gear": [0, 2],
    "Jalum Tome": [0, 2],
};
const antiquitiesSheets = ([PrintSheet.Common, PrintSheet.Uncommon] as const).map(sheet =>
    antiquities.flatMap(card => {
        const counts = antiquitiesSheetExceptions[card.name] ?? antiquitiesSheetCounts[card.printing.rarity];
        return Array<CardDef>(counts[sheet]).fill(card);
    }));

const sheets: Readonly<Record<Exclude<BoosterSet, CardSet.Legends>, readonly (readonly CardDef[])[]>> = {
    [CardSet.Alpha]: alphaSheets,
    [CardSet.Beta]: betaSheets,
    [CardSet.Unlimited]: betaSheets,
    [CardSet.ArabianNights]: arabianSheets,
    [CardSet.Antiquities]: antiquitiesSheets,
    [CardSet.Revised]: revisedSheets,
};

export function generateBooster(set: BoosterSet, random: () => number = Math.random): BoosterCard[] {
    const packSheets = set === CardSet.Legends ? getLegendsSheets(random) : sheets[set];
    return boosterSets[set].slots.flatMap((count, sheet) => {
        const available = [...packSheets[sheet]];
        return Array.from({ length: count }, () => {
            const index = Math.floor(random() * available.length);
            const [definition] = available.splice(index, 1);
            return { definition, set, sheet };
        });
    });
}
