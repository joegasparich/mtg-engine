import { type CounterKind,CounterOperation } from "@engine/Counters";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_ChangeCounters } from "@engine/events/GameEvent_ChangeCounters";
import type { CardObject } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";

export function counterRemovalCost(source: CardObject, kind: CounterKind, amount: number, effect?: OneShotEffect) {
    // CR 118.3: The full removal cost must be available on the same permanent.
    if (!(source.zone instanceof Battlefield) || !Number.isSafeInteger(amount) || amount <= 0
        || (source.counters.get(kind) ?? 0) < amount) return;
    const payment = new GameEvent_ChangeCounters(source, kind, CounterOperation.Remove, amount);
    payment.effect = effect;
    return payment;
}
