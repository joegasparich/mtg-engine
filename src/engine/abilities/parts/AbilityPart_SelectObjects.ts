import type { GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ObjectSelection,selectObjects } from "@engine/abilities/ZoneSelection";
import type { CardPredicate } from "~/defs";
import { ZoneKind } from "@engine/Zone";
import { AbilityPart_SlateValue } from "./AbilityPart_SlateValue";

@RegisterAbilityPart
export class AbilityPart_SelectObjects extends AbilityPart_SlateValue implements ObjectSelection {
    target?: GrammarKey;
    zone?: ObjectSelection["zone"];
    zoneOf?: GrammarKey;
    controlledBy?: ObjectSelection["controlledBy"];
    predicate?: CardPredicate;
    excludeSource?: boolean;
    protected readonly activeZone = ZoneKind.Battlefield;

    protected values() {
        return selectObjects(this.ability, this);
    }
}
