import type { GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_RevealCard } from "@engine/events/GameEvent_RevealCard";
import { CardObject } from "@engine/GameObject";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_RevealCards extends AbilityPart_Effect {
    cardsFrom: GrammarKey;
    outSignal?: string;

    perform(effect: OneShotEffect) {
        const cards = this.ability.readSlateValues(this.cardsFrom).filter(card => card instanceof CardObject);
        if (cards.length)
            effect.performSimultaneous([...new Set(cards)].map(card => new GameEvent_RevealCard(card)));
        if (this.outSignal) effect.continueResolution(() => this.ability.fireSignal(this.outSignal));
    }
}
