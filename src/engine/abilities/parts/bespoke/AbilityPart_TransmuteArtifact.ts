import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { CardChoicePresentation,CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import { CardObject } from "@engine/GameObject";
import { ManaUtility } from "@engine/mana";
import { CardType } from "~/defs";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_TransmuteArtifact extends AbilityPart_Effect {
    sacrificed: GrammarKey;
    foundAs: GrammarKey;
    differenceAs: GrammarKey;
    freeSignal: string;
    paymentSignal: string;
    noCardSignal: string;

    perform() {
        const { ability } = this;
        const player = ability.controller ?? ability.source.controller;
        const offering = resolveAbilityGrammar(this.sacrificed, ability);
        if (!player || !(offering instanceof CardObject)) return;

        const finish = ([card]: readonly CardObject[]) => {
            if (!card) return ability.fireSignal(this.noCardSignal);
            ability.slate[this.foundAs] = [card];
            const difference = ManaUtility.getManaValue(card.cost) - ManaUtility.getManaValue(offering.cost);
            ability.slate[this.differenceAs] = [difference];
            ability.fireSignal(difference > 0 ? this.paymentSignal : this.freeSignal);
        };
        // CR 701.23b: Searching a hidden zone for a specified quality can fail to find.
        const contents = [...player.library.objects];
        const options = contents.filter(card => card.hasType(CardType.Artifact));
        const choose = () => {
            if (!options.length) return finish([]);
            game.requestResolutionChoice({
                player, sourceName: ability.source.name, prompt: "Find an artifact card in your library.",
                options, count: 1, minCount: 0, visibility: CardChoiceVisibility.Private, lookAtOptions: true,
            }, finish);
        };
        if (options.length === contents.length) return choose();
        // CR 701.23a: The searcher may inspect the whole library, including cards that cannot be chosen.
        game.requestResolutionChoice({
            player, sourceName: ability.source.name, prompt: "Look at your library.",
            options: contents, count: 0, presentation: CardChoicePresentation.Look,
            visibility: CardChoiceVisibility.Private, lookAtOptions: true,
        }, choose);
    }
}
