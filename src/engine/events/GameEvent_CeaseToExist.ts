import { CardKind } from "@engine/Card";
import type { CardObject } from "@engine/GameObject";
import { ZoneKind } from "@engine/Zone";
import { GameEvent,GameEventType } from "./GameEventManager";

// CR 704.5d–e: Tokens and spell copies disappear at the state-based check after reaching their destination.
export function shouldCeaseToExist(object: CardObject) {
    const zone = object.zone?.kind;
    if (!zone) return false;
    return (object.card.kind === CardKind.Token && zone !== ZoneKind.Battlefield)
        || (object.card.kind === CardKind.SpellCopy && zone !== ZoneKind.Stack);
}

export class GameEvent_CeaseToExist extends GameEvent {
    type = GameEventType.CeaseToExist;
    readonly zone = this.object.zone;

    constructor(readonly object: CardObject) {
        super();
        this.label = `${object.logName} ceased to exist`;
    }

    perform() {
        if (this.object.zone !== this.zone || !shouldCeaseToExist(this.object)) return false;
        this.zone.onLeave(this.object);
        return true;
    }
}
