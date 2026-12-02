import { parentPort,workerData } from "node:worker_threads";
import Game,{ game,GameVariant } from "@engine/Game";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { CardChoicePresentation } from "@engine/events/GameEvent_ResolutionChoice";
import { DecisionKind,type PlayerDecision } from "@engine/PlayerDecision";
import { startSubgame,type Subgame } from "@engine/subgame";
import type Player from "@engine/Player";
import { TableChat } from "~/ai/tableChat";
import type { TableChatMessage } from "~/ai/tableChatProtocol.mjs";
import { DecisionsPlayer } from "~/ai/decisionsPlayer";
import { hasCombatShortcutDecision } from "~/ai/turnShortcut";
import { AIMode } from "~/ai/decisionModel.mjs";
import { CommandKind,OnlineFormat,type GameSnapshot } from "~/online/protocol";
import { throwBoard,throwHits,validAim,type ThrowInput } from "~/online/throw";
import { ModelRoute } from "../modelService.mjs";
import { WorkerMessage,type EngineSetup,type FromWorker,type ToWorker } from "./gameMessages.mjs";

export function runGameWorker(port = parentPort, setup: EngineSetup = workerData) {
    const { context, depth, seats, settings } = setup;
    const send = (message: FromWorker) => port.postMessage(message);
    let nextRequest = 0;
    const requests = new Map<number, (message: Extract<ToWorker, { type: WorkerMessage.ModelResult }>) => void>();
    function model<T>(route: ModelRoute, body: unknown, signal?: AbortSignal): Promise<T> {
        if (signal?.aborted) return Promise.reject(signal.reason);
        const request = ++nextRequest;
        return new Promise((resolve, reject) => {
            const cancel = () => {
                requests.delete(request);
                send({ type: WorkerMessage.CancelModel, request });
                reject(signal.reason);
            };
            signal?.addEventListener("abort", cancel, { once: true });
            requests.set(request, message => {
                requests.delete(request);
                signal?.removeEventListener("abort", cancel);
                if (message.error) reject(new Error(message.error));
                else resolve(message.result as T);
            });
            send({ type: WorkerMessage.Model, request, route, body });
        });
    }

    Game.init(setup.variant);
    const match = game;
    let pendingSubgame: Subgame;
    let publishQueued = false;
    let previousRevision = -1;
    let pause = setup.paused ? Promise.withResolvers<void>() : undefined;
    const failures = new Map<number, string>();
    const chat: TableChatMessage[] = [];
    const bots = new Map<number, DecisionsPlayer>();

    for (const seat of seats) match.addPlayer(seat.deck, seat.name, seat.commander);
    const personalities = new Map(seats.map((seat, i) => [i, seat.personality]));
    const tableChat = settings.botsOnly && settings.botChat
        ? new TableChat(match, personalities, { getModel: () => settings.model, onMessage: line => {
            chat.push(line);
            if (chat.length > 40) chat.shift();
            schedule();
        } }, (request, signal) => model(ModelRoute.TableChat, {
            ...request, decision: undefined,
            privateView: { hand: undefined, lookingAt: [], inspectedCards: [], notes: undefined },
        }, signal), (request, signal) => model(ModelRoute.Decisions, request, signal))
        : undefined;

    function addBot(seat: number) {
        if (bots.has(seat)) return;
        const { personality, guidance } = seats[seat];
        bots.set(seat, new DecisionsPlayer(match, seat, request => model(ModelRoute.Decisions, request),
            (message, retry) => {
                const previous = failures.get(seat);
                if (retry) failures.set(seat, message);
                else failures.delete(seat);
                if (previous !== failures.get(seat)) schedule();
            }, {
                getMode: () => settings.format === OnlineFormat.QuickTest ? AIMode.Decisions : settings.aiMode,
                getResponsesModel: () => settings.model,
                waitForResume: () => pause?.promise,
                sendTurnPlan: request => model(ModelRoute.Decisions, request),
                personality, deckGuidance: guidance, tableChat,
            }));
    }
    seats.forEach((seat, i) => { if (seat.bot) addBot(i); });

    function throwing(decision: PlayerDecision) {
        return decision?.kind === DecisionKind.Cards && decision.presentation === CardChoicePresentation.ChaosOrbThrow ? decision : undefined;
    }

    function submitThrow(seat: number, decision: NonNullable<ReturnType<typeof throwing>>, aim: ThrowInput) {
        const board = throwBoard(match.observe(null), decision.source);
        const hits = new Set(throwHits(board, aim));
        const indices = decision.options.flatMap((option, index) => hits.has(option.card?.id) ? [index] : []);
        return match.submitDecision(seat, decision.id, indices);
    }

    function snapshot(seat: number | null): GameSnapshot {
        const view = match.observe(seat, true);
        const decision = seat === null ? undefined : match.currentDecision(seat) ?? undefined;
        const throwDecision = throwing(decision);
        return { context, depth, view, decision, chat: chat.slice(), botError: failures.values().next().value,
            throwBoard: throwDecision && throwBoard(match.observe(null), throwDecision.source) };
    }

    function schedule() {
        if (publishQueued) return;
        publishQueued = true;
        setImmediate(() => {
            publishQueued = false;
            previousRevision = gameEventManager.revision;
            send({ type: WorkerMessage.Frame, frame: {
                public: snapshot(null), players: seats.map((_, seat) => bots.has(seat) ? null : snapshot(seat)),
            } });
        });
    }

    gameEventManager.onPerformed(GameEventType.All, schedule);
    const options = {
        allowAutoSkip: true, mulligans: true,
        holdPriority: (player: Player) => bots.has(player.id)
            && (bots.get(player.id).holdDrawPriority() || hasCombatShortcutDecision(match, player.id)),
        onSubgame: (request: Subgame) => {
            pendingSubgame = request;
            send({ type: WorkerMessage.Subgame, setup: { players: request.players, startingSeatChooser: request.startingSeatChooser } });
        },
    };

    port.on("message", (message: ToWorker) => {
        switch (message.type) {
            case WorkerMessage.Answer: {
                const { command, seat } = message;
                const decision = command.context === context && !bots.has(seat) && match.currentDecision(seat);
                let accepted = false;
                if (decision && decision.id === command.id) {
                    const throwDecision = throwing(decision);
                    accepted = throwDecision
                        ? command.kind === CommandKind.Throw && validAim(command.aim) && submitThrow(seat, throwDecision, command.aim)
                        : command.kind === CommandKind.Decide && match.submitDecision(seat, command.id, command.answer);
                }
                if (accepted) schedule();
                send({ type: WorkerMessage.Answered, request: message.request, accepted });
                break;
            }
            case WorkerMessage.Takeover: addBot(message.seat); schedule(); break;
            case WorkerMessage.Retry: for (const bot of bots.values()) bot.retry(); break;
            case WorkerMessage.Pause:
                if (message.paused) pause ??= Promise.withResolvers<void>();
                else { pause?.resolve(); pause = undefined; }
                break;
            case WorkerMessage.Resume: {
                const request = pendingSubgame;
                pendingSubgame = undefined;
                request?.finish(message.winner);
                schedule();
                break;
            }
            case WorkerMessage.ModelResult: requests.get(message.request)?.(message); break;
        }
    });

    const loop = setInterval(() => {
        if (gameEventManager.revision !== previousRevision) schedule();
        if (pause || pendingSubgame || match.isOver) return;
        tableChat?.tick();
        for (const [seat, bot] of bots) {
            const decision = throwing(match.currentDecision(seat));
            if (decision) submitThrow(seat, decision, { angle: Math.random() * 2 * Math.PI, power: Math.sqrt(Math.random()) });
            else void bot.tick();
        }
    }, 150);
    port.on("close", () => clearInterval(loop));

    if (setup.subgame) startSubgame(match, setup.subgame, options, winner => send({ type: WorkerMessage.Finished, winner }));
    else match.startGame({ ...options, startingSeat: seats.length === 4 || setup.variant === GameVariant.Commander
        ? Math.floor(Math.random() * seats.length) : 0 });
    schedule();
}
