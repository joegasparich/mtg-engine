import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckCardRevealed } from "@engine/events/GameEvent_CheckCardRevealed";
import { ZoneKind } from "@engine/Zone";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_RevealZoneCards extends AbilityPart_ContinuousEffect {
    zone: ZoneKind.Hand | ZoneKind.Library;
    topOnly = false;

    protected getContinuousEffect(): ContinuousEffect {
        // CR 401.2 and 402.3: An effect can make specified cards in hidden zones public.
        return { kind: ContinuousEffectKind.EventCheck, check: ({ events }) => {
            for (const event of events) {
                if (event instanceof GameEvent_CheckCardRevealed && event.zone === this.zone
                    && (!this.topOnly || event.card.owner.library.getTopCard() === event.card))
                    event.revealed = true;
            }
        } };
    }
}
