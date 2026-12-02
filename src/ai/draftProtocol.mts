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

export type DraftPlan = { archetype: string; colours: readonly CardColour[] };

export type DraftRequest = {
    model: DecisionModel;
    plan?: DraftPlan;
    pool: readonly DraftCardDescription[];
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
