import { game,type default as Game } from "@engine/Game";
import { CombatManager } from "@engine/CombatManager";
import type { CardObject } from "@engine/GameObject";
import { canInspect,canSeeCard,isPubliclyRevealed } from "@engine/PlayerObservation";
import type { AutoPassMode } from "@engine/Player";
import type { ThrowBoard,ThrowInput } from "~/online/throw";
import type Player from "@engine/Player";
import type { ZoneKind } from "@engine/Zone";
import gameEventManager,{ type GameEvent,type GameEventType } from "@engine/events/GameEventManager";
import type { GameRecordStream } from "@engine/events/GameRecord";

export type BoardGame = Pick<Game, "players" | "remainingPlayers" | "stack" | "exile" | "currentTurnPlayer"
    | "priorityPlayer" | "activePlayer" | "decisionPlayer" | "declarationPlayer" | "currentStepIndex"
    | "turnNumber" | "roundNumber" | "isOver" | "winner" | "options" | "dealingOpeningHands" | "infiniteMana"
    | "pendingTargeter" | "pendingCombatDamageChoice" | "hasPendingPlayerInput" | "hasDecisionFor"
    | "currentDecision" | "canSubmitDecision" | "submitDecision">
    & { commander?: Pick<NonNullable<Game["commander"]>, "zone" | "commanderFor" | "tax" | "damageTo"> };

export type BoardCombat = Pick<typeof CombatManager, "attackingCreatures" | "blockingCreatures" | "declaredAnyAttackers"
    | "attackingBands" | "declarationLimit" | "labels" | "blockRelationships" | "onLabelsChanged">;

export type BoardEvents = Pick<typeof gameEventManager, "revision" | "onPerformed" | "offPerformed">
    & { records: Pick<GameRecordStream, "on" | "onBatch">;
        onGamePerformed<T extends GameEvent>(type: GameEventType, listener: (event: T) => void): () => void };

export type BoardSource = {
    game: BoardGame;
    combat: BoardCombat;
    events: BoardEvents;
    viewer(): Player | null;
    canSee(card: CardObject, zone?: ZoneKind): boolean;
    canInspect(card: CardObject): boolean;
    revealed(card: CardObject): boolean;
    paymentSources(card: CardObject): readonly number[];
    priorityMode?(mode: AutoPassMode): Promise<boolean>;
    readonly throwLayout?: ThrowBoard;
    submitThrow?(aim: ThrowInput): Promise<boolean>;
};

export let onlineBoardSource: BoardSource | undefined;

export function useOnlineBoardSource(source: BoardSource) { onlineBoardSource = source; }
export function boardGame(): BoardGame { return onlineBoardSource?.game ?? game; }
export function boardCombat(): BoardCombat { return onlineBoardSource?.combat ?? CombatManager; }
export function boardEvents(): BoardEvents { return onlineBoardSource?.events ?? gameEventManager; }

export function boardCanSee(viewer: Player, card: CardObject, zone?: ZoneKind) {
    return onlineBoardSource ? onlineBoardSource.canSee(card, zone) : canSeeCard(game, viewer, card, zone);
}

export function boardCanInspect(viewer: Player, card: CardObject) {
    return onlineBoardSource ? onlineBoardSource.canInspect(card) : game.isOver || canInspect(game, viewer, card.controller);
}

export function boardRevealed(card: CardObject) {
    return onlineBoardSource ? onlineBoardSource.revealed(card) : isPubliclyRevealed(card);
}


export function boardSeat(id: number) {
    const viewer = onlineBoardSource?.viewer();
    if (!viewer || id === undefined) return id;
    const count = boardGame().players.length;
    return (id - viewer.id + count) % count;
}
