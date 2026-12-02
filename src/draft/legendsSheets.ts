import { CardRarity,CardSet } from "~/defs";
import { cardData } from "~/index";

// https://www.lethe.xyz/mtg/collation/leg.html
// The other commons occupy two positions each.
const singleCommons = new Set([
    "Aisling Leprechaun",
    "Anti-Magic Aura",
    "Avoid Fate",
    "Barbary Apes",
    "Darkness",
    "Enchanted Being",
    "Enchantment Alteration",
    "Equinox",
    "Feint",
    "Gaseous Form",
    "Glyph of Delusion",
    "Glyph of Reincarnation",
    "Headless Horseman",
    "Hell Swarm",
    "Holy Day",
    "Immolation",
    "Osai Vultures",
    "Psychic Purge",
    "Raging Bull",
    "Remove Enchantments",
    "Shelkin Brownie",
    "Spirit Shackle",
    "Subdue",
    "The Brute",
    "Transmutation",
    "Venarian Gold",
    "Walking Dead",
    "Wall of Caltrops",
    "Wall of Heat",
]);

const uncommonGroupA = new Set([
    "Adventurers' Guildhouse",
    "Arboria",
    "Backdraft",
    "Blight",
    "Blue Mana Battery",
    "Brine Hag",
    "Cathedral of Serra",
    "Cocoon",
    "Deadfall",
    "Eternal Warrior",
    "Floral Spuzzem",
    "Frost Giant",
    "Great Defender",
    "Green Mana Battery",
    "Hammerheim",
    "Heaven's Gate",
    "Hunding Gjornersen",
    "Ivory Guardians",
    "Kry Shield",
    "Land Tax",
    "Lord Magnus",
    "Mana Drain",
    "Marhault Elsdragon",
    "Mountain Yeti",
    "Pradesh Gypsies",
    "Presence of the Master",
    "Princess Lucrezia",
    "Puppet Master",
    "Rabid Wombat",
    "Radjan Spirit",
    "Ramirez DePietro",
    "Relic Barrier",
    "Relic Bind",
    "Sea Kings' Blessing",
    "Seafarer's Quay",
    "Seeker",
    "Shimian Night Stalker",
    "Silhouette",
    "Sir Shandlar of Eberyn",
    "Sivitri Scarzam",
    "Spectral Cloak",
    "Spirit Link",
    "Sunastian Falconer",
    "Sylvan Library",
    "Takklemaggot",
    "Tor Wauki",
    "Undertow",
    "Underworld Dreams",
    "Unholy Citadel",
    "Wall of Dust",
    "Wall of Light",
    "Wall of Putrid Flesh",
    "Wall of Tombstones",
    "White Mana Battery",
]);

// Hammerheim occupies one position in each group. These occupy two in their own group.
const doubledUncommons = new Set(["Karakas", "Life Chisel", "Pendelhaven", "Relic Barrier", "Tolaria", "Urborg"]);
const legends = cardData.filter(card => card.printing?.set === CardSet.Legends);
const commons = legends.filter(card => card.printing.rarity === CardRarity.Common)
    .flatMap(card => singleCommons.has(card.name) ? [card] : [card, card]);
const uncommons = legends.filter(card => card.printing.rarity === CardRarity.Uncommon)
    .flatMap(card => doubledUncommons.has(card.name) ? [card, card] : [card]);
const groupA = uncommons.filter(card => uncommonGroupA.has(card.name));
const groupB = uncommons.filter(card => !uncommonGroupA.has(card.name) || card.name === "Hammerheim");
// The two ante cards are absent from the catalogue.
const rares = legends.filter(card => card.printing.rarity === CardRarity.Rare);

export function getLegendsSheets(random: () => number) {
    // Model loose packs by choosing an uncommon group for each pack in proportion to its sheet positions.
    const uncommonSheet = random() * (groupA.length + groupB.length) < groupA.length ? groupA : groupB;
    return [commons, uncommonSheet, rares] as const;
}
