export enum DecisionModel {
    Decisions = "gpt-6-luna",
    Terra = "gpt-6.1-terra",
    Sol = "gpt-6.2-sol",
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
