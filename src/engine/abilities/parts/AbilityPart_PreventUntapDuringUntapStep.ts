import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import type { CounterKind } from "@engine/Counters";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_UntapCard } from "@engine/events/GameEvent_UntapCard";
import { game } from "@engine/Game";
import { CardObject } from "@engine/GameObject";
import { StepIndex } from "@engine/Step";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_PreventUntapDuringUntapStep extends AbilityPart_RuleEffect {
    permanentsFrom: string;
    counterRequirement?: { holder: GrammarKey; kind: CounterKind };
    player?: GrammarKey;

    protected rule(): ContinuousEffect {
        // 502.3: Effects can keep individual permanents tapped during their controller's untap step.
        return {
            kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => event instanceof GameEvent_UntapCard
                && game.currentStepIndex === StepIndex.Untap && event.permanent.controller === game.currentTurnPlayer()
                && (!this.player || event.permanent.controller === resolveAbilityGrammar(this.player, this.ability))
                && this.hasRequiredCounter()
                && getObjectsFromSlateInZones(this.ability, this.permanentsFrom, Battlefield).includes(event.permanent)),
        };
    }

    private hasRequiredCounter() {
        if (!this.counterRequirement) return true;
        const holder = resolveAbilityGrammar(this.counterRequirement.holder, this.ability);
        return holder instanceof CardObject && (holder.counters.get(this.counterRequirement.kind) ?? 0) > 0;
    }
}
