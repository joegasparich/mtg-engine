import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { type AbilityAmount,resolveAbilityAmount } from "@engine/abilities/AbilityAmount";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import Player from "@engine/Player";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_Mill extends AbilityPart_Effect {
    player: GrammarKey;
    count: AbilityAmount;

    perform(effect: OneShotEffect) {
        const player = resolveAbilityGrammar(this.player, this.ability);
        const count = resolveAbilityAmount(this.count, this.ability);
        if (!(player instanceof Player) || !Number.isSafeInteger(count) || count <= 0) return;

        // CR 701.13b: Mill as many as possible when the library has fewer cards than requested.
        const cards = player.library.getTopXCards(count);
        if (cards.length)
            effect.performSimultaneous(cards.map(card => new GameEvent_ChangeCardZone(card, card.owner.graveyard)));
    }
}
