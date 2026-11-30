import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type CounterKind,CounterOperation } from "@engine/Counters";
import { GameEvent_ChangeCounters } from "@engine/events/GameEvent_ChangeCounters";
import gameEventManager from "@engine/events/GameEventManager";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_Activate } from "./AbilityPart_Activate";

@RegisterAbilityPart
export class AbilityPart_Activate_RemoveCounters extends AbilityPart_Activate {
    kind: CounterKind;
    amount = 1;

    private payment() {
        const { source } = this.ability;
        // 118.3: A removal cost must be payable in full before activating.
        if (source.zone instanceof Battlefield && Number.isSafeInteger(this.amount) && this.amount > 0
            && (source.counters.get(this.kind) ?? 0) >= this.amount)
            return new GameEvent_ChangeCounters(source, this.kind, CounterOperation.Remove, this.amount);
    }

    canActivate() {
        const event = this.payment();
        return !!event && gameEventManager.checkEvent(event);
    }

    payCost() {
        const event = this.payment();
        return !!event && gameEventManager.performImmediate(event);
    }
}
