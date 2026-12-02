import { CardRarity,CardSet } from "~/defs";
import { cardData } from "~/index";
import { generateBooster,PrintSheet } from "./boosters";

const set = CardSet.Legends;
const catalogue = cardData.filter(card => card.printing?.set === set);

test.each([0, .9999])("Legends boosters draw 11 commons, three uncommons, and a rare (%s)", random => {
    const pack = generateBooster(set, () => random);
    expect(pack.map(card => card.sheet)).toEqual([
        ...Array<PrintSheet>(11).fill(PrintSheet.Common),
        ...Array<PrintSheet>(3).fill(PrintSheet.Uncommon),
        PrintSheet.Rare,
    ]);
    expect(pack.every(card => card.set === set && card.definition.printing?.set === set)).toBe(true);
});

test("Legends packs sample weighted positions from both uncommon groups and reach the whole catalogue", () => {
    const groupBoundary = 55 / 121;
    const samplePacks = (size: number, group: number) =>
        Array.from({ length: size }, (_, index) => {
            const groupRoll = [group];
            return generateBooster(set, () => groupRoll.shift() ?? (index + .5) / size);
        });

    const packsA = samplePacks(55, groupBoundary - .0001);
    const packsB = samplePacks(66, groupBoundary);
    const common = samplePacks(121, 0).map(pack => pack[0].definition);
    const uncommonA = packsA.map(pack => pack[11].definition);
    const uncommonB = packsB.map(pack => pack[11].definition);
    const rare = samplePacks(119, 0).map(pack => pack[14].definition);
    expect(new Set([...common, ...uncommonA, ...uncommonB, ...rare])).toEqual(new Set(catalogue));
    expect(new Set(common.map(card => card.printing.rarity))).toEqual(new Set([CardRarity.Common]));
    expect(new Set([...uncommonA, ...uncommonB].map(card => card.printing.rarity))).toEqual(new Set([CardRarity.Uncommon]));
    expect(new Set(rare.map(card => card.printing.rarity))).toEqual(new Set([CardRarity.Rare]));
    expect(new Set(rare).size).toBe(119);

    const weight = (sheet: typeof common, name: string) => sheet.filter(card => card.name === name).length;
    expect(weight(common, "Chain Lightning")).toBe(2);
    expect(weight(common, "Darkness")).toBe(1);
    expect(weight(uncommonA, "Mana Drain")).toBe(1);
    expect(weight(uncommonA, "Relic Barrier")).toBe(2);
    expect(weight(uncommonB, "Karakas")).toBe(2);
    expect(weight(uncommonA, "Hammerheim")).toBe(1);
    expect(weight(uncommonB, "Hammerheim")).toBe(1);
    expect([...new Set(uncommonA)].filter(card => uncommonB.includes(card)).map(card => card.name)).toEqual(["Hammerheim"]);
    for (const [packs, group] of [[packsA, uncommonA], [packsB, uncommonB]] as const)
        expect(packs.every(pack => pack.slice(11, 14).every(({ definition }) => group.includes(definition)))).toBe(true);
});
