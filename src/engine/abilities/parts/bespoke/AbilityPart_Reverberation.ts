import { resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { DamageRedirectionKind } from "@engine/effects/DamagePrevention";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import gameEventManager from "@engine/events/GameEventManager";
import { Spell } from "@engine/GameObject";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Reverberation extends AbilityPart_Effect {
    perform() {
        const spell = resolveAbilityGrammar("SPELL", this.ability);
        if (!(spell instanceof Spell)) return;
        // CR 614.9: The spell's own damage is redirected to its controller as it would be dealt.
        gameEventManager.startContinuousUntilEndOfTurn(this.ability, {
            kind: ContinuousEffectKind.DamageEffect,
            rule: { kind: DamageRedirectionKind.EveryHit, get destination() { return spell.controller; },
                matches: hit => hit.source === spell },
        });
    }
}
