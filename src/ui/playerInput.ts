import { boardCombat,boardEvents,boardGame,onlineBoardSource } from "./boardSource";
import type Player from "@engine/Player";
import Game,{ game } from "@engine/Game";
import { ActionKind,DecisionKind } from "@engine/PlayerDecision";

const humanPlayers = new WeakMap<Game, Player | null>();

export function setHumanPlayer(player: Player | null) {
    humanPlayers.set(game, player);
    revision = -1;
}

export function viewingPlayer() {
    return onlineBoardSource ? onlineBoardSource.viewer() : humanPlayers.has(game) ? humanPlayers.get(game) : game?.decisionPlayer;
}

export function humanHasDecision() {
    return boardGame()?.hasDecisionFor(viewingPlayer()) ?? false;
}

function readActionMenu() {
    const decision = boardGame().currentDecision(viewingPlayer());
    if (decision?.kind !== DecisionKind.Actions) return;
    const { chooser, id } = decision;
    return {
        sources: new Set(decision.options.map(option => option.source)),
        options: decision.options.map((option, index) => ({ ...option, select: () => boardGame().submitDecision(chooser, id, index) })),
        bands: decision.bandCandidates && {
            canSubmit: (bands: number[][]) => boardGame().canSubmitDecision(chooser, id, { bands }),
            submit: (bands: number[][]) => boardGame().submitDecision(chooser, id, { bands }),
        },
    };
}

// All card views share the same menu for a frame, including the set used for highlighting.
let cached: ReturnType<typeof readActionMenu>;
let revision = -1;
export function actionMenu() {
    if (!humanHasDecision() || boardGame().hasPendingPlayerInput) return;
    if (revision !== boardEvents().revision) {
        cached = readActionMenu();
        revision = boardEvents().revision;
    }
    return cached;
}

export function advanceGame() {
    actionMenu()?.options.find(option => option.kind === ActionKind.Pass || option.kind === ActionKind.Advance
        || option.kind === ActionKind.Confirm)?.select();
}

let endingTurn: { player: Player; turnNumber: number } | undefined;

export function canRequestEndTurn() {
    return humanHasDecision() && boardGame().decisionPlayer === boardGame().currentTurnPlayer()
        && !boardGame().hasPendingPlayerInput
        && !boardCombat().declaredAnyAttackers && boardCombat().attackingCreatures.size === 0
        && boardCombat().blockingCreatures.size === 0
        && (!boardGame().declarationPlayer || actionMenu()?.options.some(option => option.kind === ActionKind.Confirm));
}

export function requestEndTurn() {
    if (!canRequestEndTurn()) return;
    endingTurn = { player: boardGame().currentTurnPlayer(), turnNumber: boardGame().turnNumber };
    advanceGame();
}

export function continueEndTurn() {
    if (!endingTurn) return;
    if (boardGame().isOver || boardGame().turnNumber !== endingTurn.turnNumber || boardGame().currentTurnPlayer() !== endingTurn.player) {
        endingTurn = undefined;
        return;
    }
    if (boardGame().decisionPlayer !== endingTurn.player || boardGame().hasPendingPlayerInput) return;
    // Leave an attack declaration the player has started editing for them to confirm.
    if (boardGame().declarationPlayer && actionMenu()?.options.some(option => option.kind === ActionKind.Withdraw)) return;
    advanceGame();
}
