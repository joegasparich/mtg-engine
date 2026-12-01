import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CardChoicePresentation,CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import Player from "@engine/Player";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_LookAtHand extends AbilityPart_Effect {
    player: GrammarKey;

    perform() {
        const owner = resolveAbilityGrammar(this.player, this.ability);
        const viewer = this.ability.controller ?? this.ability.source.controller;
        if (!(owner instanceof Player) || !viewer) return;

        // CR 701.20e: Only the instructed player looks, and the cards stay in their zone.
        game.requestResolutionChoice({
            player: viewer, sourceName: this.ability.source.name, prompt: `Player ${owner.id}’s hand`,
            options: [...owner.hand.objects], count: 0, presentation: CardChoicePresentation.Look,
            lookAtOptions: true, visibility: CardChoiceVisibility.Private,
        }, () => {});
    }
}
