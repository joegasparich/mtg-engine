import { DecisionModel,dynamicModel } from "~/ai/decisionModel.mjs";
import { createDecisionModelControl } from "@ui/decisionModelControl";

test("the AI model defaults to Decisions and restores the selected Responses model", () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", {
        getItem: (key: string) => saved.get(key), setItem: (key: string, value: string) => saved.set(key, value),
    });
    const select = Object.assign(new EventTarget(), { value: "", selectedIndex: 0, append: vi.fn() });
    vi.stubGlobal("document", { createElement: (tag: string) => tag === "select" ? select : { append: vi.fn() } });
    try {
        const control = createDecisionModelControl();
        expect(control.getModel()).toBe(DecisionModel.Decisions);
        expect(select.append.mock.calls.map(([option]) => option.value)).toEqual([DecisionModel.Decisions, dynamicModel, DecisionModel.Responses]);
        expect(select.append.mock.calls.map(([option]) => option.textContent)).toEqual(["Decisions", "Dynamic", "Responses"]);
        select.selectedIndex = 2;
        select.dispatchEvent(new Event("change"));
        expect(control.getModel()).toBe(DecisionModel.Responses);
        expect(createDecisionModelControl().getModel()).toBe(DecisionModel.Responses);
        expect(select.value).toBe(DecisionModel.Responses);
        select.selectedIndex = 1;
        select.dispatchEvent(new Event("change"));
        expect(control.getModel()).toBe(dynamicModel);
        expect(createDecisionModelControl().getModel()).toBe(dynamicModel);
    } finally { vi.unstubAllGlobals(); }
});
