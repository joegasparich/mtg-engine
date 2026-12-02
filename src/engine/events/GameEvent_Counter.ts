import type { ActionResult } from "@engine/ActionResult";
import { game } from "@engine/Game";
import { Spell,type StackAbility } from "@engine/GameObject";
import { GameEvent_ChangeCardZone } from "./GameEvent_ChangeCardZone";
import gameEventManager,{ GameEvent,GameEventType } from "./GameEventManager";

export class GameEvent_Counter extends GameEvent {
    type = GameEventType.Counter;

    constructor(readonly target: Spell | StackAbility) {
        super();
        this.label = `Counter ${target instanceof Spell ? target.logName : `${target.source.logName}'s ability`}`;
    }

    perform(): ActionResult {
        // CR 701.5a: Remove a countered spell or ability from the stack without resolving it.
        if (this.target.zone !== game.stack) return false;
        if (this.target instanceof Spell) {
            const move = new GameEvent_ChangeCardZone(this.target, this.target.owner.graveyard);
            move.effect = this.effect;
            return gameEventManager.performForPayment(move);
        }
        game.stack.onLeave(this.target);
        return true;
    }
}
