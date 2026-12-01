export enum DecisionModel {
    Decisions = "gpt-6-luna",
    Responses = "gpt-6.1-terra",
}

export const dynamicModel = "Dynamic";
export type DecisionModelSelection = DecisionModel | typeof dynamicModel;

export type DecisionExplanation = {
    turn: number;
    step: string;
    source?: string;
    prompt?: string;
    choice: string;
    reason: string;
};
