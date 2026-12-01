import { CombatManager } from "@engine/CombatManager";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import type Game from "@engine/Game";
import { ActionKind,DecisionKind,type PlayerDecision } from "@engine/PlayerDecision";
import { PhaseIndex,Step,StepIndex } from "@engine/Step";
import { CardType } from "~/defs";

export enum TurnShortcut {
    SkipCombat = "Skip this combat",
    EndTurn = "End my turn",
    EndTurnAndSkip = "End my turn and pass at opponents’ step starts until my next turn",
}

type EndTurnPlan = { shortcut: TurnShortcut.EndTurn | TurnShortcut.EndTurnAndSkip; turn: number };
export type TurnPlan = EndTurnPlan | { shortcut: TurnShortcut.SkipCombat; turn: number; combat: number; recordIndex: number };

export function turnPlan(game: Game, shortcut: TurnShortcut): TurnPlan {
    const turn = game.turnNumber;
    return shortcut === TurnShortcut.SkipCombat
        ? { shortcut, turn, combat: CombatManager.combatNumber, recordIndex: gameEventManager.records.batchesThisTurn.length }
        : { shortcut, turn };
}

export function isSkippingCombat(game: Game, seat: number, plan: TurnPlan | undefined) {
    return plan?.shortcut === TurnShortcut.SkipCombat && plan.turn === game.turnNumber && plan.combat === CombatManager.combatNumber
        && Step.phaseIndex(game.currentStepIndex) === PhaseIndex.Combat
        && !gameEventManager.records.batchesThisTurn.slice(plan.recordIndex).some(batch =>
            batch.some(record => record.type === GameRecordType.SpellCast && record.player.id !== seat));
}

// Keep the opening priority window when auto-pass would otherwise bypass a meaningful declaration.
export function hasCombatShortcutDecision(game: Game, seat: number) {
    if (game.currentStepIndex !== StepIndex.BeginningOfCombat || !game.isStepStartPriority || game.priorityPlayer?.id !== seat) return false;
    const active = game.currentTurnPlayer();
    return CombatManager.hasAnyAttackers(active) && (active.id === seat
        || game.priorityPlayer.battlefield.objects.some(card => !card.tapped && card.hasType(CardType.Creature)));
}

export function combatShortcutAction(game: Game, decision: Extract<PlayerDecision, { kind: DecisionKind.Actions }>) {
    if (!game.declarationPlayer) return decision.options.findIndex(option => option.kind === ActionKind.Pass);
    const confirm = decision.options.findIndex(option => option.kind === ActionKind.Confirm);
    if (confirm >= 0) return confirm;
    if (game.currentStepIndex === StepIndex.DeclareAttackers) {
        const attacker = CombatManager.nextRequiredAttacker();
        return decision.options.findIndex(option => option.kind === ActionKind.Attack && option.source === attacker?.id);
    }
    for (const blocker of game.declarationPlayer.battlefield.objects) {
        const attacker = CombatManager.nextRequiredBlock(blocker);
        if (attacker) return decision.options.findIndex(option => option.kind === ActionKind.Block && option.source === blocker.id && option.target === attacker.id);
    }
}

export function endTurnAction(game: Game, decision: PlayerDecision) {
    if (decision.kind !== DecisionKind.Actions || game.currentTurnPlayer()?.id !== decision.chooser || game.stack.objects.length
        || CombatManager.declaredAnyAttackers || CombatManager.attackingCreatures.size || CombatManager.blockingCreatures.size) return;
    const index = decision.options.findIndex(option => option.kind === (game.declarationPlayer ? ActionKind.Confirm : ActionKind.Pass));
    return index >= 0 ? index : undefined;
}

export function automaticTurnAction(game: Game, decision: PlayerDecision, plan: EndTurnPlan) {
    if (decision.kind !== DecisionKind.Actions) return;
    if (game.turnNumber === plan.turn && game.currentTurnPlayer()?.id === decision.chooser) {
        // Confirm an empty attack only when legal. Required attacks and unfinished declarations still need a choice.
        if (game.declarationPlayer || game.isStepStartPriority) return endTurnAction(game, decision);
    } else if (plan.shortcut === TurnShortcut.EndTurnAndSkip && game.turnNumber > plan.turn
        && game.players[decision.chooser].lastTurnStartedAt === plan.turn
        && game.currentTurnPlayer()?.id !== decision.chooser && game.isStepStartPriority) {
        const index = decision.options.findIndex(option => option.kind === ActionKind.Pass);
        return index >= 0 ? index : undefined;
    }
}
