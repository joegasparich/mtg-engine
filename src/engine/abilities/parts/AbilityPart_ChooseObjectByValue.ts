import type { GrammarKey,GrammarProperty } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { type ExtremumOperator,optionsAtExtremum } from "@engine/abilities/Extremum";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { readCardState } from "@engine/CardState";
import { CardChoicePresentation,CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import { CardObject } from "@engine/GameObject";
import { ZoneKind } from "@engine/Zone";
import type { CardPredicate } from "~/defs";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_ChooseObjectByValue extends AbilityPart_Effect {
    objectsFrom: GrammarKey;
    operator: ExtremumOperator;
    value: GrammarProperty.Power | GrammarProperty.Toughness | GrammarProperty.ManaValue;
    choicePredicate?: CardPredicate;
    prompt: string;
    saveAs: GrammarKey;
    outSignal?: string;

    private options() {
        const cards = this.ability.readSlateValues(this.objectsFrom)
            .filter((object): object is CardObject => object instanceof CardObject && !object.retired);
        const tied = optionsAtExtremum(cards, this.operator, card => readCardState(card)[this.value]);
        // CR 608.2d: Determine the extremum first, then offer only legal choices within that tie.
        return this.choicePredicate ? tied.filter(card => matchesCardPredicate(card, this.choicePredicate)) : tied;
    }

    perform() {
        const { ability } = this;
        const options = this.options();
        const finish = (chosen: readonly CardObject[]) => {
            ability.slate[this.saveAs] = chosen;
            if (chosen.length && this.outSignal) ability.fireSignal(this.outSignal);
        };
        if (options.length <= 1) return finish(options);

        const hidden = options.some(card => card.zone?.kind === ZoneKind.Hand || card.zone?.kind === ZoneKind.Library);
        game.requestResolutionChoice({
            player: ability.controller ?? ability.source.controller ?? ability.source.owner,
            sourceName: ability.source.name, prompt: this.prompt, count: 1 as const, options,
            presentation: options.every(card => card.zone?.kind === ZoneKind.Battlefield)
                ? CardChoicePresentation.Board : CardChoicePresentation.SingleCardList,
            ...(hidden ? { visibility: CardChoiceVisibility.Private, lookAtOptions: true }
                : { visibility: CardChoiceVisibility.Public, earlierChoices: [] }),
        }, finish, card => this.options().includes(card));
    }
}
