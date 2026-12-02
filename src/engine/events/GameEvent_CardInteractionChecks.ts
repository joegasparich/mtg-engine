import type { CardObject,Permanent } from "@engine/GameObject";
import type Player from "@engine/Player";
import type { BasicLandType,CardPredicate,NonbasicLandType } from "~/defs";
import { GameEvent,GameEventType } from "./GameEventManager";

export enum TargetingSource {
    Spell,
    Ability,
}

export class GameEvent_CheckPlayCard extends GameEvent {
    type = GameEventType.CheckPlayCard;
    label = "";

    constructor(readonly card: CardObject) { super(); }
}

export class GameEvent_CheckTarget extends GameEvent {
    type = GameEventType.CheckTarget;
    label = "";

    constructor(readonly source: CardObject, readonly target: CardObject, readonly sourceKind = TargetingSource.Spell,
        readonly targetPredicate?: CardPredicate) {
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

export class GameEvent_EnterUntapped extends GameEvent {
    type = GameEventType.EnterUntapped;

    constructor(readonly permanent: Permanent) {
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

export class GameEvent_CheckLandSubtypeBlockRestriction extends GameEvent {
    type = GameEventType.CheckLandSubtypeBlockRestriction;

    constructor(readonly attacker: Permanent, readonly blocker: Permanent, readonly landType: BasicLandType | NonbasicLandType) {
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

export enum CombatDeclarationKind {
    Attack = "Attack",
    Block = "Block",
}

export class GameEvent_CheckCombatDeclarationLimit extends GameEvent {
    type = GameEventType.CheckCombatDeclarationLimit;
    label = "";
    maxCreatures = Infinity;

    constructor(readonly declaration: CombatDeclarationKind) { super(); }
}

export class GameEvent_CheckRequiredAttack extends GameEvent {
    type = GameEventType.CheckRequiredAttack;
    label = "";
    requirements = 0;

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
export class GameEvent_CheckAttackBand extends GameEvent {
    type = GameEventType.CheckAttackBand;
    allowed = false;

    constructor(readonly members: ReadonlySet<Permanent>) {
        super();
    }
}
