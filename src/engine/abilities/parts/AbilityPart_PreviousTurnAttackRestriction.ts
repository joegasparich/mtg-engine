import { RegisterAbilityPart } from "@engine/abilities/registry";
import { type ContinuousEffect,ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_DeclareAttacker } from "@engine/events/GameEvent_CardInteractionChecks";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { ZoneKind } from "@engine/Zone";
import { AbilityPart_ContinuousEffect } from "./AbilityPart_ContinuousEffect";

export enum PreviousTurnRestriction {
    AttackerAttacked = "AttackerAttacked",
    DefenderDidNothing = "DefenderDidNothing",
}

@RegisterAbilityPart
export class AbilityPart_PreviousTurnAttackRestriction extends AbilityPart_ContinuousEffect {
    restriction: PreviousTurnRestriction;

    protected getContinuousEffect(): ContinuousEffect {
        const { records } = gameEventManager;
        // CR 508.1c: Check restrictions before confirming the declaration.
        return { kind: ContinuousEffectKind.EventCheck, check: check => check.removeWhere(event => {
            if (!(event instanceof GameEvent_DeclareAttacker)) return false;
            if (this.restriction === PreviousTurnRestriction.AttackerAttacked)
                return event.attacker === this.ability.source
                    && records.lastTurn(event.attacker.controller, GameRecordType.Attacks).some(record => record.attacker === event.attacker);
            return !!event.defender && !records.lastTurn(event.defender, GameRecordType.SpellCast).some(record => record.player === event.defender)
                && !records.lastTurn(event.defender, GameRecordType.ZoneChanged).some(record => record.newZone.kind === ZoneKind.Battlefield
                    && record.cause.putOntoBattlefieldBy === event.defender && !record.after.token);
        }) };
    }
}
