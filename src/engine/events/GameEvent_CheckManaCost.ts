import type { CardObject } from "@engine/GameObject";
import { readCardState } from "@engine/CardState";
import { ManaColour,type ManaCost,ManaUtility } from "@engine/mana";
import gameEventManager,{ GameEvent,GameEventType } from "./GameEventManager";

export enum ManaCostAction {
    CastSpell = "CastSpell",
    ActivateAbility = "ActivateAbility",
    TakeSpecialAction = "TakeSpecialAction",
}

export class GameEvent_CheckManaCost extends GameEvent {
    type = GameEventType.CheckManaCost;
    label = "";
    genericReduction = 0;

    private constructor(readonly action: ManaCostAction, readonly source: CardObject, readonly cost: ManaCost, readonly targetCount: number) {
        super();
    }

    static total(action: ManaCostAction, source: CardObject, cost: ManaCost, targetCount = 0): ManaCost {
        // 601.2f, 602.2b: Determine the total before activating mana abilities or paying any costs.
        const check = new GameEvent_CheckManaCost(action, source, cost, targetCount);
        gameEventManager.checkEvent(check);
        check.cost[ManaColour.Generic] = Math.max(0, check.cost[ManaColour.Generic] - check.genericReduction);
        return check.cost;
    }

    static forSpell(source: CardObject, x = 0, targetCount = 0) {
        // 107.4b: A restriction on spending mana for X applies only to that portion.
        const cost = ManaUtility.withX(source.cost ?? [0, 0, 0, 0, 0, 0, 0], source.variableManaSymbols, x, source.xPaymentColour);
        const spell = readCardState(source, ManaUtility.getManaValue(cost));
        return Object.assign(this.total(ManaCostAction.CastSpell, source, cost, targetCount), { spell });
    }
}
