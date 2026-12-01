import { DecisionModel,dynamicModel,type DecisionModelSelection } from "~/ai/decisionModel.mjs";

export function createDecisionModelControl() {
    const key = "mtg-engine.decisionModel";
    const models: [string, DecisionModelSelection][] = [
        ["Decisions", DecisionModel.Decisions], [dynamicModel, dynamicModel], ["Responses", DecisionModel.Responses],
    ];
    let model: DecisionModelSelection = DecisionModel.Decisions;
    try {
        const saved = localStorage.getItem(key);
        model = models.find(([, value]) => value === saved)?.[1] ?? model;
    } catch { /* Storage is optional. */ }

    const label = document.createElement("label");
    const select = document.createElement("select");
    for (const [name, value] of models) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = name;
        select.append(option);
    }
    select.value = model;
    select.addEventListener("change", () => {
        model = models[select.selectedIndex][1];
        try { localStorage.setItem(key, model); } catch { /* The selection applies to this game. */ }
    });
    label.append("AI model", select);
    return { label, getModel: () => model };
}
