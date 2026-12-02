export enum AIMode {
    Decisions = "Decisions",
    Dynamic = "Dynamic",
    Responses = "Responses",
}

export type DecisionAPI = AIMode.Decisions | AIMode.Responses;

export enum DecisionRequestKind {
    TurnPlan = "turnPlan",
}

export enum DecisionModel {
    Luna = "gpt-6-luna",
    Sol = "gpt-6.2-sol",
}

export type DecisionExplanation = {
    turn: number;
    step: string;
    source?: string;
    prompt?: string;
    choice: string;
    reason: string;
};
