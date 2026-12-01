import { game } from "@engine/Game";
import type Player from "@engine/Player";
import { StepIndex } from "@engine/Step";

export enum TurnRestriction {
    Yours = "Yours",
    Opponents = "Opponents",
}

export function isDuringSteps(steps: readonly (keyof typeof StepIndex)[] | undefined, player: Player, turn?: TurnRestriction) {
    const activePlayer = game.currentTurnPlayer();
    if (turn === TurnRestriction.Yours && player !== activePlayer) return false;
    if (turn === TurnRestriction.Opponents && (!activePlayer || player === activePlayer)) return false;
    return steps === undefined || steps.some(step => StepIndex[step] === game.currentStepIndex);
}
