// A batch shares one clock. The following batch starts after its longest animation.
export interface BoardAnimation {
    duration: number;
    reducedDuration?: number;
    ready?(reducedMotion: boolean): boolean;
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
    private openGroup?: { key: symbol; batch: BoardAnimation[] };
    private openingDeal?: { nextRound: Map<number, number>; rounds: BoardAnimation[][] };

    constructor(private readonly reducedMotion: () => boolean) {}

    get busy() { return !!this.current || !!this.waiting.length; }

    enqueue(...batch: BoardAnimation[]) {
        if (!batch.length) return;
        this.openGroup = undefined;
        this.openingDeal = undefined;
        this.waiting.push(batch);
        if (!this.current) this.advance(0);
    }

    // Consecutive cues with the same key share a clock until playback or another cue intervenes.
    enqueueTogether(key: symbol | undefined, ...animations: BoardAnimation[]) {
        if (!key) return this.enqueue(...animations);
        if (!animations.length) return;
        this.openingDeal = undefined;
        if (this.openGroup?.key === key) {
            this.openGroup.batch.push(...animations);
        } else {
            this.openGroup = { key, batch: animations };
            this.waiting.push(animations);
        }
    }

    enqueueOpeningDraw(playerId: number, animation: BoardAnimation) {
        this.openGroup = undefined;
        // The engine deals one hand at a time. Queue each player's nth card in the nth round.
        const deal = this.openingDeal ??= { nextRound: new Map<number, number>(), rounds: [] };
        const index = deal.nextRound.get(playerId) ?? 0;
        if (index === deal.rounds.length) {
            const round: BoardAnimation[] = [];
            deal.rounds.push(round);
            this.waiting.push(round);
        }
        deal.rounds[index].push(animation);
        deal.nextRound.set(playerId, index + 1);
    }

    finish() { this.advance(Infinity); }

    advance(milliseconds: number) {
        this.openingDeal = undefined;
        const reduced = this.reducedMotion();
        while (this.busy) {
            if (!this.current) {
                const batch = this.waiting[0];
                if (milliseconds !== Infinity && batch.some(item => item.ready && !item.ready(reduced))) return;
                this.waiting.shift();
                if (this.openGroup?.batch === batch) this.openGroup = undefined;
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
