import type { DeckList } from "./deckCollections";

// The cutoff is Limited Edition Beta, before Arabian Nights. Each list uses a
// 40-card main deck, the early deck-size norm, with up to four copies per nonbasic card.
// https://magic.wizards.com/en/news/making-magic/playing-type-1-2002-07-15

// Alpha predates sets designed for draft. Its three creature lords provide explicit
// creature-type themes. The other decks use synergies in the Alpha/Beta card pool,
// including banding, creature acceleration, and blue's artifact spells.
// https://magic.wizards.com/en/news/making-magic/30-years-part-1
// https://magic.wizards.com/en/news/making-magic/typal-through-the-years-part-1
export const alphaBetaDecks: readonly DeckList[] = [
    {
        name: "White Banding",
        guidance: "Build a wide board with Savannah Lions, Benalish Hero, and Mesa Pegasus, then use Crusade when your board benefits most. Use banding to control combat damage assignments and protect your best creatures.",
        cards: {
            Plains: 17,
            "Benalish Hero": 4,
            "Mesa Pegasus": 4,
            "Savannah Lions": 4,
            "White Knight": 3,
            Crusade: 3,
            "Swords to Plowshares": 2,
            Disenchant: 2,
            "Helm of Chatzuk": 1,
        },
    },
    {
        name: "Merfolk Tempo",
        guidance: "Develop cheap Merfolk early and use Lord of Atlantis to turn them into a threat. Attack opponents with Islands when you have islandwalk, and use Unsummon and Counterspell to keep your advantage.",
        cards: {
            Island: 17,
            "Merfolk of the Pearl Trident": 4,
            "Lord of Atlantis": 4,
            "Prodigal Sorcerer": 3,
            "Phantasmal Forces": 2,
            Unsummon: 3,
            Counterspell: 4,
            "Control Magic": 2,
            "Psionic Blast": 1,
        },
    },
    {
        name: "Zombie Swampwalk",
        guidance: "Build up Zombies with Zombie Master and use Evil Presence to give the defending player a Swamp for a swampwalk attack. Keep black mana open to regenerate key Zombies when they might be destroyed.",
        cards: {
            Swamp: 17,
            "Scathe Zombies": 4,
            "Zombie Master": 4,
            "Scavenging Ghoul": 3,
            "Dark Ritual": 3,
            Paralyze: 3,
            "Animate Dead": 2,
            "Drain Life": 2,
            "Evil Presence": 2,
        },
    },
    {
        name: "Goblin Aggro",
        guidance: "Play cheap Goblins early, then use Goblin King and Orcish Oriflamme to make a wide attack hit harder. Burn blockers when it improves the attack or save the damage to finish an opponent.",
        cards: {
            Mountain: 17,
            "Goblin Balloon Brigade": 4,
            "Mons's Goblin Raiders": 4,
            "Goblin King": 4,
            "Ironclaw Orcs": 3,
            "Lightning Bolt": 4,
            "Orcish Oriflamme": 2,
            Disintegrate: 2,
        },
    },
    {
        name: "Green Ramp",
        guidance: "Use Llanowar Elves and Wild Growth to cast large creatures ahead of curve. Plan for Force of Nature's four-green-mana upkeep and use Giant Growth to win combat or finish an opponent.",
        cards: {
            Forest: 17,
            "Llanowar Elves": 4,
            "Wild Growth": 3,
            "Elvish Archers": 3,
            "Giant Growth": 3,
            Cockatrice: 2,
            "War Mammoth": 2,
            "Craw Wurm": 2,
            "Force of Nature": 2,
            Regrowth: 1,
            Hurricane: 1,
        },
    },
    {
        name: "Green-White Enchantress",
        guidance: "Develop mana early, then cast Verduran Enchantress before your other enchantments when possible. Use Aspect of Wolf or Holy Strength to make a cheap flyer threatening, and spread Auras across creatures when removal is likely.",
        cards: {
            Forest: 8,
            Plains: 6,
            Savannah: 4,
            "Verduran Enchantress": 4,
            "Birds of Paradise": 3,
            "Wild Growth": 3,
            "Mesa Pegasus": 3,
            "Scryb Sprites": 2,
            "Aspect of Wolf": 2,
            Castle: 2,
            "Holy Strength": 2,
            "Swords to Plowshares": 1,
        },
    },
    {
        name: "White-Blue Skies",
        guidance: "Stabilize with Wall of Air and removal, then attack with Serra Angel and other flyers. Hold up Counterspell when an opponent can disrupt your board.",
        cards: {
            Plains: 7,
            Island: 7,
            Tundra: 4,
            "Mesa Pegasus": 3,
            "Phantom Monster": 3,
            "Serra Angel": 3,
            "Air Elemental": 2,
            "Wall of Air": 2,
            "Swords to Plowshares": 3,
            Counterspell: 3,
            Disenchant: 2,
            "Circle of Protection: Black": 1,
        },
    },
    // Beta's Volcanic Island fixes mana for this colour pair.
    {
        name: "Blue-Red Artifacts",
        guidance: "Use Basalt Monolith to ramp into artifacts, and use Copy Artifact on the best available threat or utility piece. Clear attacks for Juggernaut with Icy Manipulator or burn, and use Animate Artifact when an extra attacker is worth exposing the artifact to removal.",
        cards: {
            Island: 8,
            Mountain: 6,
            "Volcanic Island": 4,
            Juggernaut: 3,
            "Jade Statue": 2,
            "Clockwork Beast": 2,
            "Copy Artifact": 3,
            "Animate Artifact": 2,
            "Basalt Monolith": 2,
            "Icy Manipulator": 2,
            Shatter: 2,
            "Lightning Bolt": 3,
            Fireball: 1,
        },
    },
];
