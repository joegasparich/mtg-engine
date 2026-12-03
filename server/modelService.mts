import { AIMode,DecisionModel,DecisionRequestKind } from "../src/ai/decisionModel.mjs";
import { responsesAnswer,responsesBody,responsesJSON,turnPlanBody } from "./responses.mjs";
import { tableChatAnswer,tableChatBody } from "./tableChat.mjs";
import { draftBody } from "./draft.mjs";
import type { prepareOpenAIDecision,prepareTurnPlan } from "../src/ai/openaiDecisions";
import type { DraftRequest } from "../src/ai/draftProtocol.mjs";
import type { TableChatRequest } from "../src/ai/tableChat";
import { threatAssessmentBody,type ThreatAssessmentRequest } from "../src/ai/threatProtocol.mjs";
import { compactModelInput } from "../src/ai/modelInput.mjs";

type DecisionRequest = NonNullable<ReturnType<typeof prepareOpenAIDecision>["request"]>;

function decisionsInput(input: DecisionRequest["input"]) {
    return input.map(message => !Array.isArray(message?.content) ? message : {
        ...message, content: message.content.map(part => {
            if (part?.type !== "input_json" || !part.data || typeof part.data !== "object") return part;
            const data = compactModelInput(part.data);
            // Keep the complete JSON together when a large board exceeds a structured input part's limits.
            let values = 0;
            const json = JSON.stringify(data, (_key, value) => { values++; return value; });
            return values > 10_000 || Buffer.byteLength(json) > 256 * 1024 ? { type: "input_text", text: json } : { ...part, data };
        }),
    });
}

export enum ModelRoute {
    Decisions = "/api/decisions",
    Draft = "/api/draft",
    TableChat = "/api/table-chat",
}

export async function callModel(route: ModelRoute, payload: unknown, getKey: () => string,
    send: typeof fetch = fetch, signal?: AbortSignal) {
    const request = payload as DecisionRequest;
    const draft = route === ModelRoute.Draft;
    const tableChat = route === ModelRoute.TableChat;
    const reply = <T,>(status: number, data: T) => ({ status, data });
    const key = getKey();
    if (!key) return reply(503, { error: "Set OPENAI_API_KEY in the project's .env.local, then retry." });
    const decisions = !draft && !tableChat && request?.api === AIMode.Decisions;
    const planRequest = payload as ReturnType<typeof prepareTurnPlan>;
    const turnPlan = !draft && !tableChat && planRequest?.kind === DecisionRequestKind.TurnPlan;
    const assessmentRequest = payload as ThreatAssessmentRequest;
    const threatAssessment = !draft && !tableChat && assessmentRequest?.kind === DecisionRequestKind.ThreatAssessment;
    let planning = false;
    let body;
    if (draft) {
        body = draftBody(payload as DraftRequest);
        if (!body) return reply(400, { error: "Expected a draft pick or deck-building request." });
    } else if (tableChat) {
        body = tableChatBody(payload as TableChatRequest);
        if (!body) return reply(400, { error: "Expected a table chat request." });
    } else if (threatAssessment) {
        body = threatAssessmentBody(assessmentRequest);
        if (!body) return reply(400, { error: "Expected a batch of threat score questions." });
    } else if (turnPlan) {
        if (request.api !== AIMode.Responses || !Object.values(DecisionModel).includes(request.model))
            return reply(400, { error: "Expected a Responses model for turn planning." });
        try { body = turnPlanBody(planRequest); }
        catch { return reply(400, { error: "Invalid game input for turn planning." }); }
    } else {
        const validModel = decisions ? request.model === DecisionModel.Luna
            : request?.api === AIMode.Responses && Object.values(DecisionModel).includes(request.model);
        if (!validModel || !Array.isArray(request.input) || request.questions?.length !== 1 || request.questions[0]?.type !== "choice")
            return reply(400, { error: "Expected one fixed-choice game decision." });
        if (decisions) {
            body = { model: request.model, input: decisionsInput(request.input), questions: request.questions };
        } else {
            if (!Array.isArray(request.questions[0].choices) || !request.questions[0].choices.length)
                return reply(400, { error: "Expected numbered game choices." });
            planning = request.planning === true;
            try { body = responsesBody(request, planning); }
            catch { return reply(400, { error: "Invalid game input for the Responses API." }); }
        }
    }
    try {
        const response = await send(`https://api.openai.com/v1/${decisions ? "decisions" : "responses"}`, {
            method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal: AbortSignal.any([AbortSignal.timeout(draft ? 30_000 : tableChat ? 25_000 : decisions ? 45_000 : 180_000), ...signal ? [signal] : []]),
        });
        if (!response.ok) {
            const reason = response.status === 401 || response.status === 403 ? "Check the API key and model access."
                : response.status === 429 ? "Check your quota or retry in a moment." : "Retry the decision.";
            return reply(response.status, { error: `OpenAI returned HTTP ${response.status}. ${reason}` });
        }
        const result = await response.json();
        if (draft) return reply(200, { answer: responsesJSON(result), usage: result.usage });
        if (tableChat) {
            const answer = tableChatAnswer(result, payload as TableChatRequest);
            return answer ? reply(200, { ...answer, usage: result.usage })
                : reply(502, { error: "OpenAI returned an invalid table chat reply." });
        }
        if (turnPlan) {
            const scratchpad = responsesJSON(result)?.scratchpad;
            return typeof scratchpad === "string" && scratchpad.trim()
                ? reply(200, { scratchpad, usage: result.usage })
                : reply(502, { error: "OpenAI returned an invalid turn plan." });
        }
        if (decisions) return reply(200, { answers: result.answers, usage: result.usage });
        const answer = responsesAnswer(result, request.questions[0], planning);
        return reply(200, { answers: answer ? [answer] : [], usage: result.usage });
    } catch {
        return reply(502, { error: "The playtest server could not reach OpenAI. Retry the decision." });
    }
}
