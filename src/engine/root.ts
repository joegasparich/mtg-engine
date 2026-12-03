import { openSubgameBoard,type SubgameBoard } from "@ui/subgameBoard";
import { DecisionsPlayer,requestDecision,requestThreatAssessment } from "~/ai/decisionsPlayer";
import { TurnThreatAssessment } from "~/ai/turnThreatAssessment";
import { hasCombatShortcutDecision } from "~/ai/turnShortcut";
import type { createAIControls } from "@ui/decisionModelControl";
import { PlaytestLog } from "~/ai/playtestLog";
import { assignBotPersonalities,type BotPersonality } from "~/ai/botPersonalities";
import { TableChat } from "~/ai/tableChat";
import { advanceGame,setHumanPlayer } from "@ui/playerInput";
import Game,{ game,GameVariant } from "@engine/Game";
import UIRoot,{ initRenderer, pixi, uiRoot } from "@ui/UIRoot";
import { CardDef } from "~/defs";
import { deckCardIndexes } from "@engine/playtestDecks";
import { cardData } from "~/index";
import { startSubgame,type Subgame } from "@engine/subgame";
import type Player from "@engine/Player";
import type { DeckList } from "~/decks/deckCollections";
import { type CommanderDeckList,resolveCommanderDeck } from "~/decks/commanderDeck";

declare global {
    interface Window {
        cards: CardDef[]
    }
}

type MatchSetup = {
    botsOnly: boolean;
    botChatEnabled: boolean;
    personalities?: ReadonlyMap<number, BotPersonality>;
} & ({ variant?: GameVariant.Regular; decks: readonly DeckList[] }
    | { variant: GameVariant.Commander; decks: readonly CommanderDeckList[] });

type MatchSeat = {
    name?: string;
    deck: readonly (number | CardDef)[];
    commander?: CardDef;
    guidance?: string;
    personality?: BotPersonality;
};

function matchSeats(setup: MatchSetup | SubgameBoard): MatchSeat[] {
    if ("request" in setup) return setup.request.players.map(({ name, deck }, seat) => ({
        name, deck: structuredClone(deck), ...setup.controllers[seat],
    }));
    const decks: Pick<MatchSeat, "deck" | "commander" | "guidance">[] = setup.variant === GameVariant.Commander
        ? setup.decks.map(list => ({ ...resolveCommanderDeck(list), guidance: list.guidance }))
        : setup.decks.map(list => ({ deck: deckCardIndexes(list), guidance: list.guidance }));
    const firstBot = setup.botsOnly ? 0 : 1;
    const assigned = setup.personalities ?? assignBotPersonalities(setup.decks.slice(firstBot).map((_, index) => index + firstBot));
    return decks.map((deck, seat) => ({
        ...deck, name: assigned.get(seat)?.name, personality: assigned.get(seat),
    }));
}

export async function startGame(
    setup: MatchSetup | SubgameBoard,
    controls: ReturnType<typeof createAIControls>,
) {
    const controllers = matchSeats(setup);
    await initRenderer();
    Game.init("request" in setup ? GameVariant.Regular : setup.variant);

    window.cards = cardData;

    window.addEventListener("keyup", (e) => {
        if (e.key === " " && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement))
            advanceGame();
    });

    const seats = controllers.map(({ deck, name, commander }) => game.addPlayer(deck, name, commander));
    const personalities = new Map(seats.flatMap(({ id }) => controllers[id].personality
        ? [[id, controllers[id].personality] as const] : []));
    const human = seats.find(player => !personalities.has(player.id)) ?? null;
    setHumanPlayer(human);
    UIRoot.init(controls);
    game.players.forEach(player => uiRoot.onPlayerAdded(player));

    const log = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) ? new PlaytestLog(game) : undefined;
    const botSeats = seats.filter(player => personalities.has(player.id));
    const board = uiRoot;
    const threats = new TurnThreatAssessment(game, requestThreatAssessment, {
        enabled: () => botSeats.some(player => player.lossReason === undefined), log,
        onUpdate: assessment => board.setThreatAssessment(assessment), recordUsage: board.recordAIUsage,
    });
    const pause = human ? undefined : uiRoot.addBotPause();
    const tableChat = setup.botChatEnabled && !human
        ? new TableChat(game, personalities, { ...uiRoot.addTableChat(personalities), getModel: controls.getResponsesModel, log, threats })
        : undefined;
    const bots = new Map(botSeats.map(seat => {
        const { status, ...feedback } = uiRoot.addAIStatus(seat, () => bot.retry());
        const bot = new DecisionsPlayer(game, seat.id, requestDecision, status, {
            previewTargets: (source, targets) => uiRoot.previewTargets(source, targets),
            getMode: controls.getMode, getResponsesModel: controls.getResponsesModel, ...feedback, log,
            deckGuidance: controllers[seat.id].guidance, personality: personalities.get(seat.id), tableChat, threats,
            waitForResume: pause?.waitForResume,
        });
        return [seat, bot] as const;
    }));
    pixi.ticker.add(() => {
        if (pause?.paused) return;
        for (const bot of bots.values()) void bot.tick();
        tableChat?.tick();
    });
    const options = {
        allowAutoSkip: true, mulligans: true,
        holdPriority: (player: Player) => bots.has(player)
            && (bots.get(player).holdDrawPriority() || hasCombatShortcutDecision(game, player.id)),
        onSubgame: (request: Subgame) => {
            pixi.stop();
            const participants = request.players.map(({ parentSeat }) => {
                const { guidance, personality } = controllers[parentSeat];
                return { guidance, personality };
            });
            openSubgameBoard({ request, controllers: participants, mode: controls.getMode(),
                botChatEnabled: !!tableChat }, () => pixi.start());
        },
    };
    if ("request" in setup) startSubgame(game, setup.request, options, winner => {
        setup.request.finish(winner);
        setup.close();
    });
    else game.startGame({ ...options, startingSeat: seats.length === 4 ? Math.floor(Math.random() * seats.length) : 0 });
}
