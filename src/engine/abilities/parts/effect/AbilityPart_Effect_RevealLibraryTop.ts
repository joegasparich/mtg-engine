import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_RevealCard } from "@engine/events/GameEvent_RevealCard";
import Player from "@engine/Player";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_RevealLibraryTop extends AbilityPart_Effect {
    player: GrammarKey;
    saveAs: GrammarKey;
    outSignal?: string;

    perform(effect: OneShotEffect) {
        const player = resolveAbilityGrammar(this.player, this.ability);
        const card = player instanceof Player ? player.library.getTopCard() : undefined;
        this.ability.slate[this.saveAs] = card ? [card] : [];
        if (card) effect.emit(new GameEvent_RevealCard(card));
        if (this.outSignal) effect.continueResolution(() => this.ability.fireSignal(this.outSignal));
    }
}
