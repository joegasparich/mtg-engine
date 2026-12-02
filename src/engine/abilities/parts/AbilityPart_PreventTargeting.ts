import type { GrammarKey } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckTarget,TargetingSource } from "@engine/events/GameEvent_CardInteractionChecks";
import type { CardPredicate } from "~/defs";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

function requiresSubtype(predicate: CardPredicate | undefined, subtype: string): boolean {
    return predicate?.cardSubtype === subtype || !!predicate?.anyOf?.length
        && predicate.anyOf.every(option => requiresSubtype(option, subtype));
}

@RegisterAbilityPart
export class AbilityPart_PreventTargeting extends AbilityPart_RuleEffect {
    recipient: GrammarKey;
    sourcePredicate?: CardPredicate;
    abilityOnly = false;
    spellOnly = false;
    onlyTargetsSubtype?: string;

    protected rule(): ContinuousEffect {
        const recipient = this.reference(this.recipient);
        return { kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => event instanceof GameEvent_CheckTarget
                && event.target === recipient() && (!this.abilityOnly || event.sourceKind === TargetingSource.Ability)
                && (!this.spellOnly || event.sourceKind === TargetingSource.Spell)
                && (!this.onlyTargetsSubtype || requiresSubtype(event.targetPredicate, this.onlyTargetsSubtype))
                && matchesCardPredicate(event.source, this.sourcePredicate)),
        };
    }
}
