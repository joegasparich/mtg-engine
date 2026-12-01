import type { GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckRequiredAttack } from "@engine/events/GameEvent_CardInteractionChecks";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_RequireAttack extends AbilityPart_RuleEffect {
    subject: GrammarKey;

    protected rule(): ContinuousEffect {
        const subject = this.reference(this.subject);
        // 611.2c: This changes the rules of combat, so check control when attackers are declared.
        return {
            kind: ContinuousEffectKind.EventCheck,
            check: ({ events }) => {
                for (const event of events) {
                    if (event instanceof GameEvent_CheckRequiredAttack
                        && (event.attacker === subject() || event.attacker.controller === subject()))
                        event.required = true;
                }
            },
        };
    }
}
