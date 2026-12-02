import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckManaCost,ManaCostAction } from "@engine/events/GameEvent_CheckManaCost";
import type { CardPredicate } from "~/defs";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_ReduceSpellCost extends AbilityPart_ContinuousEffect {
    predicate: CardPredicate;
    generic: number;

    protected getContinuousEffect(): ContinuousEffect {
        // CR 601.2f: Apply reductions after increases. Multiple reductions may exceed the generic cost.
        return { kind: ContinuousEffectKind.EventCheck, check: ({ events }) => {
            for (const event of events) {
                if (event instanceof GameEvent_CheckManaCost && event.action === ManaCostAction.CastSpell
                    && (event.source.controller ?? event.source.owner) === this.ability.source.controller
                    && matchesCardPredicate(event.source, this.predicate))
                    event.genericReduction += this.generic;
            }
        } };
    }
}
