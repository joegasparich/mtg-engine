import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_DeclareBlocker } from "@engine/events/GameEvent_CardInteractionChecks";
import gameEventManager from "@engine/events/GameEventManager";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_CantBeBlockedThisTurn extends AbilityPart_Effect {
    attacker: GrammarKey;

    perform() {
        const attacker = resolveAbilityGrammar(this.attacker, this.ability);
        // 509.1b, 509.1h: Restrict new declarations. An already blocked attacker stays blocked.
        gameEventManager.startContinuousUntilEndOfTurn(this.ability, {
            kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => event instanceof GameEvent_DeclareBlocker && event.attacker === attacker),
        });
    }
}
