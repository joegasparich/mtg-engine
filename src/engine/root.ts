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
    Swamp: 18,
    Forest: 5,
    "Bad Moon": 1,
    "Black Knight": 1,
    "Bog Wraith": 1,
    "Cursed Land": 1,
    "Dark Ritual": 3,
    Deathgrip: 1,
    Deathlace: 1,
    "Demonic Tutor": 2,
    "Drudge Skeletons": 2,
    "Evil Presence": 1,
    "Frozen Shade": 2,
    "Raise Dead": 1,
    "Royal Assassin": 1,
    "Scathe Zombies": 4,
    Sinkhole: 1,
    "Unholy Strength": 1,
    "Wall of Bone": 1,
    "Warp Artifact": 1,
    Weakness: 1,
    "Will-o'-the-Wisp": 1,
    "Zombie Master": 2,
    "Celestial Prism": 3,
    "Grizzly Bears": 4,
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
