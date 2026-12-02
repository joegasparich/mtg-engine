import { GameEvent,GameEventType } from "@engine/events/GameEventManager";
import type Player from "@engine/Player";
import type { ManaAmount } from "@engine/mana";
import type { CardPredicate } from "~/defs";

export class GameEvent_AddMana extends GameEvent {
    type = GameEventType.AddMana;

    constructor(readonly player: Player, readonly mana: Readonly<ManaAmount>, readonly spellRestriction?: CardPredicate) {
        super();
        this.label = `Player ${player.id} added mana`;
    }

    perform(): boolean {
        this.player.addMana(this.mana, this.spellRestriction);
        return true;
    }
}
