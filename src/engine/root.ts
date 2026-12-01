import { DecisionsPlayer,requestDecision } from "~/ai/decisionsPlayer";
import { hasCombatShortcutDecision } from "~/ai/turnShortcut";
import type { createAIControls } from "@ui/decisionModelControl";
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

export async function startGame(count: 2 | 4, botsOnly: boolean, controls: ReturnType<typeof createAIControls>) {
    await initRenderer();
    Game.init();

    window.cards = cardData;

    window.addEventListener("keyup", (e) => {
        if (e.key === " " && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement))
            advanceGame();
    });

    const botNames = ["Maya", "Felix", "Nora", "Theo"];
    const seats = chooseStartingDecks(count).map((deck, index) =>
        game.addPlayer(deck, botsOnly || index > 0 ? botNames.shift() : undefined));
    const human = botsOnly ? null : seats[0];
    setHumanPlayer(human);
    UIRoot.init(controls);
    game.players.forEach(player => uiRoot.onPlayerAdded(player));

    const log = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) ? new PlaytestLog(game) : undefined;
    const bots = new Map(seats.filter(seat => seat !== human).map(seat => {
        const { status, ...feedback } = uiRoot.addAIStatus(seat, () => bot.retry());
        const bot = new DecisionsPlayer(game, seat.id, requestDecision, status, {
            previewTargets: (source, targets) => uiRoot.previewTargets(source, targets),
            getMode: controls.getMode, getResponsesModel: controls.getResponsesModel, ...feedback, log,
        });
        return [seat, bot] as const;
    }));
    pixi.ticker.add(() => {
        for (const bot of bots.values()) void bot.tick();
    });
    game.startGame({ allowAutoSkip: true, mulligans: true, startingSeat: count === 4 ? Math.floor(Math.random() * count) : 0,
        holdPriority: player => bots.has(player) && hasCombatShortcutDecision(game, player.id) });
}
