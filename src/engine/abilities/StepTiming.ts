import { game } from "@engine/Game";
import type Player from "@engine/Player";
import { StepIndex } from "@engine/Step";

export function isDuringSteps(steps: readonly (keyof typeof StepIndex)[], player: Player, opponentsTurnOnly: boolean) {
    return (!opponentsTurnOnly || game.currentTurnPlayer() !== player)
        && steps.some(step => StepIndex[step] === game.currentStepIndex);
}
