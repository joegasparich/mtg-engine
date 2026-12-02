import type { GrammarKey } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import type { CardPredicate } from "~/defs";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { DamagePreventionKind } from "@engine/effects/DamagePrevention";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import type { DamageKind } from "@engine/events/GameEvent_DealDamage";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_PreventAllDamage extends AbilityPart_RuleEffect {
    damageKind?: DamageKind;
    source?: GrammarKey;
    sourcePredicate?: CardPredicate;
    recipientsFrom?: GrammarKey;

    protected rule(): ContinuousEffect {
        const source = this.source && this.reference(this.source);
        const chosenRecipients = this.recipientsFrom && !this.continuous
            ? [...this.ability.readSlateValues(this.recipientsFrom)] : undefined;
        return {
            kind: ContinuousEffectKind.DamageEffect,
            rule: {
                kind: DamagePreventionKind.EveryHit,
                matches: hit => (this.damageKind === undefined || hit.damageKind === this.damageKind)
                    && (!source || source() === hit.source)
                    && (!this.sourcePredicate || matchesCardPredicate(hit.source, this.sourcePredicate))
                    && (!this.recipientsFrom || (chosenRecipients ?? this.ability.readSlateValues(this.recipientsFrom)).includes(hit.recipient)),
            },
        };
    }
}
