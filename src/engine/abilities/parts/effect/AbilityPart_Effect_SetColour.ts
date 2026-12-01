import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import { change,Layer } from "@engine/effects/Layers";
import { Battlefield } from "@engine/Zone";
import { CardObject } from "@engine/GameObject";
import type { CardColour } from "~/defs";
import { AbilityPart_ModeEffect } from "../AbilityPart_ModeEffect";

@RegisterAbilityPart
export class AbilityPart_Effect_SetColour extends AbilityPart_ModeEffect {
    target: GrammarKey;
    colour: CardColour;

    layerEffect() {
        if (!this.continuous) return;
        return { selectionKey: this.target,
            select: () => getObjectsFromSlateInZones(this.ability, this.target, Battlefield),
            changes: [change(Layer.Colour, () => [this.colour] as const, (state, colour) => {
                state.colours = new Set([colour]);
            })] };
    }

    perform() {
        const recipient = resolveAbilityGrammar(this.target, this.ability);
        if (!(recipient instanceof CardObject) || !recipient.zone)
            return;

        // 105.3 and 611.2a: Replace the object's colours with no turn-based expiration.
        recipient.colours = new Set([this.colour]);
    }
}
