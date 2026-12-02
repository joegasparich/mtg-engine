import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type AbilityAmount,resolveAbilityAmount } from "@engine/abilities/AbilityAmount";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_CreateToken } from "@engine/events/GameEvent_CreateToken";
import type { CardColour } from "~/defs";
import { type TokenDefinition,tokenDefinitions } from "~/index";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_CreateToken extends AbilityPart_Effect {
    token: TokenDefinition;
    colour?: CardColour;
    amount: AbilityAmount = 1;

    perform(effect: OneShotEffect) {
        const creator = this.ability.controller;
        const count = resolveAbilityAmount(this.amount, this.ability);
        if (!creator || !Number.isSafeInteger(count) || count <= 0) return;
        const token = tokenDefinitions[this.token];
        const definition = this.colour ? { ...token, colours: [this.colour] } : token;
        if (count === 1) effect.emit(new GameEvent_CreateToken(creator, definition));
        else effect.performSimultaneous(Array.from({ length: count }, () => new GameEvent_CreateToken(creator, definition)));
    }
}
