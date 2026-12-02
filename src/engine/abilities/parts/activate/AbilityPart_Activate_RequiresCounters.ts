import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { CounterKind } from "@engine/Counters";
import { AbilityPart_Activate } from "./AbilityPart_Activate";

@RegisterAbilityPart
export class AbilityPart_Activate_RequiresCounters extends AbilityPart_Activate {
    kind: CounterKind;
    minimum: number;

    override canActivate() {
        return (this.ability.source.counters.get(this.kind) ?? 0) >= this.minimum;
    }
}
