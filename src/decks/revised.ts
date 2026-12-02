import type { DeckList } from "./deckCollections";

// Revised brought Arabian Nights and Antiquities reprints into the core set.
// https://magic.wizards.com/en/news/making-magic/when-going-gets-bluff-2007-02-12
// https://www.lethe.xyz/mtg/collation/3ed.html
// Each list is Revised-only and follows the other early collections: 40 cards, up to four copies per nonbasic.
export const revisedDecks: readonly DeckList[] = [
    {
        name: "Taiga Stampede",
        guidance: "Lead with Taiga so Kird Ape can attack as a 2/3, and use Llanowar Elves to get War Mammoth out early. Use Giant Growth on a trampler or Lightning Bolt on a blocker, and save Fireball to finish an opponent.",
        cards: {
            Mountain: 9,
            Forest: 4,
            Taiga: 4,
            "Kird Ape": 4,
            "Llanowar Elves": 3,
            "Grizzly Bears": 3,
            "War Mammoth": 3,
            "Giant Growth": 3,
            "Lightning Bolt": 4,
            Fireball: 2,
            "Shivan Dragon": 1,
        },
    },
    {
        name: "Efreet Skies",
        guidance: "Attack early with Serendib Efreet and put Unstable Mutation on an evasive attacker when you can capitalize on the extra damage. Keep the race in your favour with Unsummon and Swords to Plowshares, then finish in the air with Serra Angel.",
        cards: {
            Island: 9,
            Plains: 4,
            Tundra: 4,
            "Serendib Efreet": 4,
            "Unstable Mutation": 3,
            "Mesa Pegasus": 3,
            "Phantom Monster": 3,
            Unsummon: 3,
            "Swords to Plowshares": 3,
            Counterspell: 2,
            "Serra Angel": 2,
        },
    },
    {
        // Rosewater describes a period discard deck built around Revised's The Rack.
        name: "The Rack",
        guidance: "Attack with Erg Raiders and Hypnotic Specter while making the opponent you chose for The Rack discard cards. Use Disrupting Scepter to keep their hand small and Drain Life to close a race.",
        cards: {
            Swamp: 17,
            "Erg Raiders": 4,
            "Hypnotic Specter": 4,
            "The Rack": 4,
            "Disrupting Scepter": 2,
            "Dark Ritual": 3,
            Terror: 3,
            "Drain Life": 2,
            "Sengir Vampire": 1,
        },
    },
    {
        name: "Atog's Workshop",
        guidance: "Use Sol Ring to deploy artifact threats and Copy Artifact to duplicate an attacker or Onulet. Wait until blockers are declared before feeding spare artifacts to Atog, then use Reconstruction to bring back the most useful one.",
        cards: {
            Mountain: 8,
            Island: 5,
            "Volcanic Island": 4,
            Atog: 4,
            Ornithopter: 3,
            "Dragon Engine": 3,
            Onulet: 2,
            Juggernaut: 2,
            "Sol Ring": 2,
            Reconstruction: 3,
            "Copy Artifact": 2,
            "Lightning Bolt": 2,
        },
    },
];
