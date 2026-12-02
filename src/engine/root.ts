import { DecisionsPlayer,requestDecision } from "~/ai/decisionsPlayer";
import { hasCombatShortcutDecision } from "~/ai/turnShortcut";
import type { createAIControls } from "@ui/decisionModelControl";
import { PlaytestLog } from "~/ai/playtestLog";
import { assignBotPersonalities } from "~/ai/botPersonalities";
import { TableChat } from "~/ai/tableChat";
import { advanceGame,setHumanPlayer } from "@ui/playerInput";
import Game,{ game } from "@engine/Game";
import UIRoot,{ initRenderer, pixi, uiRoot } from "@ui/UIRoot";
import { CardDef } from "~/defs";
import { cardData } from "~/index";
import type { DeckList } from "~/decks/deckCollections";

declare global {
    interface Window {
        cards: CardDef[]
    }
}

function deckCardIndexes(deck: DeckList) {
    return Object.entries(deck.cards).flatMap(([name, copies]) => {
        const index = cardData.findIndex(card => card.name === name);
        if (index < 0) throw new Error(`Unknown card "${name}" in deck "${deck.name}"`);
        return Array<number>(copies).fill(index);
    });
}

export async function startGame(
    { decks, botsOnly, botChatEnabled }: {
        decks: readonly DeckList[];
        botsOnly: boolean;
        botChatEnabled: boolean;
    },
    controls: ReturnType<typeof createAIControls>,
) {
    await initRenderer();
    Game.init();

    window.cards = cardData;

    window.addEventListener("keyup", (e) => {
        if (e.key === " " && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement))
            advanceGame();
    });

    const firstBotSeat = botsOnly ? 0 : 1;
    const personalities = assignBotPersonalities(decks.slice(firstBotSeat).map((_, index) => index + firstBotSeat));
    const seats = decks.map((deck, seat) => game.addPlayer(deckCardIndexes(deck), personalities.get(seat)?.name));
    const human = botsOnly ? null : seats[0];
    setHumanPlayer(human);
    UIRoot.init(controls);
    game.players.forEach(player => uiRoot.onPlayerAdded(player));

    const log = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) ? new PlaytestLog(game) : undefined;
    const botSeats = seats.slice(firstBotSeat);
    const tableChat = botChatEnabled
        ? new TableChat(game, personalities, { ...uiRoot.addTableChat(personalities), getModel: controls.getResponsesModel, log })
        : undefined;
    const bots = new Map(botSeats.map(seat => {
        const { status, ...feedback } = uiRoot.addAIStatus(seat, () => bot.retry());
        const bot = new DecisionsPlayer(game, seat.id, requestDecision, status, {
            previewTargets: (source, targets) => uiRoot.previewTargets(source, targets),
            getMode: controls.getMode, getResponsesModel: controls.getResponsesModel, ...feedback, log,
            deckGuidance: decks[seat.id].guidance, personality: personalities.get(seat.id), tableChat,
        });
        return [seat, bot] as const;
    }));
    pixi.ticker.add(() => {
        for (const bot of bots.values()) void bot.tick();
        tableChat?.tick();
    });
    game.startGame({ allowAutoSkip: true, mulligans: true, startingSeat: decks.length === 4 ? Math.floor(Math.random() * decks.length) : 0,
        holdPriority: player => bots.has(player) && hasCombatShortcutDecision(game, player.id) });
}
