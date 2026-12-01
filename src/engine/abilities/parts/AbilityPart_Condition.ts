import type { GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ObjectSelection,selectObjects } from "@engine/abilities/ZoneSelection";
import type { CardPredicate } from "~/defs";
import { AbilityPart } from "./AbilityPart";

@RegisterAbilityPart
export class AbilityPart_Condition extends AbilityPart implements ObjectSelection {
    target?: GrammarKey;
    zone?: ObjectSelection["zone"];
    zoneOf?: GrammarKey;
    controlledBy?: ObjectSelection["controlledBy"];
    predicate?: CardPredicate;
    excludeSource?: boolean;
    none = false;

    meetsCondition(): boolean {
        const count = selectObjects(this.ability, this).length;
        return this.none ? count === 0 : count > 0;
    }
}
