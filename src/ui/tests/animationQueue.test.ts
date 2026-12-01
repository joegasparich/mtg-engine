import { AnimationQueue,atPlayback } from "@ui/animationQueue";

test("short simultaneous animations finish once, with excess frame time carried into the next batch", () => {
    const queue = new AnimationQueue(() => false);
    const short = vi.fn(), long = vi.fn(), after = vi.fn();
    queue.enqueue({ duration: 50, start: () => short }, { duration: 80, start: () => long });
    queue.enqueue({ duration: 100, start: () => after });
    queue.advance(60);
    expect(short.mock.calls.flat()).toEqual([0, 1]);
    expect(long).toHaveBeenLastCalledWith(0.75);
    expect(after).not.toHaveBeenCalled();
    queue.advance(45);
    expect(short).toHaveBeenCalledTimes(2);
    expect(after).toHaveBeenLastCalledWith(0.25);
    queue.finish();
    expect(queue.busy).toBe(false);
});

test.each([true, false])("reduced motion or flushing playback finishes skippable cues even with pending artwork (%s)", reduced => {
    const queue = new AnimationQueue(() => reduced);
    const seen: string[] = [];
    queue.enqueue({ duration: 400, ready: reduced => reduced, start: () => t => { if (t === 1) seen.push("flip"); } });
    queue.enqueue(atPlayback(() => seen.push("leave")));
    if (!reduced) {
        queue.advance(500);
        expect(seen).toEqual([]);
        queue.finish();
    }
    expect(seen).toEqual(["flip", "leave"]);
    expect(queue.busy).toBe(false);
});

test("an intervening animation separates matching groups, including while earlier playback is running", () => {
    const queue = new AnimationQueue(() => false);
    const payment = Symbol();
    const order: string[] = [];
    const cue = (name: string) => ({ duration: 100, start: () => {
        order.push(name);
        return () => {};
    } });
    queue.enqueue(cue("cast"));
    queue.enqueueTogether(payment, cue("land 1"));
    queue.enqueueTogether(payment, cue("land 2"));
    queue.enqueue(cue("reveal"));
    queue.enqueueTogether(payment, cue("land 3"));
    queue.advance(100);
    expect(order).toEqual(["cast", "land 1", "land 2"]);
    queue.advance(100);
    expect(order.at(-1)).toBe("reveal");
    queue.finish();
    expect(order.at(-1)).toBe("land 3");
});
