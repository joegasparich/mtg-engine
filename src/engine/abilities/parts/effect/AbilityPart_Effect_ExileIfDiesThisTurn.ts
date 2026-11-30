import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { Permanent } from "@engine/GameObject";
import { Graveyard } from "@engine/Zone";
import { AbilityPart_Effect } from "./AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Effect_ExileIfDiesThisTurn extends AbilityPart_Effect {
    recipient: GrammarKey;

    perform() {
        const recipient = resolveAbilityGrammar(this.recipient, this.ability);
        if (!(recipient instanceof Permanent))
            return;

        gameEventManager.startContinuousUntilEndOfTurn(this.ability, {
            kind: ContinuousEffectKind.EventCheck,
            beforeCommit: true,
            check: ({ events, committing }) => {
                if (!committing) return;
                // 614.6, 700.4: Change the destination before death triggers observe the move.
                for (const event of events) {
                    if (event instanceof GameEvent_ChangeCardZone && event.newZone instanceof Graveyard
                        && event.departingPermanent === recipient)
                        event.newZone = game.exile;
                }
            },
        });
    }
}
