import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { DiscardCause,GameEvent_ChangeCardZone,GameEvent_DiscardCard } from "@engine/events/GameEvent_ChangeCardZone";
import { CardChoicePresentation,CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import { Spell } from "@engine/GameObject";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Recall extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const { source } = this.ability;
        const controller = this.ability.controller ?? source.controller;
        if (!(source instanceof Spell) || !controller) return;
        const exile = () => effect.emit(new GameEvent_ChangeCardZone(source, game.exile));
        const cards = [...controller.hand.objects];
        const remaining = Math.min(source.chosenX, cards.length);
        if (!remaining) return exile();

        const details = { player: controller, sourceName: source.name };
        game.requestResolutionChoice({ ...details, count: remaining, options: cards,
            visibility: CardChoiceVisibility.Private, prompt: "Choose cards to discard.",
        }, chosen => {
            const discards = chosen.map(card => new GameEvent_DiscardCard(controller, card, DiscardCause.Effect));
            if (discards.length) effect.performSimultaneous(discards);
            effect.continueResolution(() => {
                // CR 609.3: Return as many cards as possible, based on cards actually discarded.
                const options = [...controller.graveyard.objects];
                const count = Math.min(discards.filter(discard => discard.newObject).length, options.length);
                if (!count) return exile();

                game.requestResolutionChoice({ ...details, count, options, visibility: CardChoiceVisibility.Public, earlierChoices: [],
                    presentation: CardChoicePresentation.MultiCardList, prompt: "Choose cards to return to your hand.",
                }, returned => {
                    if (returned.length) effect.performSimultaneous(returned.map(card => new GameEvent_ChangeCardZone(card, controller.hand)));
                    effect.continueResolution(exile);
                });
            });
        });
    }
}
