import { copyAbilityForResolution,type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import type { ManaOutput } from "@engine/abilities/Ability";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { type OptionChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import { type ManaAmount,ManaUtility } from "@engine/mana";
import Player from "@engine/Player";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_ChooseManaType extends AbilityPart_Effect {
    chooser: GrammarKey;
    manaFrom: GrammarKey;
    saveAs: GrammarKey;
    outSignal?: string;

    private options(): ManaAmount[] {
        const mana = this.ability.slate[this.manaFrom]?.[0];
        if (!ManaUtility.isAmount(mana)) return [];
        return mana.flatMap((amount, type) => {
            if (!amount) return [];
            const unit: ManaAmount = [0, 0, 0, 0, 0, 0];
            unit[type] = 1;
            return [unit];
        });
    }

    manaOutputs(player: Player, signal: string): ManaOutput[] {
        if (signal !== this.inSignal || !this.outSignal || !(resolveAbilityGrammar(this.chooser, this.ability) instanceof Player))
            return [];
        const options = this.options();
        const controller = this.ability.controller ?? this.ability.activator;
        // Preview the receiving parts with each possible slate value, just as resolution will.
        return options.flatMap(option => {
            const preview = copyAbilityForResolution(this.ability, controller, { [this.saveAs]: [option] });
            return preview.manaOutputOptions(player, this.outSignal).map(output => ({
                mana: output.mana,
                choices: options.length === 1 ? output.choices : [option, ...output.choices],
            }));
        });
    }

    perform(effect: OneShotEffect) {
        const { ability } = this;
        const player = resolveAbilityGrammar(this.chooser, ability);
        if (!(player instanceof Player)) return;
        const options = this.options();
        if (!options.length) return;
        const choose = (mana: ManaAmount) => {
            ability.slate[this.saveAs] = [mana];
            if (this.outSignal) ability.fireSignal(this.outSignal);
        };
        if (options.length === 1) return choose(options[0]);
        const planned = ability.plannedManaChoices?.shift();
        const selected = planned && options.find(option => option.every((n, i) => n === planned[i]));
        if (selected) return choose(selected);

        // CR 605.4a: Multiple triggered mana abilities can each require a choice before priority.
        effect.continueResolution(() => {
            const choice: OptionChoice = {
                kind: ResolutionChoiceKind.Option, player, sourceName: ability.source.name,
                prompt: "Choose a mana type.", options: options.map(amount => ManaUtility.formatAmount(amount)),
                submit: (actor, index) => game.submitResolutionChoice(choice, actor,
                    () => Number.isInteger(index) && !!options[index], () => choose(options[index])),
            };
            game.openResolutionChoice(choice);
        });
    }
}
