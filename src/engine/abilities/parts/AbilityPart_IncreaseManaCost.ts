import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckManaCost,type ManaCostAction } from "@engine/events/GameEvent_CheckManaCost";
import { ManaColour } from "@engine/mana";
import type { CardPredicate } from "~/defs";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_IncreaseManaCost extends AbilityPart_ContinuousEffect {
    action: ManaCostAction;
    predicate: CardPredicate;
    generic: number;

    protected getContinuousEffect(): ContinuousEffect {
        return {
            kind: ContinuousEffectKind.EventCheck,
            check: ({ events }) => {
                for (const event of events) {
                    if (event instanceof GameEvent_CheckManaCost && event.action === this.action
                        && matchesCardPredicate(event.source, this.predicate))
                        event.cost[ManaColour.Generic] += this.generic;
                }
            },
        };
    }
}
