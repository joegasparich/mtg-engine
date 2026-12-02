import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { DamageReplacementKind } from "@engine/effects/DamagePrevention";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { Spell } from "@engine/GameObject";
import { CardType } from "~/defs";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_LimitSpellDamage extends AbilityPart_ContinuousEffect {
    recipient: GrammarKey;
    minimum: number;
    amount: number;

    protected getContinuousEffect(): ContinuousEffect {
        // CR 614.1a, 614.5: This changes the damage event without preventing it.
        return { kind: ContinuousEffectKind.DamageEffect, rule: {
            kind: DamageReplacementKind.ChangeAmount,
            replaceAmount: hit => hit.recipient === resolveAbilityGrammar(this.recipient, this.ability) && hit.amount >= this.minimum
                && hit.source instanceof Spell && (hit.source.hasType(CardType.Instant) || hit.source.hasType(CardType.Sorcery))
                ? this.amount : undefined,
        } };
    }
}
