import { AIMode,DecisionModel } from "~/ai/decisionModel.mjs";
import { createAIControls } from "@ui/decisionModelControl";

test("AI mode and Responses model persist independently", () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => saved.get(key) ?? null, removeItem: (key: string) => saved.delete(key), setItem: (key: string, value: string) => saved.set(key, value) });
    const selects: (EventTarget & { value: string })[] = [];
    vi.stubGlobal("document", { createElement: (tag: string) => {
        const element = Object.assign(new EventTarget(), { value: "", append: vi.fn() });
        if (tag === "select") selects.push(element);
        return element;
    } });
    try {
        const controls = createAIControls();
        expect(controls.getMode()).toBe(AIMode.Decisions);
        expect(controls.getResponsesModel()).toBe(DecisionModel.Sol);
        selects[0].value = AIMode.Dynamic;
        selects[1].value = DecisionModel.Luna;
        selects.forEach(select => select.dispatchEvent(new Event("change")));
        const restored = createAIControls();
        expect(restored.getMode()).toBe(AIMode.Dynamic);
        expect(restored.getResponsesModel()).toBe(DecisionModel.Luna);
        saved.delete("mtg-engine.aiMode");
        saved.set("mtg-engine.decisionModel", "gpt-6.1-terra");
        expect(createAIControls().getMode()).toBe(AIMode.Responses);
        expect(saved.has("mtg-engine.decisionModel")).toBe(false);
    } finally { vi.unstubAllGlobals(); }
});
