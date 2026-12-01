import type { GameEvent } from "@engine/events/GameEventManager";
import type Player from "@engine/Player";

export enum ReplacementResult {
    Continue,
    Omit,
}

export interface EventReplacement {
    readonly label: string;
    matches(event: GameEvent): boolean;
    apply(event: GameEvent): ReplacementResult;
}

export type ChooseReplacement = (player: Player, options: readonly string[], resume: (index: number) => void) => void;

export class ReplacementEffects {
    private readonly rules = new Set<EventReplacement>();

    constructor(private readonly choose: ChooseReplacement) {}

    register(rule: EventReplacement) {
        this.rules.add(rule);
        return () => { this.rules.delete(rule); };
    }

    reset() { this.rules.clear(); }

    // CR 614.5, 616.1f: Rebuild the proposed action after each replacement.
    // An effect may modify the same event only once, even if it still matches.
    resolve<T extends GameEvent>(propose: () => T | undefined, controller: (event: T) => Player,
        finish: (event: T | undefined) => void) {
        const used = new Set<EventReplacement>();
        const next = () => {
            const event = propose();
            if (!event) return finish(undefined);
            const options = [...this.rules].filter(rule => !used.has(rule) && rule.matches(event));
            if (!options.length) return finish(event);
            const apply = (rule: EventReplacement, current: T) => {
                used.add(rule);
                if (rule.apply(current) === ReplacementResult.Omit) return finish(undefined);
                next();
            };
            if (options.length === 1) return apply(options[0], event);
            this.choose(controller(event), options.map(rule => rule.label), index => {
                const current = propose();
                const rule = options[index];
                if (current && this.rules.has(rule) && rule.matches(current)) apply(rule, current);
                else next();
            });
        };
        next();
    }
}
