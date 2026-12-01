import { afterSuccess,type ActionResult } from "@engine/ActionResult";
import type { CastingPayment,PlayInstruction } from "@engine/CastingCost";
import type { ActionTarget } from "@engine/actions";
import { CardObject } from "@engine/GameObject";
import { GameEvent,GameEventType } from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import Player from "@engine/Player";

export class GameEvent_CastSpell extends GameEvent {
    type = GameEventType.CastSpell;

    caster: Player;
    handObject: CardObject;

    constructor(caster: Player, handObject: CardObject, readonly targets: readonly ActionTarget[] = [],
        readonly chosenX = 0, readonly chosenMode?: number, readonly payment?: CastingPayment, readonly instruction?: PlayInstruction) {
        super();

        this.caster = caster;
        this.handObject = handObject;

        const variableCost = !instruction?.faceDown && handObject.variableManaSymbols ? ` with X = ${chosenX}` : "";
        this.label = `Player ${this.caster.id} cast ${instruction?.faceDown ? "a face-down creature" : this.handObject.logName}${variableCost}`;
    }

    perform(): ActionResult {
        if (this.handObject.owner !== this.caster || !this.handObject.withCastingX(this.chosenX, () => this.handObject.canPlay(this.instruction)))
            return false;

        const cast = game.stack.spellCast(this.caster, this.handObject, this.targets, this.chosenX, this.chosenMode, this.payment, this.instruction);
        return afterSuccess(cast, () => {
            if (!this.instruction) game.notePriorityAction();
            return true;
        });
    }
}
