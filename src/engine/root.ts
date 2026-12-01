import { DecisionsPlayer,requestDecision } from "~/ai/decisionsPlayer";
import { hasCombatShortcutDecision } from "~/ai/turnShortcut";
import { PlaytestLog } from "~/ai/playtestLog";
import { advanceGame,setHumanPlayer } from "@ui/playerInput";
import Game,{ game } from "@engine/Game";
import UIRoot,{ initRenderer, pixi, uiRoot } from "@ui/UIRoot";
import { CardDef } from "~/defs";
import { cardData } from "~/index";
import { chooseStartingDecks } from "@engine/playtestDecks";

declare global {
    interface Window {
        cards: CardDef[]
    }
}

export async function startGame() {
    await initRenderer();
    Game.init();

    window.cards = cardData;

    window.addEventListener("keyup", (e) => {
        if (e.key === " " && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement))
            advanceGame();
    });

    const [humanDeck, aiDeck] = chooseStartingDecks();
    const human = game.addPlayer(humanDeck);
    const ai = game.addPlayer(aiDeck);

    setHumanPlayer(human);
    UIRoot.init();
    uiRoot.onPlayerAdded(human);
    uiRoot.onPlayerAdded(ai);

    const { status, ...controls } = uiRoot.addAIStatus(() => opponent.retry());
    const log = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) ? new PlaytestLog(game) : undefined;
    const opponent = new DecisionsPlayer(game, ai.id, requestDecision, status, { ...controls, log });
    pixi.ticker.add(() => { void opponent.tick(); });

    game.startGame({ allowAutoSkip: true, mulligans: true, holdPriority: player => player === ai && hasCombatShortcutDecision(game, ai.id) });
}
