import { DraftSpeed,waitForDraftSpeed } from "@ui/draftSpeed";

function speedControl(value: DraftSpeed) {
    return Object.assign(new EventTarget(), { value }) as unknown as HTMLSelectElement;
}

test.each([DraftSpeed.FiveSeconds, DraftSpeed.TwoSeconds, DraftSpeed.OneSecond])(
    "each pack is shown for at least %s seconds, including the time already spent choosing", async pace => {
        vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
        try {
            const speed = speedControl(pace);
            const opened = performance.now();
            await vi.advanceTimersByTimeAsync(300);
            const ready = vi.fn();
            const waiting = waitForDraftSpeed(opened, speed, () => pace).then(ready);
            await vi.advanceTimersByTimeAsync(Number(pace) * 1000 - 301);
            expect(ready).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(1);
            await waiting;
            expect(ready).toHaveBeenCalledOnce();
        } finally { vi.useRealTimers(); }
    },
);

test("switching to Fastest releases the current pick without waiting for the old delay", async () => {
    vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
    try {
        const speed = speedControl(DraftSpeed.FiveSeconds);
        const ready = vi.fn();
        const waiting = waitForDraftSpeed(performance.now(), speed, () => speed.value as DraftSpeed).then(ready);
        await vi.advanceTimersByTimeAsync(250);
        expect(ready).not.toHaveBeenCalled();
        speed.value = DraftSpeed.Fastest;
        speed.dispatchEvent(new Event("change"));
        await vi.advanceTimersByTimeAsync(0);
        await waiting;
        expect(ready).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
});
