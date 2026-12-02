import { RegisterAbilityPart } from "@engine/abilities/registry";
import { Permanent } from "@engine/GameObject";
import { AbilityPart_Activate } from "./AbilityPart_Activate";

@RegisterAbilityPart
export class AbilityPart_Activate_ControlledSinceTurnStart extends AbilityPart_Activate {
    canActivate() {
        const { source } = this.ability;
        return source instanceof Permanent && source.controlledSinceTurnStart;
    }
}
