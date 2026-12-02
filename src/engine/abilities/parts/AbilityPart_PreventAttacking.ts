import type { GrammarKey } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import { getObjectsFromSlateInZones } from "@engine/abilities/ZoneSelection";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_DeclareAttacker } from "@engine/events/GameEvent_CardInteractionChecks";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { Permanent } from "@engine/GameObject";
import { Battlefield } from "@engine/Zone";
import type { CardPredicate } from "~/defs";
import { AbilityPart_RuleEffect } from "./AbilityPart_RuleEffect";

@RegisterAbilityPart
export class AbilityPart_PreventAttacking extends AbilityPart_RuleEffect {
    attacker?: GrammarKey;
    attackersFrom?: GrammarKey;
    controlledBy?: GrammarKey;
    predicate?: CardPredicate;
    nextControllerTurnOnly = false;

    protected rule(): ContinuousEffect {
        const attacker = this.attacker && this.reference(this.attacker);
        const controller = this.controlledBy && this.reference(this.controlledBy);
        const readAttackers = () => getObjectsFromSlateInZones(this.ability, this.attackersFrom, Battlefield);
        const chosen = this.attackersFrom && !this.continuous ? readAttackers() : undefined;
        // CR 508.1c: Check applicable restrictions as attacking creatures are proposed.
        return { kind: ContinuousEffectKind.EventCheck,
            check: check => check.removeWhere(event => event instanceof GameEvent_DeclareAttacker
                && (!attacker || event.attacker === attacker())
                && (!controller || event.attacker.controller === controller())
                && (!this.attackersFrom || (chosen ?? readAttackers()).includes(event.attacker))
                && matchesCardPredicate(event.attacker, this.predicate)),
        };
    }

    perform() {
        if (!this.nextControllerTurnOnly) return super.perform();
        const attacker = this.attacker && this.reference(this.attacker)();
        if (!(attacker instanceof Permanent) || !(attacker.zone instanceof Battlefield)) return;

        // CR 611.2a, 514.2: Begin with the object's controller's next turn and expire in cleanup.
        const stop = gameEventManager.records.on(GameRecordType.TurnStarted, () => {
            stop();
            if (!(attacker.zone instanceof Battlefield)) return;
            gameEventManager.startContinuousUntilEndOfTurn(this.ability, this.rule());
        }, { matches: ({ player }) => attacker.retired || player === attacker.controller });
    }
}
