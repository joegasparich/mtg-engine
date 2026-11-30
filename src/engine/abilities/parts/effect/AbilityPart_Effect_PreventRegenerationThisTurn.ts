import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_RegeneratePermanent } from "@engine/events/GameEvent_RegeneratePermanent";
import gameEventManager from "@engine/events/GameEventManager";
import { Permanent } from "@engine/GameObject";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_PreventRegenerationThisTurn extends AbilityPart_Effect {
    recipient: GrammarKey;

    perform() {
        const recipient = resolveAbilityGrammar(this.recipient, this.ability);
        if (!(recipient instanceof Permanent))
            return;

        // 701.19c: Shields may still be created, but cannot regenerate this permanent.
        gameEventManager.startContinuousUntilEndOfTurn(this.ability, {
            kind: ContinuousEffectKind.CheckOverride,
            allow: (_event, _source, replacement) => replacement instanceof GameEvent_RegeneratePermanent
                && replacement.permanent === recipient,
        });
    }
}
