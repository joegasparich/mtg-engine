import type { GrammarKey,GrammarProperty } from "@engine/abilities";
import { type ExtremumOperator,optionsAtExtremum } from "@engine/abilities/Extremum";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type OptionChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import Player from "@engine/Player";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_ChoosePlayerByValue extends AbilityPart_Effect {
    playersFrom: GrammarKey;
    operator: ExtremumOperator;
    value: GrammarProperty.Life;
    requireUnique = false;
    prompt = "Choose a player.";
    saveAs: GrammarKey;
    outSignal?: string;

    private options() {
        const remaining = game.remainingPlayers;
        const players = this.ability.readSlateValues(this.playersFrom)
            .filter((player): player is Player => player instanceof Player && remaining.includes(player));
        return optionsAtExtremum(players, this.operator, player => player[this.value]);
    }

    // CR 603.4: A trigger requiring a unique result checks it when triggering and again on resolution.
    meetsCondition() { return !this.requireUnique || this.options().length === 1; }

    perform() {
        const { ability } = this;
        const options = this.options();
        const finish = (chosen: readonly Player[]) => {
            ability.slate[this.saveAs] = chosen;
            if (chosen.length && this.outSignal) ability.fireSignal(this.outSignal);
        };
        if (options.length <= 1) return finish(options);
        if (this.requireUnique) return finish([]);

        const player = ability.controller ?? ability.source.controller ?? ability.source.owner;
        const choice: OptionChoice = {
            kind: ResolutionChoiceKind.Option, player, sourceName: ability.source.name,
            prompt: this.prompt, options: options.map(candidate => candidate.name),
            submit: (actor, index) => game.submitResolutionChoice(choice, actor,
                () => Number.isInteger(index) && this.options().includes(options[index]),
                () => finish([options[index]])),
        };
        game.openResolutionChoice(choice);
    }
}
