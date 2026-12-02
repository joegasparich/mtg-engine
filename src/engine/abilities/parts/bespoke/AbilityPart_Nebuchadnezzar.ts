import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { type AbilityAmount,resolveAbilityAmount } from "@engine/abilities/AbilityAmount";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { DiscardCause,GameEvent_DiscardCard } from "@engine/events/GameEvent_ChangeCardZone";
import { GameEvent_RevealCard } from "@engine/events/GameEvent_RevealCard";
import Player from "@engine/Player";
import { shuffleArray } from "@utility/arrayUtility";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Nebuchadnezzar extends AbilityPart_Effect {
    player: GrammarKey;
    cardName: GrammarKey;
    amount: AbilityAmount;

    perform(effect: OneShotEffect) {
        const player = resolveAbilityGrammar(this.player, this.ability);
        const name = resolveAbilityGrammar(this.cardName, this.ability);
        const count = resolveAbilityAmount(this.amount, this.ability);
        if (!(player instanceof Player) || typeof name !== "string" || !count) return;

        // CR 608.2c, 609.3: Reveal a distinct random sample, then discard matches from that sample only.
        const hand = [...player.hand.objects];
        if (count < hand.length) shuffleArray(hand);
        const revealed = hand.slice(0, count);
        if (!revealed.length) return;
        effect.performSimultaneous(revealed.map(card => new GameEvent_RevealCard(card)));
        effect.continueResolution(() => {
            const discards = revealed.filter(card => card.zone === player.hand && card.name === name)
                .map(card => new GameEvent_DiscardCard(player, card, DiscardCause.Effect));
            if (discards.length) effect.performSimultaneous(discards);
        });
    }
}
