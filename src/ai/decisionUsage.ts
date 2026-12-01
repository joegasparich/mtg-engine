import { DecisionModel } from "./decisionModel.mjs";

export type DecisionUsage = {
    input_tokens: number;
    output_tokens: number;
    total_tokens: number;
    input_tokens_details?: { cached_tokens: number; cache_write_tokens: number };
};

// Global standard USD per million tokens, with 30-minute cache retention.
// https://developers.openai.com/api/docs/pricing and /api/docs/guides/decisions
const rates = {
    [DecisionModel.Decisions]: { input: 0.10, read: 0.01, write: 0.125, output: 0 },
    [DecisionModel.Terra]: { input: 1, read: 0.05, write: 1.25, output: 5 },
    [DecisionModel.Sol]: { input: 2, read: 0.10, write: 2.50, output: 10 },
};

export function estimatedDecisionCostUSD(usage: DecisionUsage, model: DecisionModel) {
    const reads = usage.input_tokens_details?.cached_tokens ?? 0;
    const writes = usage.input_tokens_details?.cache_write_tokens ?? 0;
    const ordinaryInput = usage.input_tokens - reads - writes;
    const rate = rates[model];
    const longContext = usage.input_tokens > 272_000;
    const inputCost = (ordinaryInput * rate.input + reads * rate.read + writes * rate.write) * (longContext ? 2 : 1);
    return (inputCost + usage.output_tokens * rate.output * (longContext ? 1.5 : 1)) / 1_000_000;
}
