import type { GameVariant } from "@engine/Game";
import type { SubgameSetup } from "@engine/subgame";
import type { BotPersonality } from "~/ai/botPersonalities";
import type { CardDef } from "~/defs";
import type { CommandKind,GameSnapshot,OnlineCommand,OnlineSetup } from "~/online/protocol";
import type { ModelRoute } from "../modelService.mjs";

export type EngineSeat = {
    name: string;
    deck: readonly (number | CardDef)[];
    commander?: CardDef;
    guidance?: string;
    personality: BotPersonality;
    bot: boolean;
};

export type EngineSetup = {
    context: string;
    depth: number;
    variant: GameVariant;
    seats: readonly EngineSeat[];
    settings: OnlineSetup;
    subgame?: SubgameSetup;
    paused: boolean;
};

export type BoardCommand = Extract<OnlineCommand, { kind: CommandKind.Decide | CommandKind.Throw | CommandKind.Priority }>;
export type EngineFrame = { public: GameSnapshot; players: readonly (GameSnapshot | null)[] };

export enum WorkerMessage {
    Frame = "frame",
    Answer = "answer",
    Answered = "answered",
    Takeover = "takeover",
    Pause = "pause",
    Retry = "retry",
    Subgame = "subgame",
    Finished = "finished",
    Resume = "resume",
    Model = "model",
    ModelResult = "model-result",
    CancelModel = "cancel-model",
}

export type ToWorker =
    | { type: WorkerMessage.Answer; request: number; seat: number; command: BoardCommand }
    | { type: WorkerMessage.Takeover; seat: number }
    | { type: WorkerMessage.Pause; paused: boolean }
    | { type: WorkerMessage.Retry }
    | { type: WorkerMessage.Resume; winner: number | null }
    | { type: WorkerMessage.ModelResult; request: number; result?: unknown; error?: string };

export type FromWorker =
    | { type: WorkerMessage.Frame; frame: EngineFrame }
    | { type: WorkerMessage.Answered; request: number; accepted: boolean }
    | { type: WorkerMessage.Subgame; setup: SubgameSetup }
    | { type: WorkerMessage.Finished; winner: number | null }
    | { type: WorkerMessage.Model; request: number; route: ModelRoute; body: unknown }
    | { type: WorkerMessage.CancelModel; request: number };
