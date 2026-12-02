import type { prepareOpenAIDecision,prepareTurnPlan } from "../src/ai/openaiDecisions";

type Request = NonNullable<ReturnType<typeof prepareOpenAIDecision>["request"]>;
type Question = Request["questions"][number];

function responsesInput(request: Request | ReturnType<typeof prepareTurnPlan>) {
    return request.input.map(message => ({
        role: message.role,
        content: message.content.map(part => {
            if (part.type === "input_json") return { type: "input_text", text: JSON.stringify(part.data) };
            if (part.type !== "input_text" || typeof part.text !== "string") throw new Error("Expected game text.");
            return { type: "input_text", text: part.text,
                prompt_cache_breakpoint: "prompt_cache_breakpoint" in part ? { mode: "explicit" } : undefined };
        }),
    }));
}

export function responsesBody(request: Request, planning: boolean) {
    const question = request.questions[0];
    return {
        model: request.model, store: false, reasoning: { effort: "medium" },
        prompt_cache_options: request.prompt_cache_options,
        input: [
            ...responsesInput(request),
            { role: "developer", content: [
                question.instructions, "Select a listed option by its one-based number. Give a brief gameplay reason for that choice.",
                planning && "Keep a short scratchpad for future decisions. Name the card, when to play it, and any condition or mana to hold. For example: use an instant on the opponent’s end step, or hold removal until a specific threat appears. Return null to keep your notes, a replacement string to revise them, or an empty string to clear completed plans.",
                JSON.stringify(question.choices),
            ].filter(Boolean).join("\n") },
        ],
        text: { format: { type: "json_schema", name: "game_choice", strict: true, schema: {
            type: "object", properties: { option: { type: "integer" }, reason: { type: "string" },
                ...(planning ? { scratchpad: { type: ["string", "null"] } } : {}) },
            required: planning ? ["option", "reason", "scratchpad"] : ["option", "reason"], additionalProperties: false,
        } } },
    };
}

export function turnPlanBody(request: ReturnType<typeof prepareTurnPlan>) {
    return {
        model: request.model, store: false, reasoning: { effort: "medium" },
        prompt_cache_options: request.prompt_cache_options, input: responsesInput(request),
        text: { format: { type: "json_schema", name: "turn_plan", strict: true, schema: {
            type: "object", properties: { scratchpad: { type: "string" } },
            required: ["scratchpad"], additionalProperties: false,
        } } },
    };
}

type OutputItem = { type: string; role?: string; phase?: string; content?: { type: string; text?: string }[] };

export function responsesJSON(result: { status?: string; output?: OutputItem[] }) {
    if (result.status !== "completed" || !Array.isArray(result.output)) return;
    const parts = result.output.filter(item => item.type === "message" && item.role === "assistant" && item.phase !== "commentary")
        .flatMap(item => item.content ?? []);
    if (parts.length !== 1 || parts[0].type !== "output_text") return;
    try { return JSON.parse(parts[0].text); }
    catch { /* Ignore incomplete or malformed output. */ }
}

export function responsesAnswer(result: Parameters<typeof responsesJSON>[0], question: Question, planning: boolean) {
    const answer = responsesJSON(result);
    if (!Number.isInteger(answer?.option) || typeof answer.reason !== "string" || !answer.reason.trim()) return;
    if (planning && answer.scratchpad !== null && typeof answer.scratchpad !== "string") return;
    const choice = question.choices[answer.option - 1];
    if (choice) return { type: "choice", name: question.name, choice: choice.value, reason: answer.reason.trim(), scratchpad: planning ? answer.scratchpad : undefined };
}
