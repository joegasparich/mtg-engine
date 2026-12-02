import { createDelayedAbility } from "@engine/abilities/createDelayedAbility";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { GameEvent_CreateToken } from "@engine/events/GameEvent_CreateToken";
import { Permanent } from "@engine/GameObject";
import { Battlefield,ZoneKind } from "@engine/Zone";
import { tokenDefinitions } from "~/index";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Stangg extends AbilityPart_Effect {
    perform(effect: OneShotEffect) {
        const { ability } = this;
        const create = new GameEvent_CreateToken(ability.controller, tokenDefinitions["Stangg Twin"]);
        effect.emit(create);
        effect.continueResolution(() => {
            const token = create.newObject;
            if (!(token instanceof Permanent) || !(token.zone instanceof Battlefield)) return;

            // CR 603.7c: Each delayed trigger refers to the particular objects from this resolution.
            ability.slate.TWIN = [token];
            if (ability.source.zone instanceof Battlefield) createDelayedAbility(ability, {
                rulesText: "Exile that token when Stangg leaves the battlefield.",
                parts: {
                    AbilityPart_Trigger_LeavesBattlefield: {},
                    AbilityPart_Effect_ChangeZones: { target: "TWIN", destination: ZoneKind.Exile },
                },
            }, ["TWIN"]);
            createDelayedAbility(ability, {
                rulesText: "Sacrifice Stangg when that token leaves the battlefield.",
                parts: {
                    AbilityPart_Trigger_LeavesBattlefield: { subject: "TWIN" },
                    AbilityPart_Effect_SacrificePermanents: { permanentsFrom: "THIS" },
                },
            }, ["TWIN"]);
        });
    }
}
