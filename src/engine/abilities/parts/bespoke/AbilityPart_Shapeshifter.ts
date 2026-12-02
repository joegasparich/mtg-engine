import { RegisterAbilityPart } from "@engine/abilities/registry";
import { change,Layer } from "@engine/effects/Layers";
import { type OptionChoice,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { type CardObject,Permanent } from "@engine/GameObject";
import type Player from "@engine/Player";
import { Battlefield } from "@engine/Zone";
import type { FinishEntryReplacement } from "../AbilityPart";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

const chosenNumbers = new WeakMap<CardObject, number>();
const options = Array.from({ length: 8 }, (_, index) => String(index));

@RegisterAbilityPart
export class AbilityPart_Shapeshifter extends AbilityPart_Effect {
    layerEffect() {
        // CR 604.3 and 107.2: The CDA applies in every zone, with zero for an unknown choice.
        return { characteristicDefining: true, select: () => [this.ability.source],
            changes: [change(Layer.DefinePT, source => [chosenNumbers.get(source) ?? 0] as const, (state, number) => {
                state.power = number;
                state.toughness = 7 - number;
            })],
        };
    }

    replaceEntry(entering: Permanent, resume: FinishEntryReplacement) {
        this.choose(entering, entering.controller, resume);
    }

    perform() {
        const { source, controller } = this.ability;
        if (source instanceof Permanent && source.zone instanceof Battlefield && controller)
            this.choose(source, controller);
    }

    private choose(permanent: Permanent, player: Player, resume?: FinishEntryReplacement) {
        const choices = resume ? options : [...options, "Keep the current number"];
        const choice: OptionChoice = {
            kind: ResolutionChoiceKind.Option, player, sourceName: permanent.name,
            prompt: "Choose a number between 0 and 7.", options: choices,
            submit: (actor, index) => game.submitResolutionChoice(choice, actor,
                () => Number.isInteger(index) && index >= 0 && index < choices.length, () => {
                    if (index < options.length) {
                        chosenNumbers.set(permanent, index);
                        if (permanent.zone instanceof Battlefield) gameEventManager.effects.layers.changed();
                    }
                    resume?.();
                }),
        };
        game.openResolutionChoice(choice);
    }
}
