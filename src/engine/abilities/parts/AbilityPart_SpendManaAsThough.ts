import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckManaSpending } from "@engine/events/GameEvent_CheckManaSpending";
import { ManaColour } from "@engine/mana";
import type { CardColour } from "~/defs";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_SpendManaAsThough extends AbilityPart_ContinuousEffect {
    fromColour: CardColour;
    asColour: CardColour;

    protected getContinuousEffect(): ContinuousEffect {
        return { kind: ContinuousEffectKind.EventCheck, check: ({ events }) => {
            for (const event of events)
                if (event instanceof GameEvent_CheckManaSpending && event.player === this.ability.source.controller)
                    event.spending.allow(ManaColour[this.fromColour], ManaColour[this.asColour]);
        } };
    }
}
