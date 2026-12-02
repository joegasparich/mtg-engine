import type { GrammarKey } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import { change,Layer } from "@engine/effects/Layers";
import { Spell } from "@engine/GameObject";
import { Stack } from "@engine/Stack";
import { type CardColour,isCardColour } from "~/defs";
import { AbilityPart_PermanentEffect } from "../AbilityPart_PermanentEffect";

@RegisterAbilityPart
export class AbilityPart_Effect_SetColour extends AbilityPart_PermanentEffect {
    colour?: CardColour;
    coloursFrom?: GrammarKey;

    private colours() {
        return this.coloursFrom ? this.ability.readSlateValues(this.coloursFrom).filter(isCardColour)
            : this.colour ? [this.colour] : [];
    }

    protected layerChanges() {
        const resolved = this.continuous ? undefined : this.colours();
        // CR 105.3, 613.1e: Replace existing colours in layer 5.
        return [change(Layer.Colour, () => {
            const colours = resolved ?? this.colours();
            return colours.length ? [colours] as const : undefined;
        }, (state, chosen) => {
            state.colours = new Set(chosen);
        })];
    }

    perform() {
        super.perform();
        const colours = this.colours();
        if (!colours.length || this.duration !== undefined) return;
        // CR 400.7a: The object's colour effect follows a resolving permanent spell onto the battlefield.
        for (const recipient of getObjectsFromSlateInZones(this.ability, this.permanentsFrom, Stack))
            if (recipient instanceof Spell) recipient.colours = new Set(colours);
    }
}
