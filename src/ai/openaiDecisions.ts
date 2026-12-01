import type Game from "@engine/Game";
import { ActionKind,DecisionKind,type DecisionAnswer,type PlayerDecision } from "@engine/PlayerDecision";
import { SubjectKind } from "@engine/PlayerObservation";
import { ZoneKind } from "@engine/Zone";
import { CardChoicePresentation } from "@engine/events/GameEvent_ResolutionChoice";

export type DecisionCandidate = { label: string; answer: DecisionAnswer };

const maxChoices = 255;

type Observation = ReturnType<Game["observe"]>;
type VisibleObject = Observation["stack"][number];

function visibleObjects(view: Observation) {
    const objects = new Map<number, VisibleObject>();
    for (const player of view.players)
        for (const card of [...(player.hand ?? []), ...player.battlefield, ...player.graveyard])
            objects.set(card.id, card);
    for (const card of [...view.lookingAt, ...view.exile, ...view.stack, view.resolving])
        if (card) objects.set(card.id, card);
    return objects;
}

function targetLabel(option: { kind: SubjectKind; id: number; label: string }, view: Observation, objects: Map<number, VisibleObject>) {
    if (option.kind === SubjectKind.Player) {
        const player = view.players.find(player => player.id === option.id);
        return `${option.id === view.viewer ? "Yourself" : "Opponent"} (Player ${option.id}, ${player.life} life)`;
    }
    const object = objects.get(option.id);
    if (!object) return option.label;
    const inPlay = object.zone === ZoneKind.Battlefield || object.zone === ZoneKind.Stack;
    const seat = inPlay ? object.controller : "owner" in object ? object.owner : undefined;
    const side = seat === undefined ? "" : seat === view.viewer ? "Your " : "Opponent's ";
    const stats = "power" in object && object.toughness != null ? `, ${object.power}/${object.toughness}` : "";
    const damage = "damage" in object && object.damage ? `, ${object.damage} damage marked` : "";
    return `${side}${option.label} (${object.zone} #${option.id}${stats}${damage})`;
}

function instructions(decision: PlayerDecision, objects: Map<number, VisibleObject>) {
    const goal = `You are Player ${decision.chooser}. Choose the play most likely to win from your side of the board.`;
    if (decision.kind === DecisionKind.Actions)
        return [
            goal,
            "Compare acting now with passing and keeping your resources. Pass priority when waiting is as good or better.",
            "Develop your mana and board, look for lethal damage, and save removal and combat tricks for a worthwhile exchange.",
            "Before casting a targeted spell, identify its target and what the spell achieves.",
            "Auto-pay taps lands when you choose a spell or ability. If you have no immediate use for mana, prefer passing with lands untapped. This keeps your opponent guessing about instant-speed responses. Float mana manually when doing so has a concrete benefit.",
            "Confirm combat once satisfied with your attackers or blockers.",
        ].join(" ");
    if (decision.kind === DecisionKind.Targets) {
        const source = objects.get(decision.source);
        const rules = Array.isArray(source?.rules) ? source.rules.join(" ") : source?.rules;
        return [
            goal, `Choose targets for ${decision.sourceName}.`, rules,
            "Check who controls each target and which side benefits after resolution.",
            "Aim damage or removal at an opposing threat or an opponent you can finish.",
            "Protect your own creatures and direct beneficial effects to your side unless the board gives a concrete advantage for doing otherwise.",
            decision.cancellable && "Cancel if keeping the spell or ability is better than every available target.",
        ].filter(Boolean).join(" ");
    }
    return `${goal} Consider the source's effect, who benefits, and what you spend. Decline optional costs or effects when they offer no advantage.`;
}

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
            for (const [answer, option] of decision.options.entries()) yield { label: option.label, answer };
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

function buildRequest(game: Game, decision: PlayerDecision, entries: DecisionCandidate[], custom: boolean) {
    const observation = game.observe(decision.chooser);
    const objects = visibleObjects(observation);
    const targets = !custom && decision.kind === DecisionKind.Targets
        ? decision.options.map(option => targetLabel(option, observation, objects)) : undefined;
    const choices = entries.map(({ label, answer }, index) => {
        let description: string | undefined;
        if (!custom && decision.kind === DecisionKind.Actions && typeof answer === "number") {
            const option = decision.options[answer];
            if (option.kind === ActionKind.Pass)
                label += observation.stack.length ? " — let the top spell or ability resolve if everyone passes" : " — hold resources and advance if everyone passes";
            if (option.source !== undefined) {
                const source = objects.get(option.source);
                if (source && option.kind === ActionKind.Activate) label = `${source.name}: ${label}`;
                if (source && option.kind === ActionKind.Play && Array.isArray(source.rules))
                    description = source.rules.join(" ") || undefined;
                label += ` (#${option.source})`;
            }
        } else if (targets && Array.isArray(answer)) {
            const selected = answer.map(i => targets[i]).join(", ");
            label = label === "Keep original targets" ? `${label} (${selected})` : selected || "Done";
        }
        return { value: `${index + 1}. ${label}`, description };
    });
    return {
        model: "gpt-6-luna",
        input: [{ role: "user" as const, content: [{ type: "input_json" as const, data: {
            observation, decision, candidates: custom ? entries : undefined,
        } }] }],
        questions: [{ type: "choice" as const, name: `decision_${decision.id}`, instructions: instructions(decision, objects), choices }],
    };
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
    const request = entries.length === 1 ? null : buildRequest(game, decision, entries, candidates !== undefined);
    const question = request?.questions[0];
    const answers = new Map(question?.choices.map((choice, i) => [choice.value, entries[i].answer]));
    return {
        request,
        submitOnlyChoice: () => entries.length === 1 && game.submitDecision(seat, decision.id, entries[0].answer),
        submitResponse: (response: { answers?: readonly { type: string; name?: string; choice?: unknown }[] }) => {
            if (!request || !Array.isArray(response?.answers)) return false;
            const matches = response.answers.filter(item => item?.type === "choice" && item.name === question.name);
            if (matches.length !== 1 || typeof matches[0].choice !== "string" || !answers.has(matches[0].choice)) return false;
            return game.submitDecision(seat, decision.id, answers.get(matches[0].choice));
        },
    };
}
