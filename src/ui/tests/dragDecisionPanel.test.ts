import { dragDecisionPanel } from "@ui/dom/dragDecisionPanel";

test("dragging a decision heading preserves the grab point and stops when capture ends", () => {
    const heading = Object.assign(new EventTarget(), { setPointerCapture: vi.fn() });
    const style = new Map<string, string>();
    const panel = { getBoundingClientRect: () => ({ left: 100, top: 50, width: 200, height: 100 }),
        style: { setProperty: (key: string, value: string) => style.set(key, value) } };
    dragDecisionPanel(panel as unknown as HTMLElement, heading as unknown as HTMLElement);
    const send = (type: string, pointerId: number, clientX: number, clientY: number) =>
        heading.dispatchEvent(Object.assign(new Event(type), { pointerId, button: 0, clientX, clientY }));

    send("pointerdown", 1, 120, 65);
    expect(heading.setPointerCapture).toHaveBeenCalledWith(1);
    send("pointermove", 2, 500, 500);
    expect(style.size).toBe(0);
    send("pointermove", 1, 145, 105);
    expect(Object.fromEntries(style)).toEqual({ "--panel-x": "225px", "--panel-y": "140px" });
    send("lostpointercapture", 1, 145, 105);
    send("pointermove", 1, 200, 200);
    expect(style.get("--panel-x")).toBe("225px");
});
