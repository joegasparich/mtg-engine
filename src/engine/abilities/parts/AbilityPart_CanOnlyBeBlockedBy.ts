import type { GrammarKey } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_DeclareBlocker } from "@engine/events/GameEvent_CardInteractionChecks";
import type { CardPredicate } from "~/defs";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_CanOnlyBeBlockedBy extends AbilityPart_RuleEffect {
    attacker: GrammarKey = "THIS";
    blocker: CardPredicate = { anyOf: [] };

    protected rule(): ContinuousEffect {
        const attacker = this.reference(this.attacker);
        // CR 509.1b: Only new declarations must obey the restriction.
        return { kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => event instanceof GameEvent_DeclareBlocker
                && event.attacker === attacker()
                && !matchesCardPredicate(event.blocker, this.blocker)),
        };
    }
}
