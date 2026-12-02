import type { GrammarKey } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckRequiredBlock } from "@engine/events/GameEvent_CardInteractionChecks";
import type { CardPredicate } from "~/defs";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_RequireBlock extends AbilityPart_RuleEffect {
    attacker?: GrammarKey;
    blocker?: GrammarKey;
    blockerPredicate?: CardPredicate;

    protected rule(): ContinuousEffect {
        const attacker = this.attacker && this.reference(this.attacker);
        const blocker = this.blocker && this.reference(this.blocker);
        return {
            kind: ContinuousEffectKind.EventCheck,
            check: ({ events }) => {
                for (const event of events) {
                    if (event instanceof GameEvent_CheckRequiredBlock
                        && (!attacker || event.attacker === attacker()) && (!blocker || event.blocker === blocker())
                        && matchesCardPredicate(event.blocker, this.blockerPredicate))
                        event.requirements++;
                }
            },
        };
    }
}
