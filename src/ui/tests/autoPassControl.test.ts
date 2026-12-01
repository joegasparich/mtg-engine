import Player,{ AutoPassMode } from "@engine/Player";
import { createAutoPassControl } from "@ui/autoPassControl";

test("auto-pass offers three modes, applies changes immediately and restores the selection", () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", {
        getItem: (key: string) => saved.get(key),
        setItem: (key: string, value: string) => saved.set(key, value),
    });
    const select = Object.assign(new EventTarget(), { value: "", selectedIndex: 0, append: vi.fn() });
    vi.stubGlobal("document", { createElement: (tag: string) =>
        tag === "select" ? select : { append: vi.fn() } });
    try {
        const changed = vi.fn();
        const player = new Player(0, []);
        createAutoPassControl(player, changed);
        expect(select.value).toBe(AutoPassMode.None);
        expect(select.append.mock.calls.map(([option]) => option.value)).toEqual(["None", "Smart", "All"]);
        select.selectedIndex = 1;
        select.dispatchEvent(new Event("change"));
        expect(player.autoPassMode).toBe(AutoPassMode.Smart);

        const nextGamePlayer = new Player(0, []);
        createAutoPassControl(nextGamePlayer, changed);
        expect(nextGamePlayer.autoPassMode).toBe(AutoPassMode.Smart);
        expect(select.value).toBe(AutoPassMode.Smart);
        expect(changed).toHaveBeenCalledTimes(1);
    } finally {
        vi.unstubAllGlobals();
    }
});
