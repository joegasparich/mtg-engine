import type { DecisionModel } from "./decisionModel.mjs";
import type { CardColour } from "../defs";

export enum DraftDecisionKind {
    Pick = "pick",
    Build = "build",
}

export type DraftCardDescription = {
    id: number;
    name: string;
    cost: string;
    type: string;
    stats?: string;
    rules: string;
};

export type DraftPlan = {
    archetype: string;
    colours: readonly CardColour[];
    strategy: string;
};

export type DraftRequest = {
    model: DecisionModel;
    plan?: DraftPlan;
    pool: readonly DraftCardDescription[];
    /** Nonland picks at mana values 0 through 6, followed by 7 or more. */
    manaCurve: readonly number[];
} & ({
    kind: DraftDecisionKind.Pick;
    round: number;
    rounds: number;
    pick: number;
    set: string;
    pack: readonly DraftCardDescription[];
} | {
    kind: DraftDecisionKind.Build;
});
