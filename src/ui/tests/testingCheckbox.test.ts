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
        const settings = { infiniteMana: false, manualGraveyardOrdering: false };
        for (const key of ["infiniteMana", "manualGraveyardOrdering"] as const)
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
        expect(first).toEqual({ infiniteMana: true, manualGraveyardOrdering: false });
        expect(load()).toEqual(first);
        expect(inputs.map(input => input.checked)).toEqual([true, false]);
        expect(changed).toHaveBeenCalledTimes(3);
    } finally {
        vi.unstubAllGlobals();
    }
});
