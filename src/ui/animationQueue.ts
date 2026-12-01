// A batch shares one clock. The following batch starts after its longest animation.
export interface BoardAnimation {
    duration: number;
    reducedDuration?: number;
    ready?(): boolean;
    start(reducedMotion: boolean): ((progress: number) => void) | void;
}

export function atPlayback(apply: () => void): BoardAnimation {
    return { duration: 0, start: () => { apply(); } };
}

interface PlayingBatch {
    elapsed: number;
    duration: number;
    reduced: boolean;
    frames: { duration: number; draw(progress: number): void }[];
}

export class AnimationQueue {
    private readonly waiting: BoardAnimation[][] = [];
    private current?: PlayingBatch;

    constructor(private readonly reducedMotion: () => boolean) {}

    get busy() { return !!this.current || !!this.waiting.length; }

    enqueue(...batch: BoardAnimation[]) {
        if (!batch.length) return;
        this.waiting.push(batch);
        if (!this.current) this.advance(0);
    }

    finish() { this.advance(Infinity); }

    advance(milliseconds: number) {
        const reduced = this.reducedMotion();
        while (this.busy) {
            if (!this.current) {
                const batch = this.waiting[0];
                if (milliseconds !== Infinity && !reduced && batch.some(item => item.ready && !item.ready())) return;
                this.waiting.shift();
                const current: PlayingBatch = { elapsed: 0, duration: 0, reduced, frames: [] };
                this.current = current;
                for (const animation of batch) {
                    const draw = animation.start(reduced);
                    if (!draw) continue;
                    const duration = reduced ? animation.reducedDuration ?? 0 : animation.duration;
                    current.duration = Math.max(current.duration, duration);
                    current.frames.push({ duration, draw });
                }
            }
            const current = this.current;
            const remaining = current.duration - current.elapsed;
            const step = reduced && !current.reduced ? remaining : Math.min(milliseconds, remaining);
            current.elapsed += step;
            for (const frame of current.frames)
                frame.draw(frame.duration ? Math.min(1, current.elapsed / frame.duration) : 1);
            current.frames = current.frames.filter(frame => current.elapsed < frame.duration);
            if (current.elapsed < current.duration) return;
            this.current = undefined;
            milliseconds = Math.max(0, milliseconds - step);
        }
    }
}
