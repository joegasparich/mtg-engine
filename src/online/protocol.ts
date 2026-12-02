import type Game from "@engine/Game";
import type { DecisionAnswer,PlayerDecision } from "@engine/PlayerDecision";
import type { AIMode,DecisionModel } from "~/ai/decisionModel.mjs";
import type { TableChatMessage } from "~/ai/tableChatProtocol.mjs";
import type { DeckSet } from "~/decks/deckCollections";
import type { DraftCard,DraftPhase,PassDirection } from "~/draft/draft";
import type { DraftDeck } from "~/draft/deck";
import type { BoosterSet } from "~/draft/formats";
import type { ThrowBoard,ThrowInput } from "./throw";

export enum OnlineFormat {
    DeckCollection = "deck-collection",
    Commander = "commander",
    Draft = "draft",
    QuickTest = "quick-test",
}

export enum TableStage {
    Seating = "seating",
    Draft = "draft",
    Playing = "playing",
    Finished = "finished",
    Failed = "failed",
}

export enum CommandKind {
    Configure = "configure",
    Start = "start",
    Commander = "commander",
    Pick = "pick",
    Review = "review",
    Deck = "deck",
    Decide = "decide",
    Throw = "throw",
    Retry = "retry",
    Pause = "pause",
    Next = "next",
}

export const maxOnlineDraftPacks = 8;

export type OnlineSetup = {
    format: OnlineFormat;
    playerCount: 2 | 4;
    deckSet: DeckSet;
    rounds: readonly BoosterSet[];
    botsOnly: boolean;
    botChat: boolean;
    aiMode: AIMode;
    model: DecisionModel;
};

export function seatCount({ format, playerCount }: OnlineSetup) {
    switch (format) {
        case OnlineFormat.DeckCollection: return playerCount;
        case OnlineFormat.QuickTest: return 2;
        case OnlineFormat.Draft:
        case OnlineFormat.Commander: return 4;
    }
}

export type OnlineCommand = { match: string } & (
    { kind: CommandKind.Configure; setup: OnlineSetup }
    | { kind: CommandKind.Start | CommandKind.Retry | CommandKind.Next }
    | { kind: CommandKind.Pause; paused: boolean }
    | { kind: CommandKind.Commander; commander: string }
    | { kind: CommandKind.Pick; window: string; id: number }
    | { kind: CommandKind.Review; window: string }
    | { kind: CommandKind.Deck; window: string; deck: DraftDeck }
    | { kind: CommandKind.Decide; context: string; id: number; answer: DecisionAnswer }
    | { kind: CommandKind.Throw; context: string; id: number; aim: ThrowInput }
);

export type OnlineSeat = {
    name: string;
    bot: boolean;
    connected: boolean;
    commander?: string;
};

export type DraftSnapshot = {
    window: string;
    phase: DraftPhase;
    round: number;
    roundCount: number;
    set: BoosterSet;
    pick: number;
    direction: PassDirection;
    seats: readonly { picks: number; ready: boolean }[];
    privateView?: { pack: readonly DraftCard[]; pool: readonly DraftCard[]; ready: boolean };
};

export type GameSnapshot = {
    context: string;
    depth: number;
    view: ReturnType<Game["observe"]>;
    decision?: PlayerDecision;
    throwBoard?: ThrowBoard;
    chat: readonly TableChatMessage[];
    botError?: string;
};

export type TableSnapshot = {
    match: string;
    version: number;
    stage: TableStage;
    setup: OnlineSetup;
    host: boolean;
    seat: number | null;
    seats: readonly OnlineSeat[];
    draft?: DraftSnapshot;
    game?: GameSnapshot;
    botError?: string;
    error?: string;
    paused: boolean;
};
