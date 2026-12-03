export enum AIMode {
    Decisions = "Decisions",
    Dynamic = "Dynamic",
    Responses = "Responses",
}

export type DecisionAPI = AIMode.Decisions | AIMode.Responses;

export enum DecisionRequestKind {
    TurnPlan = "turnPlan",
    ThreatAssessment = "threatAssessment",
}

export enum DecisionModel {
    Luna = "gpt-6-luna",
    Sol = "gpt-6.2-sol",
}

export const defaultResponsesModel = DecisionModel.Luna;

export type DecisionExplanation = {
    turn: number;
    step: string;
    source?: string;
    prompt?: string;
    choice: string;
    reason: string;
};
