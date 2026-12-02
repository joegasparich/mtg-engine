import { change,Layer } from "@engine/effects/Layers";
import { ManaUtility } from "@engine/mana";
import { CardType } from "~/defs";

export function animateArtifactByManaValue(removeAbilities = false) {
    // CR 205.1b and 613.6: Keep the other types and apply all components to the same objects.
    const changes = [
        change(Layer.Type, () => [] as const, state => {
            if (!state.types.includes(CardType.Creature)) state.types = [...state.types, CardType.Creature];
        }),
        change(Layer.SetPT, object => [ManaUtility.getManaValue(object.cost)] as const,
            (state, manaValue) => { state.power = state.toughness = manaValue; }),
    ];
    if (removeAbilities)
        changes.push(change(Layer.Ability, () => [] as const, state => { state.abilities = []; }));
    return changes;
}
