import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_DestroyPermanent } from "@engine/events";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { Permanent } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_ProtectFromDestruction extends AbilityPart_Effect {
    permanentFrom: GrammarKey;

    perform() {
        const permanent = resolveAbilityGrammar(this.permanentFrom, this.ability);
        if (!(permanent instanceof Permanent) || !(permanent.zone instanceof Battlefield)) return;

        const end = gameEventManager.effects.startContinuous(this.ability, {
            kind: ContinuousEffectKind.EventCheck,
            playerOrdered: check => {
                const destruction = check.event;
                // CR 701.8: This only replaces destruction, including lethal damage.
                if (!(destruction instanceof GameEvent_DestroyPermanent) || destruction.permanent !== permanent
                    || !(permanent.zone instanceof Battlefield)) return;
                check.replace(undefined, {
                    player: permanent.controller, label: `Save ${permanent.logName} with ${this.ability.source.logName}`,
                    onApply: () => {
                        permanent.damageTaken = 0;
                        endShield();
                    },
                });
            },
        });
        const cancelCleanup = gameEventManager.onGamePerformed(GameEventType.Cleanup, endShield, { once: true });
        function endShield() {
            cancelCleanup();
            end();
        }
    }
}
