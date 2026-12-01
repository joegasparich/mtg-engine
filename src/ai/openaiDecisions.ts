import type Game from "@engine/Game";
import { DecisionKind,type DecisionAnswer,type PlayerDecision } from "@engine/PlayerDecision";
import { CardChoicePresentation } from "@engine/events/GameEvent_ResolutionChoice";

export type DecisionCandidate = { label: string; answer: DecisionAnswer };

const maxChoices = 255;

// Grow complete plans lazily. Most test-deck decisions fit into a single choice menu.
function* selections(size: number, count: number, ordered: boolean, picked: number[] = []): Generator<number[]> {
    if (picked.length === count) { yield [...picked]; return; }
    const first = ordered || !picked.length ? 0 : picked[picked.length - 1] + 1;
    const last = ordered ? size : size - (count - picked.length) + 1;
    for (let index = first; index < last; index++) {
        if (ordered && picked.includes(index)) continue;
        picked.push(index);
        yield* selections(size, count, ordered, picked);
        picked.pop();
    }
}

function* allocations(total: number, limits: number[], amounts: number[] = []): Generator<number[]> {
    const index = amounts.length;
    if (index === limits.length) { if (total === 0) yield [...amounts]; return; }
    const remainingCapacity = limits.slice(index + 1).reduce((sum, n) => sum + n, 0);
    const min = Math.max(0, total - remainingCapacity);
    // Start with concentrated assignments so a legal non-trampling split is available early.
    for (let n = Math.min(total, limits[index]); n >= min; n--) {
        amounts.push(n);
        yield* allocations(total - n, limits, amounts);
        amounts.pop();
    }
}

function* menuCandidates(decision: PlayerDecision): Generator<DecisionCandidate> {
    if ("cancellable" in decision && decision.cancellable) yield { label: "Cancel", answer: null };
    switch (decision.kind) {
        case DecisionKind.Actions:
            for (const [answer, option] of decision.options.entries())
                yield { label: option.source === undefined ? option.label : `${option.label} (object ${option.source})`, answer };
            return;
        case DecisionKind.Options:
            for (const [answer, label] of decision.options.entries()) yield { label, answer };
            return;
        case DecisionKind.Targets:
        case DecisionKind.Cards: {
            const targets = decision.kind === DecisionKind.Targets;
            const min = targets ? decision.count : decision.min;
            const max = targets ? decision.count : decision.max;
            if (targets && decision.originalTargets) yield { label: "Keep original targets", answer: decision.originalTargets };
            for (let count = min; count <= Math.min(max, decision.options.length); count++) {
                for (const answer of selections(decision.options.length, count, targets))
                    yield { label: answer.map(i => decision.options[i].label).join(", ") || "Done", answer };
            }
            return;
        }
        case DecisionKind.Number:
            yield { label: String(decision.max), answer: decision.max };
            for (let n = decision.min; n < decision.max; n++) yield { label: String(n), answer: n };
            return;
        case DecisionKind.ManaSpend:
        case DecisionKind.DamageAllocation:
        case DecisionKind.CombatDamage: {
            const limits = decision.kind === DecisionKind.DamageAllocation ? decision.hits.map(hit => hit.max)
                : Array<number>(decision.kind === DecisionKind.ManaSpend ? 6 : decision.recipients.length).fill(decision.total);
            for (const answer of allocations(decision.total, limits)) yield { label: answer.join(", "), answer };
        }
    }
}

// Prepare locally, then let the server-side caller send request to POST /v1/decisions.
// Keep this returned binding with the in-flight request so late answers cannot select a newer move.
export function prepareOpenAIDecision(game: Game, seat: number, decisionId: number, candidates?: readonly DecisionCandidate[]) {
    const decision = game.currentDecision(seat);
    if (!decision || decision.id !== decisionId) throw new Error("Decision is no longer current for this seat");
    if (decision.kind === DecisionKind.Cards && decision.presentation === CardChoicePresentation.ChaosOrbThrow)
        throw new Error("Chaos Orb requires a physical throw result");
    const entries: DecisionCandidate[] = [];
    const seen = new Set<string>();
    let examined = 0;
    for (const entry of candidates ?? menuCandidates(decision)) {
        const key = JSON.stringify(entry.answer);
        if (!seen.has(key) && game.canSubmitDecision(seat, decision.id, entry.answer)) {
            entries.push(structuredClone(entry));
            seen.add(key);
        }
        if (entries.length === maxChoices || ++examined >= 8192) break;
    }
    if (!entries.length) throw new Error("No legal AI candidate found for this decision.");
    const name = `decision_${decision.id}`;
    const choices = entries.map((entry, index) => ({ value: `${index + 1}. ${entry.label}` }));
    const answers = new Map(choices.map((choice, i) => [choice.value, entries[i].answer]));
    const request = entries.length === 1 ? null : {
        model: "gpt-6-luna",
        input: [{ role: "user" as const, content: [{ type: "input_json" as const, data: {
            observation: game.observe(seat), decision, candidates: structuredClone(entries),
        } }] }],
        questions: [{ type: "choice" as const, name, instructions: "Play Magic: The Gathering to win for the observing seat. Mana is paid automatically when casting. Pass priority when finished and confirm your completed combat declaration.", choices }],
    };
    return {
        request,
        submitOnlyChoice: () => entries.length === 1 && game.submitDecision(seat, decision.id, entries[0].answer),
        submitResponse: (response: { answers?: readonly { type: string; name?: string; choice?: unknown }[] }) => {
            if (!request || !Array.isArray(response?.answers)) return false;
            const matches = response.answers.filter(item => item?.type === "choice" && item.name === name);
            if (matches.length !== 1 || typeof matches[0].choice !== "string" || !answers.has(matches[0].choice)) return false;
            return game.submitDecision(seat, decision.id, answers.get(matches[0].choice));
        },
    };
}
