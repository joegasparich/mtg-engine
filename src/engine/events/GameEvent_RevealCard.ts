import type { CardObject } from "@engine/GameObject";
import { GameEvent,GameEventType } from "./GameEventManager";
import { type AppendGameRecord,type CardRevealed,GameRecordType } from "./GameRecord";

export function cardReveal(card: CardObject): CardRevealed {
    return {
        type: GameRecordType.CardRevealed, card,
        name: card.faceDown ? card.card.def.name : card.displayName,
        faceDownDescription: card.faceDown ? card.displayName : undefined,
    };
}

export class GameEvent_RevealCard extends GameEvent {
    type = GameEventType.RevealCard;

    constructor(readonly card: CardObject) {
        super();
        this.label = `Player ${card.owner.id} revealed ${cardReveal(card).name}`;
    }

    perform(record: AppendGameRecord) {
        if (!this.card.zone || this.card.retired) return false;
        // CR 701.20a–b: Showing a card to all players leaves it in its current zone.
        record(cardReveal(this.card));
        return true;
    }
}
