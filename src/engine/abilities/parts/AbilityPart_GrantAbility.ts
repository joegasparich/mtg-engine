import { type GrammarKey,resolveAbilityGrammar,resolveAbilityGrant } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import gameEventManager from "@engine/events/GameEventManager";
import { Permanent } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";
import type { AbilityDef } from "~/defs";
import { AbilityPart_Effect } from "./effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_GrantAbility extends AbilityPart_Effect {
    on: GrammarKey;
    grant: GrammarKey | AbilityDef;
    passValues?: readonly string[];

    perform() {
        const recipient = resolveAbilityGrammar(this.on, this.ability);
        if (!(recipient instanceof Permanent && recipient.zone instanceof Battlefield))
            return;

        const grant = resolveAbilityGrant(this.ability, this.grant, this.passValues);
        if (grant)
            gameEventManager.effects.startContinuous(this.ability, {
                kind: ContinuousEffectKind.AbilityGrant, recipients: [recipient], grant,
            });
    }
}
