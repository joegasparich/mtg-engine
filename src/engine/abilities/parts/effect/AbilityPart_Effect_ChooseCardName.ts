import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type OptionChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import Player from "@engine/Player";
import { cardData } from "~/index";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_ChooseCardName extends AbilityPart_Effect {
    chooser: GrammarKey;
    saveAs: GrammarKey;
    prompt = "Choose a card name.";
    outSignal?: string;

    perform() {
        const player = resolveAbilityGrammar(this.chooser, this.ability);
        if (!(player instanceof Player) || player.lossReason !== undefined) return;

        // CR 201.4: Present known card names, including duplicate printings only once.
        const options = [...new Set(cardData.map(card => card.name))].sort();
        const currentGame = game;
        const choice: OptionChoice = {
            kind: ResolutionChoiceKind.Option, player, sourceName: this.ability.source.name, prompt: this.prompt, options,
            submit: (actor, index) => currentGame.submitResolutionChoice(choice, actor,
                () => Number.isInteger(index) && index >= 0 && index < options.length, () => {
                    this.ability.slate[this.saveAs] = [options[index]];
                    if (this.outSignal) this.ability.fireSignal(this.outSignal);
                }),
        };
        currentGame.openResolutionChoice(choice);
    }
}
