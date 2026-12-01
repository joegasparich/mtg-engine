export function createTestingCheckbox<K extends string>(
    text: string, settings: Record<K, boolean>, key: K, onChange?: () => void,
) {
    const input = document.createElement("input");
    input.type = "checkbox";
    const storageKey = `mtg-engine.testing.${key}`;
    try {
        const saved = localStorage.getItem(storageKey);
        if (saved === "true" || saved === "false") settings[key] = saved === "true";
    } catch { /* Storage can be unavailable in restricted browser sessions. */ }
    input.checked = settings[key];

    input.addEventListener("change", () => {
        settings[key] = input.checked;
        try {
            localStorage.setItem(storageKey, String(input.checked));
        } catch { /* The setting still applies to the current game. */ }
        onChange?.();
    });
    const label = document.createElement("label");
    label.className = "testing-toggle";
    label.append(input, text);
    return label;
}
