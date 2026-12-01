import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckBlockLimit } from "@engine/events/GameEvent_CardInteractionChecks";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

export enum AdditionalBlockCount {
    Any = "Any",
}

@RegisterAbilityPart
export class AbilityPart_BlockAdditionalCreatures extends AbilityPart_ContinuousEffect {
    count: number | AdditionalBlockCount;

    protected getContinuousEffect(): ContinuousEffect {
        return {
            kind: ContinuousEffectKind.EventCheck,
            check: ({ events }) => {
                for (const event of events) {
                    // CR 509.1a, 113.2c: Each permission adds to the number this creature can block.
                    if (event instanceof GameEvent_CheckBlockLimit && event.blocker === this.ability.source)
                        event.maxAttackers += this.count === AdditionalBlockCount.Any ? Infinity : this.count;
                }
            },
        };
    }
}
