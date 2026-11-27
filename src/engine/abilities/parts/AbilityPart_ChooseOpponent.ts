import type { GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type OptionChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { game } from "@engine/Game";
import type Player from "@engine/Player";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_ChooseOpponent extends AbilityPart_Effect {
    saveAs: GrammarKey;
    outSignal?: string;

    perform() {
        const { ability } = this;
        const player = ability.controller ?? ability.source.controller;
        if (!player)
            return;
        const opponents = game.players.filter(other => other !== player);
        const finish = (opponent?: Player) => {
            ability.slate[this.saveAs] = opponent ? [opponent] : [];
            if (this.outSignal)
                ability.fireSignal(this.outSignal);
        };
        // CR 102.2, 608.2d: In a duel the opponent is determined. Otherwise choose on resolution.
        if (opponents.length <= 1) {
            finish(opponents[0]);
            return;
        }

        const choice: OptionChoice = {
            kind: ResolutionChoiceKind.Option, player, sourceName: ability.source.name, prompt: "Choose an opponent.",
            options: opponents.map(opponent => `Player ${opponent.id}`),
            submit: (actor, index) => game.submitResolutionChoice(choice, actor,
                () => Number.isInteger(index) && index >= 0 && index < opponents.length,
                () => finish(opponents[index])),
        };
        game.openResolutionChoice(choice);
    }
}
