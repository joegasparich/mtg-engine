import Game,{ game } from "@engine/Game";
import { DecisionModel } from "~/ai/decisionModel.mjs";
import { estimatedDecisionCostUSD } from "~/ai/decisionUsage";
import { ManaColour } from "@engine/mana";
import { addTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";
import { createDecisionUsageCounter,createPlayerStatusLabel } from "@ui/playerStatus";

test.each([[272_000, 0.02385], [272_001, 0.0477002]])("prices %i input tokens at the applicable per-request rate", (input, expected) => {
    // 40k cache reads, 10k writes and the remaining ordinary input. Decisions output is free.
    expect(estimatedDecisionCostUSD({ input_tokens: input, output_tokens: 5, total_tokens: input + 5,
        input_tokens_details: { cached_tokens: 40_000, cache_write_tokens: 10_000 } }, DecisionModel.Decisions)).toBeCloseTo(expected, 10);
});

test("the per-game counter totals reported usage and breaks out cache tokens within input", () => {
    const append = vi.fn();
    vi.stubGlobal("document", { createElement: () => ({ textContent: "", append }) });
    try {
        const counter = createDecisionUsageCounter();
        const [summary, breakdown] = append.mock.lastCall;
        expect(summary.textContent).toBe("AI tokens this game · 0 · est. $0.00");
        counter.recordUsage({ input_tokens: 80, output_tokens: 0, total_tokens: 80, input_tokens_details: { cached_tokens: 12, cache_write_tokens: 8 } }, DecisionModel.Decisions);
        counter.recordUsage({ input_tokens: 15, output_tokens: 2, total_tokens: 17 }, DecisionModel.Decisions);
        expect(summary.textContent).toBe("AI tokens this game · 97 · est. $0.000009");
        expect(breakdown.textContent).toContain("95 input · 2 output");
        expect(breakdown.textContent).toContain("12 cache read · 8 cache write");
        counter.recordUsage(undefined, DecisionModel.Decisions);
        expect(summary.textContent).toBe("AI tokens this game · 97+ · est. $0.000009+");
        expect(breakdown.textContent).toContain("Usage unavailable for 1 response");
    } finally { vi.unstubAllGlobals(); }
});

test("Channel immediately updates the displayed life total for each payment while the caster keeps priority", () => {
    Game.init();
    const caster = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    startMainPhase();
    const channel = addTestCard(cardData.find(card => card.name === "Channel"), caster, caster.hand);
    expect(game.stack.spellCast(caster, channel)).toBe(true);
    passPriorityRound();

    vi.stubGlobal("document", { createElement: () => ({ textContent: "", setAttribute: vi.fn() }) });
    try {
        const casterLabel = createPlayerStatusLabel(caster);
        const opponentLabel = createPlayerStatusLabel(opponent);
        const [action] = game.getSpecialActions(caster);
        expect(casterLabel.textContent).toBe("You · 20 life");
        for (const payments of [1, 2]) {
            game.takeSpecialAction(caster, action);
            expect(game.priorityPlayer).toBe(caster);
            expect(casterLabel.textContent).toBe(`You · ${20 - payments} life`);
            expect(caster.manaPool[ManaColour.Colourless]).toBe(payments);
            expect(opponentLabel.textContent).toBe("OpenAI · 20 life");
        }
    } finally {
        vi.unstubAllGlobals();
    }
});

test.each([[DecisionModel.Terra, 0.000199], [DecisionModel.Sol, 0.000398]])("includes billed output and cache rates for %s", (model, expected) => {
    expect(estimatedDecisionCostUSD({ input_tokens: 100, output_tokens: 20, total_tokens: 120,
        input_tokens_details: { cached_tokens: 5, cache_write_tokens: 15 } }, model)).toBeCloseTo(expected, 10);
});
