import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type GrammarKey,resolveAbilityGrant } from "@engine/abilities";
import { abilityGrant } from "@engine/effects/AbilityGrant";
import type { Characteristics } from "@engine/effects/Layers";
import type { CardObject } from "@engine/GameObject";
import type { AbilityDef } from "~/defs";
import { AbilityPart_PermanentEffect } from "./AbilityPart_PermanentEffect";

@RegisterAbilityPart
export class AbilityPart_GrantAbility extends AbilityPart_PermanentEffect {
    grant: GrammarKey | AbilityDef;
    passValues?: readonly string[];
    saveAs?: string;
    private activeRecipients = new Set<CardObject>();
    private grants: ReturnType<typeof abilityGrant>;

    protected layerChanges(timestamp: () => number) {
        const definition = resolveAbilityGrant(this.ability, this.grant, this.passValues);
        if (!definition) return [];
        const wordsAtResolution = this.continuous ? undefined : this.ability.wordReplacements;
        const grants = abilityGrant(definition, this.ability.source, timestamp,
            () => wordsAtResolution ?? this.ability.wordReplacements);
        if (this.continuous) this.grants = grants;
        return [grants.change];
    }

    reconcileLayers(states: ReadonlyMap<CardObject, Characteristics>) {
        if (!this.continuous || !this.grants) return;
        const active = new Set<CardObject>();
        for (const [object, state] of states) {
            const ability = this.grants.instances.get(object);
            if (ability && state.abilities.includes(ability)) active.add(object);
        }
        for (const previous of this.activeRecipients)
            if (!active.has(previous)) this.grants.instances.delete(previous);
        this.activeRecipients = active;
        if (this.saveAs) {
            if (active.size && states.get(this.ability.source)?.abilities.includes(this.ability)) this.ability.slate[this.saveAs] = [...active].map(object => this.grants.instances.get(object));
            else delete this.ability.slate[this.saveAs];
        }
    }

    cleanup() {
        super.cleanup();
        if (this.saveAs) delete this.ability.slate[this.saveAs];
    }
}
