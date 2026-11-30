import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_DeclareBlocker } from "@engine/events/GameEvent_CardInteractionChecks";
import type { CardPredicate } from "~/defs";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_CanOnlyBlock extends AbilityPart_ContinuousEffect {
    attacker: CardPredicate;

    protected getContinuousEffect(): ContinuousEffect {
        // 509.1b: Evaluate restrictions against the attacker as blockers are declared.
        return {
            kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => event instanceof GameEvent_DeclareBlocker
                && event.blocker === this.ability.source && !matchesCardPredicate(event.attacker, this.attacker)),
        };
    }
}
