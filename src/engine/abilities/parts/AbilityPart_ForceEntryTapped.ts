import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_EnterUntapped } from "@engine/events/GameEvent_CardInteractionChecks";
import type { CardPredicate } from "~/defs";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_ForceEntryTapped extends AbilityPart_ContinuousEffect {
    opponentsOf?: GrammarKey;
    predicate?: CardPredicate;

    protected getContinuousEffect(): ContinuousEffect {
        return { kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => event instanceof GameEvent_EnterUntapped
                && (!this.opponentsOf || event.permanent.controller !== resolveAbilityGrammar(this.opponentsOf, this.ability))
                && matchesCardPredicate(event.permanent, this.predicate)),
        };
    }
}
