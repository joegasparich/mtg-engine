import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CardChoicePresentation,CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import type { CardObject } from "@engine/GameObject";
import Player from "@engine/Player";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_ReorderTopCards extends AbilityPart_Effect {
    player: GrammarKey;
    count: number;
    outSignal?: string;

    perform() {
        const { ability } = this;
        const owner = resolveAbilityGrammar(this.player, ability);
        const chooser = ability.controller ?? ability.source.controller;
        if (!(owner instanceof Player) || !chooser) return;

        const { library } = owner;
        const top = library.getTopXCards(this.count).reverse();
        const ordered: CardObject[] = [];
        const choose = (remaining: CardObject[]) => {
            // Even a single card must be shown. After the first look, the last position is forced.
            if (remaining.length === 0 || (remaining.length === 1 && ordered.length > 0)) {
                ordered.push(...remaining);
                // CR 701.20b, 701.20e: Looking at cards leaves them in the library.
                library.objects.splice(library.objects.length - top.length, top.length, ...ordered.reverse());
                if (this.outSignal) ability.fireSignal(this.outSignal);
                return;
            }
            game.requestResolutionChoice({
                player: chooser, sourceName: ability.source.name, options: remaining, count: 1,
                lookAtOptions: true, visibility: CardChoiceVisibility.Private, presentation: CardChoicePresentation.SingleCardList,
                prompt: ordered.length ? "Choose the next card in draw order." : "Choose the card to put on top of the library.",
            }, ([card]) => {
                ordered.push(card);
                choose(remaining.filter(other => other !== card));
            });
        };
        choose(top);
    }
}
