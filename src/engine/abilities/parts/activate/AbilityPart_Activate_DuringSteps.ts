import { RegisterAbilityPart } from "@engine/abilities/registry";
import { isDuringSteps } from "@engine/abilities/StepTiming";
import type { StepIndex } from "@engine/Step";
import { AbilityPart_Activate } from "./AbilityPart_Activate";

@RegisterAbilityPart
export class AbilityPart_Activate_DuringSteps extends AbilityPart_Activate {
    steps: (keyof typeof StepIndex)[];
    opponentsTurnOnly = false;

    canActivate() {
        return isDuringSteps(this.steps, this.ability.activator, this.opponentsTurnOnly);
    }
}
