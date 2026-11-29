import { RegisterAbilityPart } from "@engine/abilities/registry";
import { isDuringSteps } from "@engine/abilities/StepTiming";
import type { StepIndex } from "@engine/Step";
import { AbilityPart } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_CastDuringSteps extends AbilityPart {
    steps: (keyof typeof StepIndex)[];
    opponentsTurnOnly = false;

    canCast(): boolean {
        return isDuringSteps(this.steps, this.ability.source.owner, this.opponentsTurnOnly);
    }
}
