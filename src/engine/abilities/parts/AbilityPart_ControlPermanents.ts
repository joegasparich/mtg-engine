import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { change,Layer } from "@engine/effects/Layers";
import Player from "@engine/Player";
import { AbilityPart_PermanentEffect } from "./AbilityPart_PermanentEffect";

@RegisterAbilityPart
export class AbilityPart_ControlPermanents extends AbilityPart_PermanentEffect {
    player?: GrammarKey;

    protected layerChanges() {
        const { source, controller } = this.ability;
        // CR 113.8 and 613.1b: A resolving ability uses its controller; a static ability uses the source's controller.
        const recipient = this.player ? resolveAbilityGrammar(this.player, this.ability) : controller ?? source.controller;
        if (!this.continuous && !(recipient instanceof Player)) return [];
        return [change(Layer.Control, () => {
            const player = this.continuous
                ? (this.player ? resolveAbilityGrammar(this.player, this.ability) : source.controller) : recipient;
            return player instanceof Player ? [player] as const : undefined;
        },
            (state, player) => { state.controller = player; })];
    }
}
