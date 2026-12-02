import type { CommanderDeckList } from "./commanderDeck";

// The Alaska group claimed one dragon apiece. Menery's Virginia group later made basic lands repeatable.
// https://articles.starcitygames.com/articles/where-weve-been-and-how-we-got-here-a-brief-and-somewhat-sketchy-history-of-commander/
// Menery's 2004 Arcades list used early protection and sweepers to set up large threats.
// https://insight.cardmarket.com/en/Articles/on-video-this-week-2026-7
// An original Chromium player recalled building with versatile cards and limiting sweepers.
// https://www.reddit.com/r/magicTCG/comments/1wxd39/i_helped_create_the_elder_dragon_highlander_edh/
// Sargent's Chromium '95 shows what a close-era list can do with the original mixed-color legends.
// https://articles.starcitygames.com/articles/the-kitchen-table-commander-95/
// These new lists use the implemented Alpha/Beta through Legends pool and contemporary Commander legality.

function elderDragon(commander: string, guidance: string, lands: Readonly<Record<string, number>>,
    spells: readonly string[]): CommanderDeckList {
    return { name: commander, commander, guidance,
        cards: { ...lands, ...Object.fromEntries(spells.map(name => [name, 1])) } };
}

const manaRocks = ["Sol Ring", "Basalt Monolith", "Celestial Prism"];

