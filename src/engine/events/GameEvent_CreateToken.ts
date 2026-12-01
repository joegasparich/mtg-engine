import Card,{ CardKind } from "@engine/Card";
import { CardObject } from "@engine/GameObject";
import type Player from "@engine/Player";
import { type CardDef,CardType } from "~/defs";
import { GameEvent_ChangeCardZone } from "./GameEvent_ChangeCardZone";
import { GameEventType } from "./GameEventManager";
import type { AppendGameRecord } from "./GameRecord";

export class GameEvent_CreateToken extends GameEvent_ChangeCardZone {
    type = GameEventType.CreateToken;

    constructor(readonly creator: Player, definition: CardDef) {
        // CR 111.2, 701.7a: The creator owns the token and puts it straight onto the battlefield.
        super(new CardObject(new Card(definition, creator, CardKind.Token)), creator.battlefield, { controller: creator });
    }

    protected override get canMove() {
        // CR 111.5: An instant or sorcery cannot be created as a token.
        const types = this.oldObject.card.def.types;
        return !types.includes(CardType.Instant) && !types.includes(CardType.Sorcery) && super.canMove;
    }

    perform(record: AppendGameRecord) {
        if (!super.perform(record)) return false;
        this.label = `Player ${this.creator.id} created ${this.newObject.logName}`;
        return true;
    }
}
