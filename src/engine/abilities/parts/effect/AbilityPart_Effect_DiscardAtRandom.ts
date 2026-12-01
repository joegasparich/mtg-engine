import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { DiscardCause,GameEvent_DiscardCard } from "@engine/events/GameEvent_ChangeCardZone";
import Player from "@engine/Player";
import { shuffleArray } from "@utility/arrayUtility";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_DiscardAtRandom extends AbilityPart_Effect {
    player: GrammarKey;
    count: number | GrammarKey = 1;

    perform(effect: OneShotEffect) {
        const player = resolveAbilityGrammar(this.player, this.ability);
        const count = typeof this.count === "number" ? this.count : resolveAbilityGrammar(this.count, this.ability);
        if (!(player instanceof Player) || typeof count !== "number" || !Number.isSafeInteger(count) || count <= 0 || !player.hand.objects.length)
            return;

        // CR 701.9b, 609.3: Choose distinct cards at random from the hand as it exists at resolution.
        const cards = [...player.hand.objects];
        if (count < cards.length)
            shuffleArray(cards);
        effect.performSimultaneous(cards.slice(0, count).map(card => new GameEvent_DiscardCard(player, card, DiscardCause.Effect)));
    }
}
