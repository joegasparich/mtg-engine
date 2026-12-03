import { copyAbilityForResolution,type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import type { ManaOutput } from "@engine/abilities/Ability";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ColourChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import { type ManaAmount,ManaColour } from "@engine/mana";
import Player from "@engine/Player";
import { type CardColour,cardColours } from "~/defs";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_ChooseColour extends AbilityPart_Effect {
    chooser: GrammarKey;
    prompt = "Choose a colour.";
    exceptFrom?: string;
    saveAs: string;
    outSignal?: string;

    private options() {
        const excluded = this.exceptFrom && this.ability.slate[this.exceptFrom]?.[0];
        return cardColours.filter(colour => colour !== excluded);
    }

    manaOutputs(player: Player, signal: string): ManaOutput[] {
        if (signal !== this.inSignal || !this.outSignal || !(resolveAbilityGrammar(this.chooser, this.ability) instanceof Player))
            return [];

        const controller = this.ability.controller ?? this.ability.activator;
        return this.options().flatMap(colour => {
            const selected: ManaAmount = [0, 0, 0, 0, 0, 0];
            selected[ManaColour[colour]] = 1;
            const preview = copyAbilityForResolution(this.ability, controller, { [this.saveAs]: [colour] });
            return preview.manaOutputOptions(player, this.outSignal)
                .filter(output => output.mana.some(amount => amount > 0))
                .map(output => ({ ...output, choices: [selected, ...output.choices] }));
        });
    }

    perform() {
        const { ability } = this;
        const player = resolveAbilityGrammar(this.chooser, ability);
        if (!(player instanceof Player))
            return;

        const options = this.options();
        const choose = (colour: CardColour) => {
            ability.slate[this.saveAs] = [colour];
            if (this.outSignal)
                ability.fireSignal(this.outSignal);
        };
        const planned = ability.plannedManaChoices?.[0];
        const selected = planned && options.find(colour => planned[ManaColour[colour]] === 1);
        if (selected) {
            ability.plannedManaChoices.shift();
            choose(selected);
            return;
        }
        const currentGame = game;
        const choice: ColourChoice = {
            kind: ResolutionChoiceKind.Colour,
            player,
            sourceName: ability.source.name,
            prompt: this.prompt,
            options,
            submit: (actor, colour) => currentGame.submitResolutionChoice(choice, actor, () => options.includes(colour), () => choose(colour)),
        };
        currentGame.openResolutionChoice(choice);
    }
}
