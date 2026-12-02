import type { GrammarKey } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckTarget,TargetingSource } from "@engine/events/GameEvent_CardInteractionChecks";
import type { CardPredicate } from "~/defs";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_PreventTargeting extends AbilityPart_RuleEffect {
    recipient: GrammarKey;
    sourcePredicate: CardPredicate;
    abilityOnly = false;

    protected rule(): ContinuousEffect {
        const recipient = this.reference(this.recipient);
        return { kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => event instanceof GameEvent_CheckTarget
                && event.target === recipient() && (!this.abilityOnly || event.sourceKind === TargetingSource.Ability)
                && matchesCardPredicate(event.source, this.sourcePredicate)),
        };
    }
}
