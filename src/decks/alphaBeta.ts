import type { DeckList } from "./deckCollections";

// The cutoff is Limited Edition Beta, before Arabian Nights. Both collections use
// 40-card main decks, the early deck-size norm, under the engine's current rules.
// Nonbasic cards are capped at four copies, with eight Plague Rats in Ritual Rats.
// Meta uses single copies of any Power Nine card included in a list.
// https://magic.wizards.com/en/news/making-magic/playing-type-1-2002-07-15

// Alpha predates sets designed for draft. Its three creature lords provide explicit
// creature-type themes. The other decks use synergies in the Alpha/Beta card pool,
// including banding, creature acceleration, and blue's artifact spells.
// https://magic.wizards.com/en/news/making-magic/30-years-part-1
// https://magic.wizards.com/en/news/making-magic/typal-through-the-years-part-1
export const alphaBetaArchetypes: readonly DeckList[] = [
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

// These are adaptations of Limited Edition era strategies. The GenCon 1993 report
// records individual plays, and published reconstructions infer the missing cards.
// Both finalist lists here use the reported cards as a core and add Alpha/Beta
// cards for consistent openings and a wider range of opponents.
// The Duelist #1, GenCon report
// https://www.orkerhulen.dk/onewebmedia/Duelist%20%231.pdf#page=44
// Cardmarket's finalist reconstructions
// https://insight.cardmarket.com/en/Articles/on-video-this-week-2025-3
export const alphaBetaMeta: readonly DeckList[] = [
    // GenCon winner Alex Parrish used Goblins, Juggernaut, Unholy Strength, and
    // removal. Orcish Oriflamme uses its current four-mana cost here.
    {
        name: "Parrish's Black-Red Aggro",
        guidance: "Attack early with Goblins and use Dark Ritual to accelerate Hypnotic Specter or Juggernaut. Put Unholy Strength on attackers that can connect and aim burn at key blockers or opponents you can finish.",
        cards: {
            Mountain: 8,
            Swamp: 6,
            Badlands: 4,
            "Mons's Goblin Raiders": 3,
            "Goblin Balloon Brigade": 2,
            "Hypnotic Specter": 3,
            Juggernaut: 3,
            "Unholy Strength": 2,
            "Orcish Oriflamme": 1,
            "Dark Ritual": 2,
            "Lightning Bolt": 3,
            "Stone Rain": 1,
            Terror: 1,
            Disintegrate: 1,
        },
    },
    // GenCon finalist Rick Townsend played Scryb Sprites, Giant Spider,
    // Disenchant, and Circle of Protection: Red.
    {
        name: "Townsend's Green-White Creatures",
        guidance: "Use Llanowar Elves to develop quickly, then pressure with Scryb Sprites or Serra Angel while Giant Spider defends. Hold Giant Growth for combat and use Regrowth to recover the threat or answer the board calls for.",
        cards: {
            Forest: 8,
            Plains: 6,
            Savannah: 4,
            "Llanowar Elves": 4,
            "Scryb Sprites": 3,
            "Elvish Archers": 2,
            "Giant Spider": 2,
            "Serra Angel": 2,
            "Giant Growth": 3,
            "Swords to Plowshares": 2,
            Disenchant: 2,
            "Circle of Protection: Red": 1,
            Regrowth: 1,
        },
    },
    // Black Lotus enabled the classic fast start for this early combo.
    // https://insight.cardmarket.com/en/Articles/Two-Card-Combos-That-Made-Magic-History-The-Nineties
    {
        name: "Channel Fireball",
        guidance: "Look for Channel plus Fireball or Disintegrate, and save a red mana source for the finishing spell. Pay only the life you need and check open interaction and remaining opponents before committing.",
        cards: {
            Forest: 8,
            Mountain: 5,
            Taiga: 4,
            "Mox Emerald": 1,
            "Mox Ruby": 1,
            "Black Lotus": 1,
            "Sol Ring": 1,
            "Llanowar Elves": 3,
            Channel: 3,
            Fireball: 4,
            Disintegrate: 3,
            "Lightning Bolt": 3,
            Regrowth: 2,
            "Wheel of Fortune": 1,
        },
    },
    // Early burn decks stacked Lightning Bolts. This list spreads damage across
    // several spells and adds Ankh of Mishra for games with multiple opponents.
    // Beth Moursund's tournament history, reproduced by MTGGoldfish
    // https://www.mtggoldfish.com/deck/5653147?view_mode_override=cheapest
    {
        name: "Red Burn",
        guidance: "Use Ironclaw Orcs and Ankh of Mishra to chip away at life totals and save burn for key threats or lethal damage. Count your own damage from Ankh and Earthquake before committing to a race.",
        cards: {
            Mountain: 17,
            "Ironclaw Orcs": 4,
            "Lightning Bolt": 4,
            Fireball: 4,
            Disintegrate: 3,
            Earthquake: 2,
            "Ankh of Mishra": 3,
            "Wheel of Fortune": 1,
            "Mox Ruby": 1,
            "Black Lotus": 1,
        },
    },
    // Moursund records decks built around Swamps, Dark Ritual, Plague Rats, and
    // Drain Life. In 1993 there was no official copy limit, so this list runs
    // eight Rats to make it easier to get several into play.
    {
        name: "Ritual Rats",
        guidance: "Use Dark Ritual to deploy Plague Rats early and build up several copies so they grow together. Buy time with disruption and save Drain Life to swing a race or finish an opponent.",
        cards: {
            Swamp: 18,
            "Plague Rats": 8,
            "Dark Ritual": 4,
            "Drain Life": 3,
            Sinkhole: 2,
            Paralyze: 2,
            "Demonic Tutor": 1,
            "Mind Twist": 1,
            "Mox Jet": 1,
        },
    },
    // Icy Manipulator and Winter Orb were a widely known early pairing.
    // https://insight.cardmarket.com/en/Articles/Two-Card-Combos-That-Made-Magic-History-The-Nineties
    {
        name: "Winter Orb Control",
        guidance: "Develop artifact mana or a threat before playing Winter Orb. Tap the Orb with Icy Manipulator during the end step before your turn so you can untap all your lands.",
        cards: {
            Island: 10,
            Plains: 4,
            Tundra: 4,
            "Winter Orb": 3,
            "Icy Manipulator": 3,
            "Sol Ring": 1,
            "Mox Sapphire": 1,
            "Mox Pearl": 1,
            "Serra Angel": 3,
            Juggernaut: 2,
            "Swords to Plowshares": 3,
            Counterspell: 3,
            Disenchant: 1,
            "Ancestral Recall": 1,
        },
    },
    // Rosewater describes mono-blue as an early deck to beat. Adkison recalls
    // using fast mana, draw, extra turns, and Juggernauts in the same deck.
    // https://magic.wizards.com/en/news/making-magic/hanging-with-roy-g-biv-2005-07-11
    // https://www.mtggoldfish.com/deck/5653147?view_mode_override=cheapest
    {
        name: "Powered Mono-Blue",
        guidance: "Use fast mana and card draw to establish Juggernaut or Mahamoti Djinn while keeping counters available. Use Time Walk to press an established advantage and Timetwister when the refill favours you.",
        cards: {
            Island: 17,
            "Black Lotus": 1,
            "Mox Sapphire": 1,
            "Sol Ring": 1,
            "Ancestral Recall": 1,
            "Time Walk": 1,
            Timetwister: 1,
            Counterspell: 4,
            "Power Sink": 2,
            "Control Magic": 3,
            Juggernaut: 3,
            "Mahamoti Djinn": 2,
            Braingeyser: 1,
            "Psionic Blast": 2,
        },
    },
];
