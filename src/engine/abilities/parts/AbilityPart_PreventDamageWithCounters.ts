import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type CounterKind,CounterOperation } from "@engine/Counters";
import { DamagePreventionKind } from "@engine/effects/DamagePrevention";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_ChangeCounters } from "@engine/events/GameEvent_ChangeCounters";
import gameEventManager from "@engine/events/GameEventManager";
import { Permanent } from "@engine/GameObject";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_PreventDamageWithCounters extends AbilityPart_ContinuousEffect {
    kind: CounterKind;

    protected getContinuousEffect(): ContinuousEffect | undefined {
        const { source } = this.ability;
        if (!(source instanceof Permanent)) return;
        return { kind: ContinuousEffectKind.DamageEffect, rule: {
            kind: DamagePreventionKind.PerPoint, recipient: source,
            label: `Remove a ${this.kind} counter`,
            capacity: () => source.counters.get(this.kind) ?? 0,
            onApplied: amount => gameEventManager.performImmediate(new GameEvent_ChangeCounters(source, this.kind, CounterOperation.Remove, amount)),
        } };
    }
}
