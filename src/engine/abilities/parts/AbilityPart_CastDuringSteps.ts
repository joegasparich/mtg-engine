import { RegisterAbilityPart } from "@engine/abilities/registry";
import { isDuringSteps,type TurnRestriction } from "@engine/abilities/StepTiming";
import type { StepIndex } from "@engine/Step";
import { AbilityPart } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_CastDuringSteps extends AbilityPart {
    steps: (keyof typeof StepIndex)[];
    turn?: TurnRestriction;

    canCast(): boolean {
        return isDuringSteps(this.steps, this.ability.source.owner, this.turn);
    }
}
