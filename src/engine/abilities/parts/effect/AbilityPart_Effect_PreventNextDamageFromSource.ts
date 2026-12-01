import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { DamagePreventionKind } from "@engine/effects/DamagePrevention";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import type { DamageKind } from "@engine/events/GameEvent_DealDamage";
import gameEventManager from "@engine/events/GameEventManager";
import { CardObject } from "@engine/GameObject";
import type { CardPredicate } from "~/defs";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_PreventNextDamageFromSource extends AbilityPart_Effect {
    source: GrammarKey;
    predicate?: CardPredicate;
    damageKind?: DamageKind;
    allBut?: number;
    onPrevented?: { saveAs: string; outSignal: string };

    perform() {
        const { ability, predicate, damageKind, allBut, onPrevented } = this;
        const recipient = ability.controller ?? ability.source.controller;
        const source = resolveAbilityGrammar(this.source, ability);
        if (!recipient || !(source instanceof CardObject))
            return;

        // 615.8–9: Shield the next hit this turn, rechecking any required source quality.
        gameEventManager.startContinuousUntilEndOfTurn(ability, {
            kind: ContinuousEffectKind.DamageEffect,
            rule: {
                kind: DamagePreventionKind.NextHit, recipient, source, allBut,
                matches: hit => (!damageKind || hit.damageKind === damageKind) && matchesCardPredicate(hit.source, this.predicate),
                equivalenceKey: JSON.stringify([predicate, damageKind]),
                onPrevented: onPrevented && (amount => {
                    ability.slate[onPrevented.saveAs] = [amount];
                    ability.fireSignal(onPrevented.outSignal);
                }),
            },
        });
    }
}
