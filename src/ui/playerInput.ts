import gameEventManager from "@engine/events/GameEventManager";
import type Player from "@engine/Player";
import Game,{ game } from "@engine/Game";
import { ActionKind,DecisionKind } from "@engine/PlayerDecision";

const humanPlayers = new WeakMap<Game, Player>();

export function setHumanPlayer(player: Player) {
    humanPlayers.set(game, player);
    revision = -1;
}

export function viewingPlayer() { return humanPlayers.get(game) ?? game?.decisionPlayer; }

export function humanHasDecision() {
    return !!game?.decisionPlayer && viewingPlayer() === game.decisionPlayer;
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
