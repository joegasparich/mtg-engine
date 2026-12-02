import type { CardObject,Permanent } from "@engine/GameObject";
import type Player from "@engine/Player";
import { GameEvent,GameEventType } from "./GameEventManager";

export enum TargetingSource {
    Spell,
    Ability,
}

export class GameEvent_CheckTarget extends GameEvent {
    type = GameEventType.CheckTarget;
    label = "";

    constructor(readonly source: CardObject, readonly target: CardObject, readonly sourceKind = TargetingSource.Spell) {
        super();
    }
}

export class GameEvent_CheckAttachment extends GameEvent {
    type = GameEventType.CheckAttachment;
    label = "";

    constructor(readonly attachment: CardObject, readonly recipient: CardObject) {
        super();
    }
}

export class GameEvent_DeclareAttacker extends GameEvent {
    type = GameEventType.DeclareAttacker;
    label = "";

    constructor(readonly attacker: Permanent, readonly defender: Player | null = null) {
        super();
    }
}

export enum SummoningSicknessAction {
    Attack = "Attack",
    PayTapCost = "PayTapCost",
}

export class GameEvent_CheckSummoningSickness extends GameEvent {
    type = GameEventType.CheckSummoningSickness;

    constructor(readonly creature: Permanent, readonly action: SummoningSicknessAction) {
        super();
    }
}

export class GameEvent_DeclareBlocker extends GameEvent {
    type = GameEventType.DeclareBlocker;
    label = "";

    constructor(readonly blocker: Permanent, readonly attacker: Permanent) {
        super();
    }
}

export class GameEvent_CheckBlockLimit extends GameEvent {
    type = GameEventType.CheckBlockLimit;
    label = "";
    maxAttackers = 1;

    constructor(readonly blocker: Permanent) {
        super();
    }
}

export class GameEvent_CheckRequiredAttack extends GameEvent {
    type = GameEventType.CheckRequiredAttack;
    label = "";
    required = false;

    constructor(readonly attacker: Permanent) {
        super();
    }
}

export class GameEvent_CheckRequiredBlock extends GameEvent {
    type = GameEventType.CheckRequiredBlock;
    label = "";
    requirements = 0;

    constructor(readonly blocker: Permanent, readonly attacker: Permanent) {
        super();
    }
}
