import { ActionTarget } from "@engine/actions/PlayerActionManager";
import { CardObject } from "@engine/GameObject";
import Player from "@engine/Player";
import type { PriorityPhases } from "~/defs";

export abstract class PlayerAction<T extends CardObject = CardObject> {
    object: T;
    targets: ActionTarget[] | null;

    constructor(object: T, readonly priorityPhases?: PriorityPhases) {
        this.object = object;
    }

    label(): string {
        return "";
    }

    abstract perform(owner: Player, targets?: ActionTarget[]): void;
}