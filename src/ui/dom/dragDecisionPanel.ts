export function dragDecisionPanel(panel: HTMLElement, heading: HTMLElement) {
    let grab: { pointer: number; x: number; y: number } | undefined;
    heading.addEventListener("pointerdown", event => {
        if (event.button !== 0 || grab) return;
        const bounds = panel.getBoundingClientRect();
        grab = { pointer: event.pointerId, x: event.clientX - bounds.left - bounds.width / 2,
            y: event.clientY - bounds.top - bounds.height / 2 };
        heading.setPointerCapture(event.pointerId);
    });
    heading.addEventListener("pointermove", event => {
        if (grab?.pointer !== event.pointerId) return;
        panel.style.setProperty("--panel-x", `${event.clientX - grab.x}px`);
        panel.style.setProperty("--panel-y", `${event.clientY - grab.y}px`);
    });
    // Pointer capture ends on release or cancellation, including touch gestures.
    heading.addEventListener("lostpointercapture", () => { grab = undefined; });
}
