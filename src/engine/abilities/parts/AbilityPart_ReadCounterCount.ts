import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { CounterKind } from "@engine/Counters";
import { CardObject } from "@engine/GameObject";
import Player from "@engine/Player";
import { AbilityPart_SlateValue } from "./AbilityPart_SlateValue";

@RegisterAbilityPart
export class AbilityPart_ReadCounterCount extends AbilityPart_SlateValue {
    holder: GrammarKey;
    kind: CounterKind;

    protected values() {
        const holder = resolveAbilityGrammar(this.holder, this.ability);
        // CR 608.2h: A moved object can still supply its last known counter count.
        return holder instanceof CardObject || holder instanceof Player ? [holder.counters.get(this.kind) ?? 0] : [];
    }
}
