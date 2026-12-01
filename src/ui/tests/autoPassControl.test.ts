import Player,{ AutoPassMode } from "@engine/Player";
import { createAutoPassControls } from "@ui/autoPassControl";

test.each([false, true])("Skip priority overrides Smart priority across reloads (previous controls saved: %s)", previous => {
    const saved = new Map<string, string>();
    if (previous) saved.set("mtg-engine.autoPassMode", AutoPassMode.Smart);
    vi.stubGlobal("localStorage", {
        getItem: (key: string) => saved.get(key) ?? null,
        removeItem: (key: string) => saved.delete(key),
        setItem: (key: string, value: string) => saved.set(key, value),
    });
    class Input extends EventTarget {
        checked = false;
        toggle() {
            this.checked = !this.checked;
            this.dispatchEvent(new Event("change"));
        }
    }
    const inputs: Input[] = [];
    vi.stubGlobal("document", { createElement: (tag: string) => {
        if (tag === "label") return { append: vi.fn() };
        const input = new Input();
        inputs.push(input);
        return input;
    } });
    try {
        const changed = vi.fn();
        const player = new Player(0, []);
        createAutoPassControls(player, changed);
        const [skip, smart] = inputs;
        expect([skip.checked, smart.checked]).toEqual([previous, previous]);
        if (!previous) {
            expect(player.autoPassMode).toBe(AutoPassMode.None);
            smart.toggle();
            expect(player.autoPassMode).toBe(AutoPassMode.Smart);
            skip.toggle();
        }
        expect(player.autoPassMode).toBe(AutoPassMode.All);

        const next = new Player(0, []);
        createAutoPassControls(next, changed);
        expect(inputs.slice(2).map(input => input.checked)).toEqual([true, true]);
        expect(next.autoPassMode).toBe(AutoPassMode.All);
        inputs[3].toggle();
        expect(next.autoPassMode).toBe(AutoPassMode.All);
        inputs[3].toggle();
        inputs[2].toggle();
        expect(next.autoPassMode).toBe(AutoPassMode.Smart);
        inputs[3].toggle();
        expect(next.autoPassMode).toBe(AutoPassMode.None);
        expect(changed).toHaveBeenCalledTimes(previous ? 4 : 6);
    } finally { vi.unstubAllGlobals(); }
});
