import { game } from "@engine/Game";
import type { Ability } from "../../Ability";
import { AbilityPart } from "../AbilityPart";

export abstract class AbilityPart_Trigger extends AbilityPart {
    outSignal = "default";

    onTrigger(inputs: Ability["slate"] = {}) {
        // 113.8: The owner controls the trigger when its source has no controller.
        const { source } = this.ability;
        const controller = source.controller ?? source.owner;
        // 603.3: Capture the trigger now and put it on the stack after state-based actions.
        game.stack.abilityTriggered(controller, this.ability, this.outSignal, inputs);
    }
}