export const elderDragonDecks: readonly CommanderDeckList[] = [
    // Menery's ramp, sweepers and finishers, with Angus to buy time and Arcades to protect untapped blockers.
    elderDragon("Arcades Sabboth",
        "Establish all three colors with green acceleration and Land Tax. Use Angus Mackenzie and Wrath of God to survive wider boards, then win with flyers while leaving mana for Arcades Sabboth's upkeep.",
        { Forest: 13, Plains: 12, Island: 11, Savannah: 1, "Tropical Island": 1, Tundra: 1, "City of Brass": 1,
            Pendelhaven: 1, Tolaria: 1 }, [
            ...manaRocks, "Birds of Paradise", "Llanowar Elves", "Wild Growth", "Untamed Wilds", "Land Tax", "Green Mana Battery",
            "Sylvan Library", "Braingeyser", "Jayemdae Tome", "Recall", "Regrowth", "Rasputin Dreamweaver",
            "Angus Mackenzie", "Ragnar", "Rubinia Soulsinger", "Gabriel Angelfire", "Lady Caleria", "Kei Takahashi",
            "Sir Shandlar of Eberyn", "Lord Magnus", "Jasmine Boreal", "Master of the Hunt", "Pixie Queen",
            "Holy Day", "Avoid Fate", "Shield Wall", "Spirit Link", "Wall of Caltrops", "Wall of Vapor",
            "Thunder Spirit", "Clergy of the Holy Nimbus", "Zephyr Falcon", "Azure Drake", "Segovian Leviathan",
            "Serra Angel", "Mahamoti Djinn", "Serendib Efreet", "Triskelion", "Horn of Deafening",
            "Counterspell", "Force Spike", "Remove Soul", "Boomerang", "Time Elemental", "Divine Offering",
            "Crumble", "Disenchant", "Swords to Plowshares", "Desert Twister", "Wrath of God", "Hurricane",
            "Winter Blast", "Resurrection", "Icy Manipulator",
        ]),
    // A defense built around targeted answers, useful Esper legends, and evasive or scaling finishers.
    elderDragon("Chromium",
        "Use Lady Evangela, cheap interaction, and Control Magic to blunt attacks. Build enough lands to make Dakkon Blackblade a threat and keep white, blue, and black available after casting Chromium.",
        { Plains: 12, Island: 13, Swamp: 11, Tundra: 1, "Underground Sea": 1, Scrubland: 1, "City of Brass": 1,
            Tolaria: 1, Urborg: 1 }, [
            ...manaRocks, "Land Tax", "Blue Mana Battery", "White Mana Battery", "Black Mana Battery", "Mana Vault",
            "Rasputin Dreamweaver", "Princess Lucrezia", "Riven Turnbull", "Recall", "Jayemdae Tome", "Braingeyser",
            "Dakkon Blackblade", "Lady Evangela", "Halfdane", "Ayesha Tanaka", "Nebuchadnezzar", "Ramses Overdark",
            "Ramirez DePietro", "Gosta Dirk", "Ur-Drago", "Fallen Angel", "The Wretched", "Evil Eye of Orms-by-Gore",
            "Zephyr Falcon", "Azure Drake", "Thunder Spirit", "Clergy of the Holy Nimbus", "Wall of Shadows",
            "Serra Angel", "Clone", "Vesuvan Doppelganger", "Triskelion", "Horn of Deafening", "Tawnos's Coffin",
            "Swords to Plowshares", "Divine Offering", "Disenchant", "Terror", "Oubliette", "Spirit Shackle",
            "Demonic Torment", "Force Spike", "Counterspell", "Remove Soul", "Mana Drain", "Boomerang",
            "Telekinesis", "Time Elemental", "Moat", "Wrath of God", "Control Magic", "Animate Dead", "Spirit Link",
            "Greed",
        ]),
    // Hand pressure and removal let Bolas land a hit. Direct damage and stolen creatures give the deck other routes.
    elderDragon("Nicol Bolas",
        "Use discard and removal to weaken the opponent you can hit with Bolas. Keep blue, black, and red open for upkeep, and use Fireball or repeatable damage when the board stalls.",
        { Island: 12, Swamp: 13, Mountain: 11, "Underground Sea": 1, Badlands: 1, "Volcanic Island": 1,
            "City of Brass": 1, Tolaria: 1, Urborg: 1 }, [
            ...manaRocks, "Mana Vault", "Blue Mana Battery", "Black Mana Battery", "Red Mana Battery", "Sunglasses of Urza",
            "Princess Lucrezia", "Riven Turnbull", "Dark Ritual", "Mana Drain", "Braingeyser", "Greed", "Wheel of Fortune",
            "Gwendlyn Di Corci", "Nebuchadnezzar", "Tetsuo Umezawa", "Tor Wauki", "Sol'kanar the Swamp King", "Ramses Overdark",
            "Boris Devilboon", "Pavel Maliki", "Lady Orca", "Hypnotic Specter", "Fallen Angel", "Firestorm Phoenix",
            "Dragon Whelp", "Shivan Dragon", "Crimson Manticore", "Zephyr Falcon", "Azure Drake", "Serendib Efreet",
            "Mind Twist", "Disrupting Scepter", "The Rack", "Underworld Dreams", "Winds of Change",
            "Chain Lightning", "Lightning Bolt", "Terror", "Pyrotechnics", "Oubliette", "Hellfire", "Pestilence",
            "Fireball", "Earthquake", "Psionic Blast", "Detonate", "Active Volcano", "Blood Lust", "Boomerang",
            "Counterspell", "Force Spike", "Animate Dead", "Control Magic", "Fork",
        ]),
    // The fastest creature curve in the collection, with green fixing and ways to break stalled combat.
    elderDragon("Palladia-Mors",
        "Build a board with small creatures and green ramp, then attack without opening yourself up using Johan. Use trample and combat tricks to push damage, and leave a red, green, and white mana source for Palladia-Mors's upkeep.",
        { Forest: 13, Plains: 11, Mountain: 12, Savannah: 1, Plateau: 1, Taiga: 1, "City of Brass": 1,
            Pendelhaven: 1, Hammerheim: 1 }, [
            ...manaRocks, "Birds of Paradise", "Llanowar Elves", "Wild Growth", "Untamed Wilds", "Land Tax",
            "Fire Sprites", "Green Mana Battery", "Sylvan Library", "Concordant Crossroads",
            "Johan", "Marhault Elsdragon", "Hazezon Tamar", "Jacques le Vert", "Livonya Silone", "Stangg", "Sunastian Falconer",
            "Tuknir Deathlock", "Lady Caleria", "Jasmine Boreal", "Jerrard of the Closed Fist", "Torsten Von Ursus",
            "Savannah Lions", "Kird Ape", "Erhnam Djinn", "Elvish Archers", "White Knight", "Tundra Wolves",
            "Amrou Kithkin", "Thunder Spirit", "Mountain Yeti", "Ghazbán Ogre", "Master of the Hunt", "Craw Giant",
            "Elven Riders", "Frost Giant", "Emerald Dragonfly", "Rabid Wombat", "Cat Warriors", "Wolverine Pack", "Shivan Dragon",
            "Giant Growth", "Berserk", "Blood Lust", "Rapid Fire",
            "Spirit Link", "Winter Blast", "Chain Lightning", "Lightning Bolt", "Fireball", "Pyrotechnics",
            "Swords to Plowshares", "Divine Offering", "Disenchant", "Desert Twister",
        ]),
    // Green fixes the mana, black reuses creatures, and red burn helps end the game.
    elderDragon("Vaevictis Asmadi",
        "Fix with green mana sources, trade creatures, then recur them with Adun Oakenshield and Animate Dead. Keep one black, red, and green for Vaevictis Asmadi's upkeep and use extra mana to boost its attack.",
        { Forest: 13, Swamp: 12, Mountain: 11, Bayou: 1, Badlands: 1, Taiga: 1, "City of Brass": 1,
            Pendelhaven: 1, Urborg: 1 }, [
            ...manaRocks, "Birds of Paradise", "Llanowar Elves", "Wild Growth", "Untamed Wilds", "Fire Sprites",
            "Green Mana Battery", "Black Mana Battery", "Dark Ritual", "Sunastian Falconer", "Sylvan Library",
            "Adun Oakenshield", "Bartel Runeaxe", "Xira Arien", "Tor Wauki", "Boris Devilboon", "Pavel Maliki", "Stangg",
            "Jerrard of the Closed Fist", "Livonya Silone", "Marhault Elsdragon", "Tuknir Deathlock",
            "Hell's Caretaker", "All Hallow's Eve", "Reincarnation", "Animate Dead", "Regrowth", "Raise Dead",
            "Tawnos's Coffin", "Triassic Egg", "Ashnod's Altar", "Soul Net", "Rukh Egg", "Firestorm Phoenix",
            "Fallen Angel", "Evil Eye of Orms-by-Gore", "Khabál Ghoul", "Vampire Bats", "Erhnam Djinn", "Craw Giant",
            "Wall of Tombstones", "Giant Turtle", "Blazing Effigy", "Blood Lust", "Berserk", "Greed", "Chain Lightning",
            "Lightning Bolt", "Pyrotechnics", "Fireball", "Terror", "Takklemaggot", "Desert Twister", "Hellfire", "Crumble",
        ]),
];
