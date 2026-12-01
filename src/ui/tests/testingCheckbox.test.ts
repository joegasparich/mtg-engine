import { createTestingCheckbox } from "@ui/testingCheckbox";

test("reloading restores each checkbox and its game setting without firing change callbacks", () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", {
        getItem: (key: string) => saved.get(key) ?? null,
        setItem: (key: string, value: string) => saved.set(key, value),
    });
    class Input extends EventTarget { checked = false; }
    const inputs: Input[] = [];
    vi.stubGlobal("document", { createElement: (tag: string) => {
        if (tag === "label") return { append: vi.fn() };
        const input = new Input();
        inputs.push(input);
        return input;
    } });
    const changed = vi.fn();
    const load = () => {
        inputs.length = 0;
        const settings = { infiniteMana: false, autoPassPriority: false, manualGraveyardOrdering: false };
        for (const key of ["infiniteMana", "autoPassPriority", "manualGraveyardOrdering"] as const)
            createTestingCheckbox(key, settings, key, changed);
        return settings;
    };
    try {
        const first = load();
        for (const input of inputs) {
            input.checked = true;
            input.dispatchEvent(new Event("change"));
        }
        inputs[1].checked = false;
        inputs[1].dispatchEvent(new Event("change"));
        expect(first).toEqual({ infiniteMana: true, autoPassPriority: false, manualGraveyardOrdering: true });
        expect(load()).toEqual(first);
        expect(inputs.map(input => input.checked)).toEqual([true, false, true]);
        expect(changed).toHaveBeenCalledTimes(4);
    } finally {
        vi.unstubAllGlobals();
    }
});
