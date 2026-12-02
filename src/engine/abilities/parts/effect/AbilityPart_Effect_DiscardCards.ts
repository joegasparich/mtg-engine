import type { GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { DiscardCause,GameEvent_DiscardCard } from "@engine/events/GameEvent_ChangeCardZone";
import { Hand } from "@engine/Zone";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_DiscardCards extends AbilityPart_Effect {
    cardsFrom: GrammarKey;
    saveAs?: GrammarKey;
    outSignal?: string;

    perform(effect: OneShotEffect) {
        const cards = new Set(getObjectsFromSlateInZones(this.ability, this.cardsFrom, Hand));
        // CR 701.9a, 608.2f: Discard all selected cards from their owners' hands simultaneously.
        const discards = Array.from(cards, card => new GameEvent_DiscardCard(card.owner, card, DiscardCause.Effect));
        if (discards.length) effect.performSimultaneous(discards);
        if (this.saveAs || this.outSignal) effect.continueResolution(() => {
            if (this.saveAs) this.ability.slate[this.saveAs] = discards.filter(event => event.newObject).map(event => event.cardObject);
            if (this.outSignal) this.ability.fireSignal(this.outSignal);
        });
    }
}
