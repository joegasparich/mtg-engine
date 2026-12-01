import type { PlayInstruction } from "@engine/CastingCost";
import type { CardObject } from "@engine/GameObject";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import { GameEventType } from "@engine/events/GameEventManager";
import { type AppendGameRecord,GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import type Player from "@engine/Player";
import { CardType } from "~/defs";

export class GameEvent_PlayLand extends GameEvent_ChangeCardZone {
    type = GameEventType.PlayLand;

    constructor(readonly player: Player, readonly handObject: CardObject, readonly instruction?: PlayInstruction) {
        super(handObject, player.battlefield);
        this.label = `Player ${player.id} played ${handObject.logName}`;
    }

    protected override get canMove() {
        return super.canMove && this.handObject.hasType(CardType.Land) && this.handObject.owner === this.player
            && this.handObject.canPlay(this.instruction);
    }

    perform(record: AppendGameRecord): boolean {
        if (!super.perform(record)) return false;
        this.label = `Player ${this.player.id} played ${this.handObject.logName}`;
        if (!this.instruction) game.notePriorityAction();
        record({ type: GameRecordType.LandPlayed, player: this.player, land: this.newObject });
        return true;
    }
}
