import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_CreateToken } from "@engine/events/GameEvent_CreateToken";
import type { CardColour } from "~/defs";
import { type TokenDefinition,tokenDefinitions } from "~/index";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_CreateToken extends AbilityPart_Effect {
    token: TokenDefinition;
    colour?: CardColour;

    perform(effect: OneShotEffect) {
        const creator = this.ability.controller;
        if (!creator) return;
        const token = tokenDefinitions[this.token];
        const definition = this.colour ? { ...token, colours: [this.colour] } : token;
        effect.emit(new GameEvent_CreateToken(creator, definition));
    }
}
