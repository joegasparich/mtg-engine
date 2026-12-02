import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type OptionChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import Player from "@engine/Player";
import { cardColours,colourNames } from "~/defs";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

const combinations = Array.from({ length: (1 << cardColours.length) - 1 }, (_, index) =>
    cardColours.filter((_colour, bit) => ((index + 1) & (1 << bit)) !== 0));

@RegisterAbilityPart
export class AbilityPart_Effect_ChooseColours extends AbilityPart_Effect {
    chooser: GrammarKey = "CONTROLLER";
    saveAs: GrammarKey;
    outSignal?: string;

    perform() {
        const chooser = resolveAbilityGrammar(this.chooser, this.ability);
        if (!(chooser instanceof Player)) return;
        // CR 105.4: Choosing colours requires one or more of the five colours.
        const choice: OptionChoice = {
            kind: ResolutionChoiceKind.Option, player: chooser, sourceName: this.ability.source.name,
            prompt: "Choose one or more colours.", options: combinations.map(colours => colours.map(colour => colourNames[colour]).join(", ")),
            submit: (actor, index) => game.submitResolutionChoice(choice, actor, () => Number.isInteger(index) && !!combinations[index], () => {
                this.ability.slate[this.saveAs] = combinations[index];
                if (this.outSignal) this.ability.fireSignal(this.outSignal);
            }),
        };
        game.openResolutionChoice(choice);
    }
}
