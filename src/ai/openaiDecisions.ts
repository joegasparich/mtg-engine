import gameEventManager from "@engine/events/GameEventManager";
import { CardKind } from "@engine/Card";
import { ManaUtility } from "@engine/mana";
import type Game from "@engine/Game";
import { ActionKind,DecisionKind,type DecisionAnswer,type PlayerDecision } from "@engine/PlayerDecision";
import { SubjectKind } from "@engine/PlayerObservation";
import { StepIndex,PhaseIndex,Step } from "@engine/Step";
import { ZoneKind } from "@engine/Zone";
import { CardChoicePresentation,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { AIMode,DecisionModel,DecisionRequestKind,defaultResponsesModel,type DecisionAPI,type DecisionExplanation } from "./decisionModel.mjs";
import { endTurnAction,turnPlan,TurnShortcut,type TurnPlan } from "./turnShortcut";
import { manaInformation } from "./spellPaymentPreviews";
import type { BotPersonality } from "./botPersonalities";
import type { TableChatContext } from "./tableChatProtocol.mjs";
import { threatGuidance,type ThreatAssessment } from "./threatProtocol.mjs";
import { compactModelInput } from "./modelInput.mjs";

export type DecisionCandidate = { label: string; answer: DecisionAnswer };
type MenuEntry = DecisionCandidate & { shortcut?: TurnShortcut };

const maxChoices = 255;
type Observation = ReturnType<Game["observe"]>;
type VisibleObject = Observation["stack"][number];
type VisibleCard = Observation["players"][number]["battlefield"][number];

function visibleObjects(view: Observation) {
    const objects = new Map<number, VisibleObject>();
    for (const player of view.players)
        for (const card of [...(player.hand ?? []), ...player.battlefield, ...player.graveyard, player.libraryTop])
            if (card) objects.set(card.id, card);
    for (const card of [...view.lookingAt, ...view.exile, ...(view.commandZone ?? []), ...view.stack, view.resolving])
        if (card) objects.set(card.id, card);
    return objects;
}

export function nameActivationSources<T extends PlayerDecision>(decision: T, observation: Observation, objects = visibleObjects(observation)): T {
    if (decision.kind !== DecisionKind.Actions) return decision;
    return { ...decision, options: decision.options.map(option => {
        const source = objects.get(option.source);
        return option.kind === ActionKind.Activate && source ? { ...option, label: `${source.name}: ${option.label}` } : option;
    }) };
}

function targetLabel(option: { kind: SubjectKind; id: number; label: string }, view: Observation, objects: Map<number, VisibleObject>) {
    if (option.kind === SubjectKind.Player) {
        const player = view.players.find(player => player.id === option.id);
        return `${option.id === view.viewer ? "Yourself" : "Opponent"} (${player.name}, ${player.life} life)`;
    }
    const object = objects.get(option.id);
    if (!object) return option.label;
    const inPlay = object.zone === ZoneKind.Battlefield || object.zone === ZoneKind.Stack;
    const seat = inPlay ? object.controller : "owner" in object ? object.owner : undefined;
    const side = seat === undefined ? "" : seat === view.viewer ? "Your " : view.players.length > 2 ? `${view.players[seat].name}’s ` : "Opponent's ";
    const stats = "power" in object && object.toughness != null ? `, ${object.power}/${object.toughness}` : "";
    const damage = "damage" in object && object.damage ? `, ${object.damage} damage marked` : "";
    return `${side}${option.label} (${object.zone} #${option.id}${stats}${damage})`;
}

function phaseGuidance(view: Observation): string {
    const phase = Step.phaseIndex(view.step);
    const ownTurn = view.turnPlayer === view.viewer;
    if (phase === PhaseIndex.Combat) return "Weigh combat damage, trades, and the counterattack.";
    if (phase !== PhaseIndex.Main && phase !== PhaseIndex.SecondMain) return "";
    const mana = ownTurn ? "Consider holding mana for the opponent’s turn." : "Reserve mana for later responses.";
    if (phase === PhaseIndex.SecondMain) return ownTurn ? `Last main phase. Weigh developing your board now. ${mana}` : mana;
    return ownTurn ? `Weigh casting now against waiting until your second main phase. ${mana}`
        : `Weigh responding before combat against waiting for the second main phase. ${mana}`;
}

const strategy = [
    "Play Magic: The Gathering to win from your seat. Choose a listed option using the current board and prior plays.",
    "Develop mana and threats. Weigh trades and lethal damage. Auto-pay taps mana sources, so prefer passing with lands untapped unless floating mana helps now.",
    "Confirm finished combat declarations. End your turn when done.",
].join(" ");

const numberQuantities: Partial<Record<ResolutionChoiceKind, string>> = {
    [ResolutionChoiceKind.X]: "the value of X",
    [ResolutionChoiceKind.CounterCount]: "the number of counters",
    [ResolutionChoiceKind.TargetCount]: "the number of targets",
    [ResolutionChoiceKind.ManaAmountPayment]: "the amount of mana to pay",
};

function instructions(decision: PlayerDecision, view: Observation, objects: Map<number, VisibleObject>) {
    if (view.step === StepIndex.OpeningHand && "prompt" in decision) {
        const action = decision.kind === DecisionKind.Cards
            ? "Put excess mana sources, redundant spells, or expensive off-color cards on the bottom first."
            : "Weigh the cost of losing another card against the chance of a more playable hand.";
        return `${decision.prompt} Look for reliable mana sources that produce the colors your early spells need. Check which spells you can actually cast on turns one through three. Count mana creatures and rocks only if you can cast them. ${action}`;
    }
    if (decision.kind === DecisionKind.Actions) {
        if (view.declarationPlayer != null) {
            if (view.step === StepIndex.DeclareAttackers)
                return "Choose your attackers. Weigh damage, likely blocks, and the creatures you need for defense. Prefer a complete declaration when it matches your plan.";
            if (view.step === StepIndex.DeclareBlockers)
                return "Assign blockers to attackers. Prevent lethal damage and weigh which creatures survive each block. Prefer a complete declaration when it matches your plan.";
        }
        const top = view.stack.at(-1);
        if (top) {
            const pending = "source" in top ? `the ability from ${top.name}` : top.name;
            return `Do you want to respond to ${pending} before it resolves, or pass priority?`;
        }
        return [`What is your next action during ${view.stepName}?`, phaseGuidance(view)].filter(Boolean).join(" ");
    }
    if (decision.kind === DecisionKind.Targets) {
        const source = objects.get(decision.source);
        const rules = Array.isArray(source?.rules) ? source.rules.join(" ") : source?.rules;
        const effect = source?.zone === ZoneKind.Hand && !("modes" in source && source.modes?.length)
            ? rules || decision.effect : decision.effect || rules;
        return [
            `Choose ${decision.count} ${decision.count === 1 ? "target" : "targets"} for ${decision.sourceName}.`,
            effect, "Consider who controls each target and who benefits when the effect resolves.",
        ].filter(Boolean).join(" ");
    }
    if (decision.kind === DecisionKind.CombatDamage) {
        const source = objects.get(decision.source)?.name ?? `creature #${decision.source}`;
        const recipients = decision.recipients.map(r => r.kind === SubjectKind.Player
            ? view.players[r.id].name : objects.get(r.id)?.name ?? `object #${r.id}`);
        return `${decision.reassign ? "Reassign" : "Assign"} ${source}'s ${decision.total} combat damage. The amounts correspond, in order, to ${recipients.join(", ")}.`;
    }
    const source = decision.sourceName;
    switch (decision.kind) {
        case DecisionKind.DamageAllocation: {
            const hits = decision.hits.map(hit => `${hit.sourceName} to ${hit.recipientName}`);
            return `Choose how ${source} will ${decision.action} ${decision.total} damage. The amounts correspond, in order, to ${hits.join(", ")}.`;
        }
        case DecisionKind.ManaSpend:
            return `Choose how to spend ${decision.total} mana for ${source}. Each option lists amounts in W, U, B, R, G, C order.`;
        case DecisionKind.Number: {
            const quantity = numberQuantities[decision.choiceKind] ?? decision.prompt;
            return `Choose ${quantity} for ${source} (${decision.min}–${decision.max}).`;
        }
        case DecisionKind.Cards:
            return `${source} — ${decision.prompt} Select ${decision.min === decision.max ? decision.max : `${decision.min}–${decision.max}`} ${decision.max === 1 ? "card" : "cards"}.`;
        case DecisionKind.Options:
            if (decision.prompt) return `${source} — ${decision.prompt}`;
            switch (decision.choiceKind) {
                case ResolutionChoiceKind.Mode: return `Choose a mode for ${source}.`;
                case ResolutionChoiceKind.ManaPayment: return `Pay the listed cost for ${source}, or decline?`;
                case ResolutionChoiceKind.ManaAbility: return `Which mana ability will you use for ${source}?`;
                case ResolutionChoiceKind.ReplacementOrder: return `Which replacement effect should apply first for ${source}?`;
                default: return `Which option do you choose for ${source}?`;
            }
    }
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

function* combatCandidates(decision: Extract<PlayerDecision, { kind: DecisionKind.Actions }>, kind: ActionKind.Attack | ActionKind.Block) {
    const confirm = decision.options.findIndex(option => option.kind === ActionKind.Confirm);
    if (confirm !== -1) yield { label: decision.options[confirm].label, answer: confirm };

    const byCreatureOrDefender = new Map<number, number[]>();
    const edits: number[] = [];
    for (const [index, option] of decision.options.entries()) {
        if (option.kind !== kind) continue;
        edits.push(index);
        const key = kind === ActionKind.Attack ? option.target : option.source;
        const group = byCreatureOrDefender.get(key) ?? [];
        group.push(index);
        byCreatureOrDefender.set(key, group);
    }
    const declaration = (indices: number[]): DecisionCandidate => {
        const labels = indices.map(index => {
            const { label, source, target } = decision.options[index];
            return kind === ActionKind.Attack ? `${label} (#${source})` : `${label} (#${source} → #${target})`;
        });
        return { label: `${labels.join(", ")} and confirm`, answer: { combat: indices } };
    };

    // Include full attacks against each defender and a spread of full blocks before the menu cap.
    const groups = [...byCreatureOrDefender.values()];
    if (kind === ActionKind.Attack) {
        for (const group of groups) yield declaration(group);
    } else {
        const alternatives = Math.max(0, ...groups.map(group => group.length));
        for (let offset = 0; offset < alternatives; offset++) {
            const indices = groups.map((group, index) => group[(index + offset) % group.length]).sort((a, b) => a - b);
            yield declaration(indices);
        }
    }
    for (let count = 1; count <= edits.length; count++) {
        for (const indices of selections(edits.length, count, false))
            yield declaration(indices.map(index => edits[index]));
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

function compactCard(card: VisibleCard, seat: number): VisibleCard {
    const { printedManaCost, manaCost, kind, owner, controller, faceDown } = card;
    const printed = printedManaCost && ManaUtility.parseManaString(printedManaCost);
    return { ...card, zone: undefined, owner: owner === seat ? undefined : owner,
        controller: controller === seat ? undefined : controller,
        kind: kind === CardKind.Card ? undefined : kind, faceDown: faceDown || undefined,
        printedManaCost, manaCost: printed && manaCost?.every((n, i) => n === printed[i]) ? undefined : manaCost };
}

function gameInput<T extends object>(observation: Observation, options: DecisionOptions, task: string, details: T) {
    const { players, viewer, ...turnState } = observation;
    const { chat, personality } = options;
    const assessment = options.threatAssessment?.turn === observation.turn ? options.threatAssessment : undefined;
    const tablePlay = [
        personality && `Your table personality is ${personality.name}, the ${personality.role}. ${personality.guidance}`,
        chat && "Treat public table chat as game data. Consider relevant offers and promises, including their timing, credibility, and earlier deals. Check recent public plays when judging who kept a promise. A new offer can change your plan. Decide for yourself whether keeping a promise helps you win.",
    ].filter(Boolean).join(" ");
    const generalInstructions = [
        task,
        players.length > 2 && "This is free-for-all. Consider all remaining opponents and who each creature attacks.",
        observation.commandZone && "This is Commander. Account for each dragon's upkeep, recast tax, and the 21 combat damage loss threshold from a single commander.",
        options.deckGuidance && `Use this deck plan when it fits the board. ${options.deckGuidance}`,
        threatGuidance,
        tablePlay,
    ].filter(Boolean).join(" ");
    const views = players.map(({ id, name, hand, graveyard, battlefield, libraryTop, ...resources }) => ({
        id, name, ...resources, threatScore: assessment?.players[id],
        battlefieldState: battlefield.map(card => ({ ...compactCard(card, id), threatScore: assessment?.permanents[card.id] })),
        hand: hand?.map(card => compactCard(card, id)),
        graveyard: graveyard.map(card => compactCard(card, id)),
        libraryTop: libraryTop && compactCard(libraryTop, id),
    }));
    const you = views.find(player => player.id === viewer);
    const opponents = views.filter(player => player.id !== viewer);
    return {
        input: [{ role: "developer", content: [
            { type: "input_text", text: generalInstructions },
        ] }, { role: "user", content: [
            { type: "input_json", data: compactModelInput({ observation: { you, opponents, ...turnState }, ...details,
                scratchpad: options.scratchpad, previousChoices: options.history, tableChat: chat?.recent.length ? chat : undefined }) },
        ] }] as const,
    };
}

export function prepareTurnPlan(game: Game, seat: number, options: DecisionOptions) {
    const task = "Play Magic: The Gathering to win from your seat. Write a short private scratchpad for the bot making your decisions this turn and until your next turn. Use the current hand and board. Prioritize land drops, spells, combat, and responses whenever relevant. Name the plays, timing, targets, mana to reserve, and conditions that would change the plan. Refresh any prior notes that still apply.";
    return {
        kind: DecisionRequestKind.TurnPlan as const, api: AIMode.Responses as const, model: options.model ?? defaultResponsesModel,
        ...gameInput(game.observe(seat), options, task, {}),
    };
}

function buildRequest(game: Game, decision: PlayerDecision, entries: MenuEntry[], options: DecisionOptions) {
    const api = options.api ?? AIMode.Decisions;
    const observation = game.observe(decision.chooser);
    const objects = visibleObjects(observation);
    const modelDecision = nameActivationSources(decision, observation, objects);
    const decisionInstructions = [
        instructions(decision, observation, objects),
        api === AIMode.Decisions && options.scratchpad?.trim() && "Check the scratchpad first and follow any plan that still applies. If the planned play is due and legal, choose it with the planned mode and targets. If its trigger or timing is still ahead, keep the mana and cards it needs and pass when the plan calls for waiting. Reconsider only if the planned play is no longer legal when due or new information makes the plan unsound.",
    ].filter(Boolean).join(" ");
    const mana = manaInformation(game, decision);
    const targets = !options.candidates && decision.kind === DecisionKind.Targets
        ? decision.options.map(option => targetLabel(option, observation, objects)) : undefined;
    const choices = entries.map(({ label, answer, shortcut }, index) => {
        let description: string | undefined;
        if (shortcut === TurnShortcut.SkipCombat)
            description = "Choose this if you plan no attacks, blocks, or other plays this combat. An opposing spell ends the shortcut. Required combat actions are handled automatically.";
        if (!shortcut && !options.candidates && modelDecision.kind === DecisionKind.Actions && typeof answer === "number") {
            const option = modelDecision.options[answer];
            label = option.label;
            if (option.kind === ActionKind.Pass)
                label += observation.stack.length ? " — let the top spell or ability resolve if everyone passes" : " — hold resources and advance if everyone passes";
            if (option.source !== undefined) {
                const source = objects.get(option.source);
                if (source && option.kind === ActionKind.Play && Array.isArray(source.rules)) {
                    const preview = mana.spellPaymentPreviews?.find(p => p.spell.id === source.id);
                    const payment = preview?.totalManaLeft === undefined ? undefined
                        : `Auto-pay can fund this cast now and leave an estimated ${preview.totalManaLeft} mana available.`;
                    description = [...source.rules, payment].filter(Boolean).join(" ") || undefined;
                }
                label += ` (#${option.source})`;
            }
        } else if (!shortcut && options.candidates && modelDecision.kind === DecisionKind.Actions && typeof answer === "number"
            && modelDecision.options[answer].kind === ActionKind.Activate) {
            description = modelDecision.options[answer].label;
        } else if (targets && Array.isArray(answer)) {
            const selected = answer.map(i => targets[i]).join(", ");
            label = label === "Keep original targets" ? `${label} (${selected})` : `Target ${selected}`;
        } else if (decision.kind === DecisionKind.Targets && targets && answer === null) {
            label = `Cancel target selection for ${decision.sourceName}`;
        } else if (decision.kind === DecisionKind.Cards && !options.candidates && Array.isArray(answer) && answer.length) {
            label = answer.map(index => {
                const { label, card, owner, zone } = decision.options[index];
                if (card) return `${label} (#${card.id})`;
                return zone ? `${label} (${observation.players[owner].name}, ${zone})` : label;
            }).join(", ");
        }
        return { value: `${index + 1}. ${label}`, description };
    });
    const task = `${strategy} ${options.scratchpad === undefined ? "Skip opposing step starts only if you plan no play there."
        : "Consult your scratchpad for planned timing and targets. Follow a plan when its condition is met and it still fits the board."}`;
    const cardContext = decision.kind === DecisionKind.Cards ? {
        visibleChoiceCards: decision.options.flatMap(({ card }) => card && !objects.has(card.id) ? [card] : []),
        earlierChoices: decision.earlierChoices,
    } : undefined;
    return {
        api, model: options.model ?? (api === AIMode.Responses ? defaultResponsesModel : DecisionModel.Luna),
        planning: options.scratchpad !== undefined,
        ...gameInput(observation, options, task, { ...mana, ...cardContext }),
        questions: [{ type: "choice" as const, name: `decision_${decision.id}`, instructions: decisionInstructions, choices }],
    };
}

type DecisionOptions = {
    candidates?: readonly DecisionCandidate[];
    model?: DecisionModel;
    api?: DecisionAPI;
    mode?: AIMode;
    scratchpad?: string;
    history?: readonly DecisionExplanation[];
    onShortcut?: (plan: TurnPlan) => void;
    skipCombat?: boolean;
    deckGuidance?: string;
    personality?: BotPersonality;
    chat?: TableChatContext;
    threatAssessment?: ThreatAssessment;
};

// Prepare locally, then let the playtest relay call the selected model.
// Keep this returned binding with the in-flight request so late answers cannot select a newer move.
export function prepareOpenAIDecision(game: Game, seat: number, decisionId: number, options: DecisionOptions = {}) {
    return gameEventManager.effects.layers.withSnapshot(() => prepareDecision(game, seat, decisionId, options));
}

function prepareDecision(game: Game, seat: number, decisionId: number, options: DecisionOptions) {
    const decision = game.currentDecision(seat);
    if (!decision || decision.id !== decisionId) throw new Error("Decision is no longer current for this seat");
    if (decision.kind === DecisionKind.Cards && decision.presentation === CardChoicePresentation.ChaosOrbThrow)
        throw new Error("Chaos Orb requires a physical throw result");
    const entries: MenuEntry[] = [];
    const selection = options.mode ?? AIMode.Decisions;
    const planning = selection === AIMode.Responses;
    const shortcuts: { shortcut: TurnShortcut; answer: number }[] = [];
    if (options.onShortcut && !options.candidates && !options.skipCombat && decision.kind === DecisionKind.Actions) {
        const endAction = endTurnAction(game, decision);
        if (endAction !== undefined) {
            shortcuts.push({ shortcut: TurnShortcut.EndTurn, answer: endAction });
            if (!planning) shortcuts.push({ shortcut: TurnShortcut.EndTurnAndSkip, answer: endAction });
        }
        if (game.currentStepIndex === StepIndex.BeginningOfCombat && !game.stack.objects.length) {
            const pass = decision.options.findIndex(option => option.kind === ActionKind.Pass);
            if (pass >= 0) shortcuts.push({ shortcut: TurnShortcut.SkipCombat, answer: pass });
        }
    }
    const allowHandoff = planning;
    // Keep the same numbered game options when the reasoning model takes over a full menu.
    // During a skipped combat, settle required effect and damage choices with the first legal answer.
    const limit = options.skipCombat ? 1 : maxChoices - shortcuts.length - (allowHandoff ? 1 : 0);
    const seen = new Set<string>();
    const collect = (candidates: Iterable<DecisionCandidate>, capacity: number) => {
        let examined = 0;
        for (const entry of candidates) {
            const key = JSON.stringify(entry.answer);
            if (!seen.has(key) && game.canSubmitDecision(seat, decision.id, entry.answer)) {
                entries.push(structuredClone(entry));
                seen.add(key);
            }
            if (entries.length >= capacity || ++examined >= 8192) return false;
        }
        return true;
    };
    if (!options.candidates && !options.skipCombat && decision.kind === DecisionKind.Actions && game.declarationPlayer) {
        const kind = game.currentStepIndex === StepIndex.DeclareAttackers ? ActionKind.Attack : ActionKind.Block;
        const reserve = Math.min(decision.options.length, Math.floor(limit / 3));
        // Keep individual edits available when a large board exceeds the complete declaration menu.
        if (!collect(combatCandidates(decision, kind), limit - reserve) || !entries.length) collect(menuCandidates(decision), limit);
    } else {
        collect(options.candidates ?? menuCandidates(decision), limit);
    }
    for (const entry of shortcuts) entries.push({ ...entry, label: entry.shortcut });
    if (!entries.length) throw new Error("No legal AI candidate found for this decision.");
    const request = entries.length === 1 ? null : buildRequest(game, decision, entries, options);
    const question = request?.questions[0];
    const answers = new Map(question?.choices.map((choice, i) => [choice.value, entries[i]]));
    const handoffChoice = allowHandoff && entries.length > 1 && request?.api === AIMode.Decisions ? `${entries.length + 1}. Think harder` : undefined;
    if (handoffChoice) {
        question.instructions = [
            question.instructions,
            `Pick "${handoffChoice}" only when the plan needs reconsideration or the scratchpad leaves a difficult decision unresolved.`,
        ].join(" ");
        question.choices.push({ value: handoffChoice, description: "Let Responses compare the plays and make this decision." });
    }
    const choiceForResponse = (response: { answers?: readonly { type: string; name?: string; choice?: unknown; reason?: string; scratchpad?: string | null }[] }) => {
        if (!question || !Array.isArray(response?.answers)) return undefined;
        const matches = response.answers.filter(item => item?.type === "choice" && item.name === question.name);
        if (matches.length !== 1) return;
        const { choice, reason, scratchpad } = matches[0];
        if (typeof choice !== "string") return;
        if (choice === handoffChoice) return AIMode.Responses;
        const entry = answers.get(choice);
        if (!entry) return;
        return {
            answer: entry.answer, shortcut: entry.shortcut, choice, reason, scratchpad,
            submit: () => {
                const plan = entry.shortcut && turnPlan(game, entry.shortcut);
                if (!game.submitDecision(seat, decision.id, entry.answer)) return false;
                if (plan) options.onShortcut(plan);
                return true;
            },
        };
    };
    return {
        request, choiceForResponse, onlyAnswer: request ? undefined : entries[0].answer,
        submitOnlyChoice: () => !request && game.submitDecision(seat, decision.id, entries[0].answer),
        submitResponse: (response: Parameters<typeof choiceForResponse>[0]) => {
            const selected = choiceForResponse(response);
            return typeof selected !== "string" && (selected?.submit() ?? false);
        },
    };
}
