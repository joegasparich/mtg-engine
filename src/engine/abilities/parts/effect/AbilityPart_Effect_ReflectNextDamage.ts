import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { DamageReplacementKind } from "@engine/effects/DamagePrevention";
import { ContinuousEffectKind,type OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_DealDamage } from "@engine/events/GameEvent_DealDamage";
import gameEventManager from "@engine/events/GameEventManager";
import { CardObject } from "@engine/GameObject";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_ReflectNextDamage extends AbilityPart_Effect {
    sourceFrom: GrammarKey;

    perform(effect: OneShotEffect) {
        const { ability } = this;
        const recipient = ability.controller ?? ability.source.controller;
        const source = resolveAbilityGrammar(this.sourceFrom, ability);
        if (!recipient || !(source instanceof CardObject)) return;
        gameEventManager.startContinuousUntilEndOfTurn(ability, {
            kind: ContinuousEffectKind.DamageEffect,
            rule: {
                kind: DamageReplacementKind.AdditionalHit, source, recipient, references: [ability.source],
                createHit: hit => {
                    const reflected = new GameEvent_DealDamage(ability.source, hit.source.controller ?? hit.source.owner, hit.amount);
                    reflected.effect = effect;
                    return reflected;
                },
            },
        });
    }
}
