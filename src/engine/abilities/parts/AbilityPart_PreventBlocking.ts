import type { GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_DeclareBlocker } from "@engine/events/GameEvent_CardInteractionChecks";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_PreventBlocking extends AbilityPart_RuleEffect {
    blocker: GrammarKey;

    protected rule(): ContinuousEffect {
        const blocker = this.reference(this.blocker);
        // CR 509.1b: A blocking restriction applies when blockers are declared.
        return {
            kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => event instanceof GameEvent_DeclareBlocker && event.blocker === blocker()),
        };
    }
}
