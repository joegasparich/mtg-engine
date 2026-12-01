import { RegisterAbilityPart } from "@engine/abilities/registry";
import { DamagePreventionKind } from "@engine/effects/DamagePrevention";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import type { DamageKind } from "@engine/events/GameEvent_DealDamage";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_PreventAllDamage extends AbilityPart_RuleEffect {
    damageKind?: DamageKind;

    protected rule(): ContinuousEffect {
        return {
            kind: ContinuousEffectKind.DamageEffect,
            rule: {
                kind: DamagePreventionKind.EveryHit,
                matches: hit => this.damageKind === undefined || hit.damageKind === this.damageKind,
            },
        };
    }
}
