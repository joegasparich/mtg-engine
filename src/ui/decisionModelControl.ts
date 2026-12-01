import { AIMode,DecisionModel } from "~/ai/decisionModel.mjs";

function preference<T extends string>(title: string, key: string, options: [string, T][], initial: T) {
    const label = document.createElement("label");
    const select = document.createElement("select");
    for (const [name, value] of options) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = name;
        select.append(option);
    }
    select.value = initial;
    try {
        const saved = localStorage.getItem(key);
        if (options.some(([, value]) => value === saved)) select.value = saved;
    } catch { /* Storage is optional. */ }
    select.addEventListener("change", () => {
        try { localStorage.setItem(key, select.value); } catch { /* Apply for this game. */ }
    });
    label.append(title, select);
    return { label, value: () => select.value as T };
}

export function createAIControls() {
    const modeKey = "mtg-engine.aiMode";
    try {
        const oldKey = "mtg-engine.decisionModel";
        const saved = localStorage.getItem(oldKey);
        if (saved !== null) {
            if (localStorage.getItem(modeKey) === null) {
                const mode = saved === "gpt-6.1-terra" ? AIMode.Responses : saved === AIMode.Dynamic ? AIMode.Dynamic : AIMode.Decisions;
                localStorage.setItem(modeKey, mode);
            }
            localStorage.removeItem(oldKey);
        }
    } catch { /* Storage is optional. */ }
    const mode = preference("AI mode", modeKey, Object.values(AIMode).map(m => [m, m]), AIMode.Decisions);
    const model = preference("Responses model", "mtg-engine.responsesModel", Object.entries(DecisionModel), DecisionModel.Sol);
    return { labels: [mode.label, model.label], getMode: mode.value, getResponsesModel: model.value };
}
