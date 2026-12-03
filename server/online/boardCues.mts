import { GameRecordType,type GameRecord } from "@engine/events/GameRecord";
import { ZoneKind,type Zone } from "@engine/Zone";
import { subject } from "@engine/PlayerObservation";
import type { BoardCue } from "~/online/boardCues";

function publicZone(zone?: Zone) {
    return zone && zone.kind !== ZoneKind.Hand && zone.kind !== ZoneKind.Library;
}

export function boardCue(record: GameRecord): BoardCue | undefined {
    switch (record.type) {
        case GameRecordType.ZoneChanged:
            // CR 400.2 and 400.7: A trip through a hidden zone breaks the public link
            // between rules objects. Never include either hidden endpoint's ID.
            return publicZone(record.oldZone) && publicZone(record.newZone)
                ? { type: record.type, from: record.oldObject.id, to: record.newObject.id } : undefined;
        case GameRecordType.BecomesTapped:
        case GameRecordType.BecomesUntapped:
        case GameRecordType.TurnedFaceUp:
            return { type: record.type, card: record.permanent.id };
        case GameRecordType.PhasedIn:
        case GameRecordType.PhasedOut:
            return { type: record.type, card: record.permanent.id, tapped: record.tapped };
        case GameRecordType.Attacks:
            return { type: record.type, attacker: record.attacker.id, defender: record.defender.id, combatNumber: record.combatNumber };
        case GameRecordType.BecomesBlockedBy:
            return { type: record.type, attacker: record.attacker.id, blocker: record.blocker.id, combatNumber: record.combatNumber };
        case GameRecordType.DamageDealt:
            if (record.source.physicalZone && !publicZone(record.source.physicalZone)) return;
            return { type: record.type, source: record.source.id, recipient: subject(record.recipient),
                amount: record.amount, damageKind: record.cause.damageKind };
        case GameRecordType.CoinFlipped:
            return { type: record.type, player: record.player.id, sourceName: record.sourceName, called: record.called, result: record.result };
        case GameRecordType.CardRevealed:
            return { type: record.type, card: record.card.id, player: record.card.owner.id, zone: record.card.physicalZone?.kind,
                name: record.name, faceDownDescription: record.faceDownDescription };
    }
}
