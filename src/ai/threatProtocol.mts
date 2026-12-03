import { AIMode,DecisionModel,DecisionRequestKind } from "./decisionModel.mjs";
import type { DecisionUsage } from "./decisionUsage";

export const maxThreatQuestions = 400;
export const threatGuidance = "When present, threatScore is a 0–100 estimate from the public board at the start of this turn. Weigh it with the current board and your legal options.";

export type ThreatAssessment = {
    turn: number;
    players: Record<number, number | null>;
    permanents: Record<number, number | null>;
};

type ScoreLevel = { label: string; description: string };

export type ThreatAssessmentRequest = {
    kind: DecisionRequestKind.ThreatAssessment;
    api: AIMode.Decisions;
    model: DecisionModel.Luna;
    input: string;
    questions: readonly {
        type: "score";
        name: string;
        instructions: string;
        levels: readonly ScoreLevel[];
    }[];
};

export type ThreatAssessmentResponse = {
    answers?: readonly { type: string; name: string | null; score?: number }[];
    usage?: DecisionUsage;
};

export function threatAssessmentBody(request: ThreatAssessmentRequest) {
    if (request.api !== AIMode.Decisions || request.model !== DecisionModel.Luna || typeof request.input !== "string"
        || !Array.isArray(request.questions) || !request.questions.length || request.questions.length > maxThreatQuestions
        || !request.questions.every(question => question?.type === "score" && typeof question.name === "string"
            && typeof question.instructions === "string" && Array.isArray(question.levels)
            && question.levels.length >= 2 && question.levels.length <= 10
            && question.levels.every((level: ScoreLevel) => typeof level?.label === "string" && typeof level.description === "string"))
        || new Set(request.questions.map(question => question.name)).size !== request.questions.length) return;
    return { model: request.model, input: request.input, questions: request.questions };
}
