import { makeAbility,withPassedValues } from "@engine/abilities";
import type { Ability } from "@engine/abilities/Ability";
import { AbilityPart_EventTrigger } from "@engine/abilities/parts/trigger/AbilityPart_EventTrigger";
import { AbilityPart_Trigger } from "@engine/abilities/parts/trigger/AbilityPart_Trigger";
import type { AbilityDef } from "~/defs";

export function createDelayedAbility(creator: Ability, definition: AbilityDef, passValues?: readonly string[], recurring = false) {
    // 603.7a,d–e: Capture the source and controller as the creating spell or ability resolves.
    const { source, wordReplacements } = creator;
    const controller = creator.controller ?? source.controller ?? source.owner;
    const delayed = makeAbility(withPassedValues(definition, creator, passValues), source);
    delayed.wordSource = () => wordReplacements;
    delayed.slate.CONTROLLER = [controller];

    const triggers = delayed.parts.filter(part => part instanceof AbilityPart_Trigger);
    if (triggers.length !== 1 || !(triggers[0] instanceof AbilityPart_EventTrigger))
        throw new Error("A delayed ability requires one event trigger");

    // The game event subscription outlives the source and is discarded on game reset.
    return triggers[0].listen(controller, recurring);
}
