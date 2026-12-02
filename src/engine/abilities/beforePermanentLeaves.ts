import { beforeZoneChange } from "@engine/events/GameEvent_ChangeCardZone";
import { GameEvent_LeaveGame } from "@engine/events/GameEvent_LeaveGame";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { Battlefield } from "@engine/Zone";

export function beforePermanentLeaves(subject: () => unknown, prepare: () => () => void) {
    const stopMove = beforeZoneChange(move => {
        const permanent = move.departingPermanent;
        if (permanent && permanent === subject()) return prepare();
    });
    // CR 603.6c: A phased-in permanent also leaves the battlefield when its owner leaves the game.
    const stopDeparture = gameEventManager.records.beforeBatch(actions => {
        const permanent = subject();
        if (!actions.some(event => event instanceof GameEvent_LeaveGame && event.zone instanceof Battlefield
            && !event.object.phasedOut && event.object === permanent)) return;
        const notify = prepare();
        return records => {
            if (records.some(record => record.type === GameRecordType.ObjectLeftGame && !record.wasPhasedOut && record.object === permanent)) notify();
        };
    });
    return () => { stopMove(); stopDeparture(); };
}
