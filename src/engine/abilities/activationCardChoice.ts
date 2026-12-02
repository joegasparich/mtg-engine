import type { Ability } from "@engine/abilities/Ability";
import { CardChoicePresentation,CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import type { CardObject } from "@engine/GameObject";
import type Player from "@engine/Player";

export function chooseActivationCardCost(ability: Ability, player: Player, finish: (card?: CardObject) => void, cancellable = false) {
    const cost = ability.activationCardCost;
    if (!cost) return finish();
    const options = cost.options();
    if (!options.length) return;
    game.requestResolutionChoice({
        player, sourceName: ability.source.name, prompt: cost.prompt, options, count: 1, cancellable,
        visibility: CardChoiceVisibility.Public, earlierChoices: [], presentation: CardChoicePresentation.SingleCardOnBoard,
    }, ([card]) => { if (card) finish(card); }, card => cost.options().includes(card));
}
