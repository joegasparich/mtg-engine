import { afterSuccess,type ActionResult } from "@engine/ActionResult";
import type { CastingPayment,PlayInstruction } from "@engine/CastingCost";
import type { ActionTarget } from "@engine/actions";
import { CardObject } from "@engine/GameObject";
import { GameEvent,GameEventType } from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import Player from "@engine/Player";

export class GameEvent_CastSpell extends GameEvent {
    type = GameEventType.CastSpell;

    constructor(readonly caster: Player, readonly card: CardObject, readonly targets: readonly ActionTarget[] = [],
        readonly chosenX = 0, readonly chosenMode?: number, readonly payment?: CastingPayment, readonly instruction?: PlayInstruction) {
        super();

        const variableCost = !instruction?.faceDown && card.variableManaSymbols ? ` with X = ${chosenX}` : "";
        this.label = `Player ${caster.id} cast ${instruction?.faceDown ? "a face-down creature" : card.logName}${variableCost}`;
    }

    perform(): ActionResult {
        if (this.card.owner !== this.caster || !this.card.withCastingX(this.chosenX, () => this.card.canPlay(this.instruction)))
            return false;

        const cast = game.stack.spellCast(this.caster, this.card, this.targets, this.chosenX, this.chosenMode, this.payment, this.instruction);
        return afterSuccess(cast, () => {
            if (!this.instruction) game.notePriorityAction();
            return true;
        });
    }
}
