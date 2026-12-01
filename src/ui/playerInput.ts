import gameEventManager from "@engine/events/GameEventManager";
import type Player from "@engine/Player";
import Game,{ game } from "@engine/Game";
import { CombatManager } from "@engine/CombatManager";
import { ActionKind,DecisionKind } from "@engine/PlayerDecision";

const humanPlayers = new WeakMap<Game, Player | null>();

export function setHumanPlayer(player: Player | null) {
    humanPlayers.set(game, player);
    revision = -1;
}

export function viewingPlayer() { return humanPlayers.has(game) ? humanPlayers.get(game) : game?.decisionPlayer; }

export function humanHasDecision() {
    return game?.hasDecisionFor(viewingPlayer()) ?? false;
}

function readActionMenu() {
    const decision = game.currentDecision(viewingPlayer());
    if (decision?.kind !== DecisionKind.Actions) return;
    const { chooser, id } = decision;
    return {
        sources: new Set(decision.options.map(option => option.source)),
        options: decision.options.map((option, index) => ({ ...option, select: () => game.submitDecision(chooser, id, index) })),
        bands: decision.bandCandidates && {
            canSubmit: (bands: number[][]) => game.canSubmitDecision(chooser, id, { bands }),
            submit: (bands: number[][]) => game.submitDecision(chooser, id, { bands }),
        },
    };
}

// All card views share the same menu for a frame, including the set used for highlighting.
let cached: ReturnType<typeof readActionMenu>;
let revision = -1;
export function actionMenu() {
    if (!humanHasDecision() || game.hasPendingPlayerInput) return;
    if (revision !== gameEventManager.revision) {
        cached = readActionMenu();
        revision = gameEventManager.revision;
    }
    return cached;
}

export function advanceGame() {
    actionMenu()?.options.find(option => option.kind === ActionKind.Pass || option.kind === ActionKind.Advance
        || option.kind === ActionKind.Confirm)?.select();
}

let endingTurn: { player: Player; turnNumber: number } | undefined;

export function canRequestEndTurn() {
    return humanHasDecision() && game.decisionPlayer === game.currentTurnPlayer()
        && !game.hasPendingPlayerInput
        && !CombatManager.declaredAnyAttackers && CombatManager.attackingCreatures.size === 0
        && CombatManager.blockingCreatures.size === 0
        && (!game.declarationPlayer || actionMenu()?.options.some(option => option.kind === ActionKind.Confirm));
}

export function requestEndTurn() {
    if (!canRequestEndTurn()) return;
    endingTurn = { player: game.currentTurnPlayer(), turnNumber: game.turnNumber };
    advanceGame();
}

export function continueEndTurn() {
    if (!endingTurn) return;
    if (game.isOver || game.turnNumber !== endingTurn.turnNumber || game.currentTurnPlayer() !== endingTurn.player) {
        endingTurn = undefined;
        return;
    }
    if (game.decisionPlayer !== endingTurn.player || game.hasPendingPlayerInput) return;
    // Leave an attack declaration the player has started editing for them to confirm.
    if (game.declarationPlayer && actionMenu()?.options.some(option => option.kind === ActionKind.Withdraw)) return;
    advanceGame();
}
