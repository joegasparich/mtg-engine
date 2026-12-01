import { DecisionsPlayer,requestDecision } from "~/ai/decisionsPlayer";
import { advanceGame,setHumanPlayer } from "@ui/playerInput";
import Game,{ game } from "@engine/Game";
import UIRoot,{ initRenderer, pixi, uiRoot } from "@ui/UIRoot";
import { CardDef } from "~/defs";
import { cardData } from "~/index";

declare global {
    interface Window {
        cards: CardDef[]
    }
}

function buildDeck(cards: Record<string, number>) {
    return Object.entries(cards).flatMap(([name, copies]) => {
        const index = cardData.findIndex(card => card.name === name);
        if (index < 0)
            throw new Error(`Unknown playtest card: ${name}`);
        return Array<number>(copies).fill(index);
    });
}

const greenWhiteDeck = buildDeck({
    Forest: 12,
    Plains: 12,
    "Llanowar Elves": 4,
    "Savannah Lions": 4,
    "Grizzly Bears": 4,
    "Pearled Unicorn": 4,
    "War Mammoth": 4,
    "Serra Angel": 2,
    "Craw Wurm": 2,
    "Giant Growth": 4,
    "Holy Strength": 4,
    "Swords to Plowshares": 4,
});

const redBlackDeck = buildDeck({
    Mountain: 12,
    Swamp: 12,
    "Mons's Goblin Raiders": 4,
    "Ironclaw Orcs": 4,
    "Drudge Skeletons": 4,
    "Gray Ogre": 4,
    "Scathe Zombies": 4,
    "Hill Giant": 4,
    "Fire Elemental": 2,
    "Sengir Vampire": 2,
    "Lightning Bolt": 4,
    Terror: 4,
});

export async function startGame() {
    await initRenderer();
    Game.init();

    window.cards = cardData;

    window.addEventListener("keyup", (e) => {
        if (e.key === " " && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement))
            advanceGame();
    });

    const [firstDeck, secondDeck] = Math.random() < 0.5
        ? [greenWhiteDeck, redBlackDeck]
        : [redBlackDeck, greenWhiteDeck];
    const human = game.addPlayer(firstDeck);
    const ai = game.addPlayer(secondDeck);

    setHumanPlayer(human);
    UIRoot.init();
    uiRoot.onPlayerAdded(human);
    uiRoot.onPlayerAdded(ai);

    const status = uiRoot.addAIStatus(ai.id, () => opponent.retry());
    const opponent = new DecisionsPlayer(game, ai.id, requestDecision, status);
    pixi.ticker.add(() => { void opponent.tick(); });

    game.startGame({allowAutoSkip: true});
}
