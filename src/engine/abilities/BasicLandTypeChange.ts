import { change,Layer } from "@engine/effects/Layers";
import { BasicLandType } from "~/defs";

// CR 205.3i: Preserve subtypes belonging to the permanent's other card types.
const landTypes = new Set<string>([...Object.values(BasicLandType), "Cave", "Desert", "Gate", "Lair", "Locus",
    "Mine", "Planet", "Power-Plant", "Sphere", "Tower", "Town", "Urza’s", "Urza's"]);

export function setBasicLandType(readType: () => BasicLandType | undefined) {
    return change(Layer.Type, () => [readType()] as const, (state, type) => {
        if (!type) return;
        // CR 305.7: Setting a basic land type replaces land subtypes and rules-text abilities.
        state.subtypes = [...state.subtypes.filter(subtype => !landTypes.has(subtype)), type];
        state.abilities = [];
    });
}
