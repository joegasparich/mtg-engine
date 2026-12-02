import type { GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckManaCost,ManaCostAction } from "@engine/events/GameEvent_CheckManaCost";
import { ManaColour,ManaUtility } from "@engine/mana";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_ReduceActivationManaCost extends AbilityPart_RuleEffect {
    recipient: GrammarKey;
    generic: number;
    minimum = 0;

    protected rule(): ContinuousEffect {
        const recipient = this.reference(this.recipient);
        return { kind: ContinuousEffectKind.EventCheck,
            check: ({ events }) => {
                for (const event of events) {
                    if (!(event instanceof GameEvent_CheckManaCost) || event.action !== ManaCostAction.ActivateAbility
                        || event.source !== recipient()) continue;
                    // CR 118.7a: Reduce only generic mana without raising an activation's original cost.
                    const available = Math.max(0, ManaUtility.getManaValue(event.cost) - this.minimum);
                    event.cost[ManaColour.Generic] -= Math.min(this.generic, available, event.cost[ManaColour.Generic]);
                }
            },
        };
    }
}
