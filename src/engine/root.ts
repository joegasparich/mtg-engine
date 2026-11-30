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
    Mountain: 18,
    Island: 2,
    Swamp: 2,
    Plains: 2,
    Burrowing: 1,
    Chaoslace: 1,
    "Dwarven Demolition Team": 1,
    "Earth Elemental": 1,
    "Fire Elemental": 1,
    Firebreathing: 2,
    Flashfires: 1,
    "Goblin Balloon Brigade": 2,
    "Goblin King": 2,
    "Granite Gargoyle": 1,
    "Gray Ogre": 1,
    "Hill Giant": 1,
    "Hurloon Minotaur": 1,
    "Keldon Warlord": 1,
    "Lightning Bolt": 2,
    "Mons's Goblin Raiders": 2,
    "Orcish Artillery": 1,
    "Red Elemental Blast": 1,
    "Roc of Kher Ridges": 1,
    "Sedge Troll": 1,
    Shatter: 1,
    "Shivan Dragon": 1,
    "Stone Rain": 1,
    Tunnel: 1,
    "Uthden Troll": 1,
    "Wall of Fire": 1,
    "Wall of Stone": 1,
    "Celestial Prism": 2,
    Flight: 2,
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
