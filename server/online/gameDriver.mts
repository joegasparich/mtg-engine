import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { GameVariant } from "@engine/Game";
import { WorkerMessage,type BoardCommand,type EngineFrame,type EngineSeat,type EngineSetup,type FromWorker,type ToWorker } from "./gameMessages.mjs";
import type { ModelRoute } from "../modelService.mjs";

export type ModelBroker = (route: ModelRoute, body: unknown, signal?: AbortSignal) => Promise<unknown>;

type Context = {
    worker: Worker;
    setup: EngineSetup;
    rootSeats: readonly number[];
    frame?: EngineFrame;
    requests: Map<number, AbortController>;
    answers: Map<number, (accepted: boolean) => void>;
};

export class GameDriver {
    readonly #contexts: Context[] = [];
    readonly #botSeats = new Set<number>();
    #nextAnswer = 0;
    #paused: boolean;

    constructor(private readonly entry: URL, root: Omit<EngineSetup, "context" | "depth">, private readonly model: ModelBroker,
        private readonly updated: () => void, private readonly failed: () => void) {
        this.#paused = root.paused;
        root.seats.forEach((seat, i) => { if (seat.bot) this.#botSeats.add(i); });
        this.#spawn({ ...root, context: randomUUID(), depth: 0 }, root.seats.map((_, i) => i));
    }

    #send(context: Context, message: ToWorker) {
        context.worker.postMessage(message);
    }

    #spawn(setup: EngineSetup, rootSeats: readonly number[]) {
        const worker = new Worker(this.entry, { workerData: setup, env: {} });
        const context: Context = { worker, setup, rootSeats, requests: new Map(), answers: new Map() };
        this.#contexts.push(context);
        worker.on("message", (message: FromWorker) => this.#receive(context, message));
        const lostWorker = () => {
            if (!this.#contexts.includes(context)) return;
            this.close();
            this.failed();
        };
        worker.on("error", lostWorker);
        worker.on("exit", lostWorker);
    }

    #receive(context: Context, message: FromWorker) {
        if (!this.#contexts.includes(context)) return;
        switch (message.type) {
            case WorkerMessage.Frame:
                context.frame = message.frame;
                if (context === this.#contexts.at(-1)) this.updated();
                break;
            case WorkerMessage.Answered: context.answers.get(message.request)?.(message.accepted); break;
            case WorkerMessage.Subgame: {
                if (context !== this.#contexts.at(-1)) break;
                const subgame = message.setup;
                const rootSeats = subgame.players.map(player => context.rootSeats[player.parentSeat]);
                const seats = subgame.players.map(({ parentSeat, name, deck }, seat): EngineSeat => ({
                    ...context.setup.seats[parentSeat], name, deck, commander: undefined, bot: this.#botSeats.has(rootSeats[seat]),
                }));
                this.#spawn({ context: randomUUID(), depth: context.setup.depth + 1, subgame,
                    seats, variant: GameVariant.Regular, settings: context.setup.settings, paused: this.#paused }, rootSeats);
                this.updated();
                break;
            }
            case WorkerMessage.Finished: {
                if (context !== this.#contexts.at(-1) || this.#contexts.length === 1) break;
                this.#contexts.pop();
                this.#stop(context);
                const parent = this.#contexts.at(-1);
                parent.frame = undefined;
                this.#send(parent, { type: WorkerMessage.Resume, winner: message.winner });
                this.updated();
                break;
            }
            case WorkerMessage.Model: {
                const abort = new AbortController();
                context.requests.set(message.request, abort);
                const reply = (result?: unknown, error?: string) => {
                    context.requests.delete(message.request);
                    if (!abort.signal.aborted && this.#contexts.includes(context))
                        this.#send(context, { type: WorkerMessage.ModelResult, request: message.request, result, error });
                };
                void this.model(message.route, message.body, abort.signal).then(result => reply(result),
                    error => reply(undefined, error instanceof Error ? error.message : "The bot request failed."));
                break;
            }
            case WorkerMessage.CancelModel: context.requests.get(message.request)?.abort(); break;
        }
    }

    view(rootSeat: number | null) {
        const context = this.#contexts.at(-1);
        if (!context?.frame) return;
        const seat = rootSeat === null || this.#botSeats.has(rootSeat) ? -1 : context.rootSeats.indexOf(rootSeat);
        return context.frame.players[seat] ?? context.frame.public;
    }

    answer(rootSeat: number, command: BoardCommand) {
        const context = this.#contexts.at(-1);
        const seat = context?.rootSeats.indexOf(rootSeat) ?? -1;
        if (seat < 0 || this.#botSeats.has(rootSeat) || command.context !== context.setup.context)
            return Promise.resolve(false);
        const request = ++this.#nextAnswer;
        return new Promise<boolean>(resolve => {
            const finish = (accepted: boolean) => {
                clearTimeout(timeout);
                context.answers.delete(request);
                resolve(accepted);
            };
            const timeout = setTimeout(() => finish(false), 5000);
            context.answers.set(request, finish);
            this.#send(context, { type: WorkerMessage.Answer, request, seat, command });
        });
    }

    takeover(rootSeat: number) {
        this.#botSeats.add(rootSeat);
        for (const context of this.#contexts) {
            const seat = context.rootSeats.indexOf(rootSeat);
            if (seat >= 0) this.#send(context, { type: WorkerMessage.Takeover, seat });
        }
    }

    pause(paused: boolean) {
        this.#paused = paused;
        for (const context of this.#contexts) this.#send(context, { type: WorkerMessage.Pause, paused });
    }

    retry() {
        const context = this.#contexts.at(-1);
        if (context) this.#send(context, { type: WorkerMessage.Retry });
    }

    #stop(context: Context) {
        for (const request of context.requests.values()) request.abort();
        for (const answer of context.answers.values()) answer(false);
        void context.worker.terminate();
    }

    close() {
        for (const context of this.#contexts.splice(0)) this.#stop(context);
    }
}
