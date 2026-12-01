import { createDelayedAbility } from "@engine/abilities/createDelayedAbility";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { AbilityDef } from "~/defs";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_CreateDelayedAbility extends AbilityPart_Effect {
    delayedAbility: AbilityDef;
    recurring = false;
    passValues?: readonly string[];

    perform() {
        createDelayedAbility(this.ability, this.delayedAbility, this.passValues, this.recurring);
    }
}
