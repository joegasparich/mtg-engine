import { GameEvent_Advance } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import UIRoot,{ initRenderer, uiRoot } from "@ui/UIRoot";
import { CardDef } from "~/defs";
import { cardData } from "~/index";

declare global {
    interface Window {
        game: Game;
        cards: CardDef[]
    }
}

const playtestDeck = Object.entries({
    Taiga: 4,
    Badlands: 4,
    Tundra: 4,
    "Tropical Island": 3,
    Scrubland: 3,
    "Ankh of Mishra": 1,
    "Basalt Monolith": 1,
    "Black Lotus": 1,
    "Celestial Prism": 1,
    Conservator: 1,
    "Copper Tablet": 1,
    "Crystal Rod": 1,
    "Dingus Egg": 1,
    "Disrupting Scepter": 1,
    "Gauntlet of Might": 1,
    "Helm of Chatzuk": 1,
    "Howling Mine": 1,
    "Icy Manipulator": 1,
    "Iron Star": 1,
    "Ivory Cup": 1,
    "Jayemdae Tome": 1,
    "Living Wall": 1,
    "Mana Vault": 1,
    Meekstone: 1,
    "Mox Emerald": 1,
    "Mox Jet": 1,
    "Mox Pearl": 1,
    "Mox Ruby": 1,
    "Mox Sapphire": 1,
    "Obsianus Golem": 1,
    "Rod of Ruin": 1,
    "Sol Ring": 1,
    "Soul Net": 1,
    "Throne of Bone": 1,
    "Winter Orb": 1,
    "Wooden Sphere": 1,
    "Savannah Lions": 2,
    "Merfolk of the Pearl Trident": 1,
    "Black Knight": 2,
    "Gray Ogre": 2,
    "Lightning Bolt": 1,
    "Stone Rain": 1,
    "Giant Growth": 2,
}).flatMap(([name, copies]) => {
    const index = cardData.findIndex(card => card.name === name);
    if (index < 0)
        throw new Error(`Unknown playtest card: ${name}`);
    return Array<number>(copies).fill(index);
});

export async function startGame() {
    await initRenderer();
    Game.init();
    UIRoot.init();

    window.game = game;
    window.cards = cardData;

    window.addEventListener("keyup", (e) => {
        if (e.key === " " && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement))
            gameEventManager.addEvent(new GameEvent_Advance());
    });

    const playerOne = game.addPlayer(playtestDeck);
    const playerTwo = game.addPlayer(playtestDeck);

    uiRoot.onPlayerAdded(playerOne);
    uiRoot.onPlayerAdded(playerTwo);

    game.startGame({allowAutoSkip: true});
}
