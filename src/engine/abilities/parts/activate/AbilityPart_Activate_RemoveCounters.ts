import { counterRemovalCost } from "@engine/abilities/CounterRemovalCost";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { CounterKind } from "@engine/Counters";
import gameEventManager from "@engine/events/GameEventManager";
import { AbilityPart_Activate } from "./AbilityPart_Activate";

@RegisterAbilityPart
export class AbilityPart_Activate_RemoveCounters extends AbilityPart_Activate {
    kind: CounterKind;
    amount = 1;

    canActivate() {
        const event = counterRemovalCost(this.ability.source, this.kind, this.amount);
        return !!event && gameEventManager.checkEvent(event);
    }

    payCost() {
        const event = counterRemovalCost(this.ability.source, this.kind, this.amount);
        return !!event && gameEventManager.performImmediate(event);
    }
}
