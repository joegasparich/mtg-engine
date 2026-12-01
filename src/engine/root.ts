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
    Forest: 18,
    "Tropical Island": 4,
    Bayou: 2,
    Berserk: 1,
    "Birds of Paradise": 2,
    "Craw Wurm": 1,
    "Elvish Archers": 1,
    "Force of Nature": 1,
    Fungusaur: 1,
    "Giant Growth": 2,
    "Giant Spider": 1,
    Hurricane: 1,
    "Ice Storm": 1,
    "Ironroot Treefolk": 1,
    "Ley Druid": 1,
    Lifeforce: 1,
    Lifelace: 1,
    "Llanowar Elves": 3,
    Regeneration: 1,
    Regrowth: 1,
    "Scryb Sprites": 1,
    "Shanodin Dryads": 1,
    "Stream of Life": 1,
    "Timber Wolves": 1,
    Tranquility: 1,
    Tsunami: 1,
    "Wall of Brambles": 1,
    "Wall of Ice": 1,
    "Wall of Wood": 1,
    Wanderlust: 1,
    "War Mammoth": 1,
    Web: 1,
    Terror: 2,
    "Drudge Skeletons": 1,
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
