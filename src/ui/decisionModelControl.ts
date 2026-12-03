import { AIMode,DecisionModel,defaultResponsesModel } from "~/ai/decisionModel.mjs";
import { selectPreference } from "@ui/selectPreference";

function preference<T extends string>(title: string, key: string, options: [string, T][], initial: T) {
    const label = document.createElement("label");
    const select = document.createElement("select");
    const value = selectPreference(select, key, options, initial);
    label.append(title, select);
    return { label, select, value };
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
    const model = preference("Responses model", "mtg-engine.responsesModel", Object.entries(DecisionModel), defaultResponsesModel);
    return { labels: [mode.label, model.label], getMode: mode.value, getResponsesModel: model.value,
        setMode: (value: AIMode) => { mode.select.value = value; } };
}
