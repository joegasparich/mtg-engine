import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { CounterKind } from "@engine/Counters";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckCounterLimit } from "@engine/events/GameEvent_ChangeCounters";
import gameEventManager from "@engine/events/GameEventManager";
import type { Permanent } from "@engine/GameObject";
import type { FinishEntryReplacement } from "./AbilityPart";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_MaximumCounters extends AbilityPart_ContinuousEffect {
    kind: CounterKind;
    maximum: number;

    replaceEntry(_entering: Permanent, resume: FinishEntryReplacement) {
        // CR 122.6: The cap also applies to counters placed on this permanent as it enters.
        resume(() => {
            const end = gameEventManager.effects.startContinuous(this.ability, this.getContinuousEffect());
            gameEventManager.afterSimultaneousChanges(end);
        });
    }

    protected getContinuousEffect(): ContinuousEffect {
        return { kind: ContinuousEffectKind.EventCheck, check: ({ events }) => {
            for (const event of events)
                if (event instanceof GameEvent_CheckCounterLimit && event.holder === this.ability.source && event.kind === this.kind)
                    event.limit = Math.min(event.limit, this.maximum);
        } };
    }
}
