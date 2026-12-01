import { CombatManager } from "@engine/CombatManager";
import type Game from "@engine/Game";
import { ActionKind,DecisionKind,type PlayerDecision } from "@engine/PlayerDecision";

export enum TurnShortcut {
    EndTurn = "End my turn",
    EndTurnAndSkip = "End my turn and pass at the start of my opponent’s steps",
}

export type TurnPlan = { shortcut: TurnShortcut; turn: number };

export function endTurnAction(game: Game, decision: PlayerDecision) {
    if (decision.kind !== DecisionKind.Actions || game.currentTurnPlayer()?.id !== decision.chooser || game.stack.objects.length
        || CombatManager.declaredAnyAttackers || CombatManager.attackingCreatures.size || CombatManager.blockingCreatures.size) return;
    const index = decision.options.findIndex(option => option.kind === (game.declarationPlayer ? ActionKind.Confirm : ActionKind.Pass));
    return index >= 0 ? index : undefined;
}

export function automaticTurnAction(game: Game, decision: PlayerDecision, plan: TurnPlan) {
    if (decision.kind !== DecisionKind.Actions) return;
    if (game.turnNumber === plan.turn && game.currentTurnPlayer()?.id === decision.chooser) {
        // Confirm an empty attack only when legal. Required attacks and unfinished declarations still need a choice.
        if (game.declarationPlayer || game.isStepStartPriority) return endTurnAction(game, decision);
    } else if (plan.shortcut === TurnShortcut.EndTurnAndSkip && game.turnNumber === plan.turn + 1
        && game.currentTurnPlayer()?.id !== decision.chooser && game.isStepStartPriority) {
        const index = decision.options.findIndex(option => option.kind === ActionKind.Pass);
        return index >= 0 ? index : undefined;
    }
}
