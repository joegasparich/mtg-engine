import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckCardRevealed } from "@engine/events/GameEvent_CheckCardRevealed";
import { GameEvent_CheckPlayCard } from "@engine/events/GameEvent_CardInteractionChecks";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import type { CardObject } from "@engine/GameObject";
import { Graveyard,Hand } from "@engine/Zone";
import { AbilityPart_ContinuousEffect } from "../AbilityPart_ContinuousEffect";

@RegisterAbilityPart
export class AbilityPart_FirestormPhoenix extends AbilityPart_ContinuousEffect {
    protected getContinuousEffect(): ContinuousEffect {
        return {
            kind: ContinuousEffectKind.EventCheck,
            playerOrdered: check => {
                const event = check.event;
                const { source } = this.ability;
                if (!(event instanceof GameEvent_ChangeCardZone) || event.departingPermanent !== source
                    || !(event.newZone instanceof Graveyard)) return;
                const returnToHand = new GameEvent_ChangeCardZone(source, source.owner.hand);
                returnToHand.then(() => {
                    if (returnToHand.newObject?.zone instanceof Hand) this.revealAndRestrict(returnToHand.newObject);
                });
                check.replace(returnToHand, { player: source.controller, label: "Return Firestorm Phoenix to its owner's hand" });
            },
        };
    }

    private revealAndRestrict(card: CardObject) {
        const end = gameEventManager.effects.startContinuous(this.ability, {
            kind: ContinuousEffectKind.EventCheck,
            check: check => {
                for (const event of check.events) {
                    if (event instanceof GameEvent_CheckCardRevealed && event.card === card) event.revealed = true;
                }
                check.removeWhere(event => event instanceof GameEvent_CheckPlayCard && event.card === card);
            },
        });
        const cleanup = () => { stopTurn(); stopMove(); end(); };
        const stopTurn = gameEventManager.records.on(GameRecordType.TurnStarted, cleanup, { matches: record => record.player === card.owner });
        // CR 400.7: A subsequent zone change makes a different card even if it returns to hand.
        const stopMove = gameEventManager.records.on(GameRecordType.ZoneChanged, cleanup, { matches: record => record.oldObject === card });
    }
}
