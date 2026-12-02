import { SubjectKind } from "@engine/PlayerObservation";
import { ActionKind,DecisionKind,type DecisionAnswer,type PlayerDecision } from "@engine/PlayerDecision";
import { CardChoicePresentation } from "@engine/events/GameEvent_ResolutionChoice";
import { CardType,cardColours,colourNames } from "~/defs";
import { cardImage } from "@ui/cardImage";
import { loadCardFace,createFaceCanvas,frameLayers,faceValues } from "@ui/cardFace";
import { displayRulesText } from "@ui/cardRulesText";
import { setCardText } from "@ui/cardSymbols";
import { cardData,tokenDefinitions } from "~/index";
import type { CardDef } from "~/defs";
import type { GameSnapshot } from "./protocol";
import { button,element,select } from "./dom";

type View = GameSnapshot["view"];
export type VisibleCard = View["players"][number]["battlefield"][number];

const definitions = [...cardData, ...Object.values(tokenDefinitions)];

export function cardDefinition(card: VisibleCard): CardDef | undefined {
    if (card.faceDown && !card.inspectedName) return;
    const name = card.inspectedName ?? card.name;
    return definitions.find(def => def.name === name && def.printing?.set === card.printing && def.image_url === card.image)
        ?? definitions.find(def => def.name === name);
}

export function onlineCardImage(card: VisibleCard, width = 170) {
    const def = cardDefinition(card);
    if (!def) return;
    if (card.faceDown) return cardImage(def, width);
    const canvas = createFaceCanvas(width);
    const state = { colours: new Set(card.colours), subtypes: card.subtypes };
    const creature = card.types.includes(CardType.Creature);
    const values = { ...faceValues(def), name: card.name, types: card.types, subtypes: card.subtypes, supertypes: card.supertypes,
        power: creature ? String(card.power) : "", toughness: creature ? String(card.toughness) : "",
        rulesText: displayRulesText([...card.rules, ...card.modes ?? []].join("\n")) };
    void loadCardFace(def, frameLayers(def, state, card.kind), width).then(face => {
        if (face && canvas.isConnected) face.draw(canvas, values);
    });
    canvas.setAttribute("aria-hidden", "true");
    return canvas;
}

type Submit = (answer: DecisionAnswer) => void;
type Focus = (kind: SubjectKind, id: number) => boolean;
export type ChoiceControls = { focus?: Focus; advance?: () => void };

function subjectName(view: View, subject: { kind: string; id: number }) {
    if (subject.kind === SubjectKind.Player) return view.players[subject.id]?.name ?? "Player " + (subject.id + 1);
    return visibleObjects(view).get(subject.id)?.name ?? "Object " + subject.id;
}

export function visibleObjects(view: View) {
    return new Map([...view.players.flatMap(player => [
        ...player.battlefield, ...player.graveyard, ...player.hand ?? [], ...player.libraryTop ? [player.libraryTop] : [],
    ]), ...view.exile, ...view.commandZone ?? [], ...view.stack, ...view.resolving ? [view.resolving] : []]
        .map(object => [object.id, object]));
}

function orderSelection(panel: HTMLElement, options: readonly { label: string; card?: VisibleCard }[], min: number, max: number,
    submit: Submit, repeated = false) {
    const list = element("div", undefined, "online-choice-list");
    const chosen: number[] = [];
    const labels: HTMLButtonElement[] = [];
    const confirm = button("Confirm", () => submit([...chosen]), "online-primary");
    const status = element("p", undefined, "online-choice-count");
    const undo = button("Undo last target", () => { chosen.pop(); refresh(); });
    for (const [index, option] of options.entries()) {
        const item = button("", () => toggle(index));
        item.setAttribute("aria-pressed", "false");
        const rank = element("span", "", "online-choice-rank");
        const label = element("span");
        setCardText(label, option.label);
        const image = option.card && onlineCardImage(option.card, 120);
        item.append(rank, label);
        if (image) item.append(image);
        labels.push(item);
        list.append(item);
    }
    function refresh() {
        for (const [index, label] of labels.entries()) {
            const ranks = chosen.flatMap((option, rank) => option === index ? [rank + 1] : []);
            label.setAttribute("aria-pressed", String(ranks.length > 0));
            label.firstElementChild.textContent = ranks.join(", ");
        }
        undo.disabled = !chosen.length;
        confirm.disabled = chosen.length < min || chosen.length > max;
        status.textContent = chosen.length + " selected · " + (min === max ? min : min + "–" + max) + " allowed";
    }
    function toggle(index: number) {
        const existing = chosen.indexOf(index);
        if (existing >= 0 && !repeated) chosen.splice(existing, 1);
        else if (max === 1) chosen.splice(0, 1, index);
        else if (chosen.length < max) chosen.push(index);
        refresh();
    }
    panel.append(list, status, confirm, ...repeated ? [undo] : []);
    refresh();
    return toggle;
}

function numbers(panel: HTMLElement, rows: readonly { name: string; max: number; min?: number }[],
    submit: (values: number[]) => void, total?: number) {
    const form = element("form", undefined, "online-number-form");
    const inputs = rows.map(({ name, max, min = 0 }) => {
        const field = element("label", name);
        const input = element("input");
        input.type = "number";
        input.step = "1";
        input.min = String(min);
        input.max = String(max);
        input.value = String(min);
        input.required = true;
        field.append(input);
        form.append(field);
        return input;
    });
    const confirm = element("button", "Confirm", "online-primary");
    confirm.type = "submit";
    const values = () => inputs.map(input => input.valueAsNumber);
    const allotted = element("output");
    function update() {
        const sum = values().reduce((a, b) => a + b, 0);
        if (total !== undefined) allotted.textContent = sum + " of " + total + " assigned";
        confirm.disabled = values().some(value => !Number.isSafeInteger(value))
            || inputs.some(input => !input.validity.valid) || (total !== undefined && sum !== total);
    }
    form.append(allotted, confirm);
    form.oninput = update;
    form.onsubmit = event => { event.preventDefault(); if (!confirm.disabled) submit(values()); };
    panel.append(form);
    update();
}

function actions(panel: HTMLElement, choice: Extract<PlayerDecision, { kind: DecisionKind.Actions }>,
    view: View, submit: Submit): ChoiceControls {
    const options = element("div", undefined, "online-choice-list");
    const objects = visibleObjects(view);
    const show = (filter?: number) => {
        options.replaceChildren();
        if (filter !== undefined) options.append(button("Show all actions", () => show()));
        for (const [index, option] of choice.options.entries()) {
            if (filter !== undefined && option.source !== filter) continue;
            options.append(button(option.label, () => submit(index),
                option.kind === ActionKind.Pass || option.kind === ActionKind.Confirm ? "online-primary" : undefined));
        }
    };
    panel.append(options);
    show();

    if (choice.bandCandidates?.length) {
        const groups = element("details");
        groups.append(element("summary", "Form attacking bands"));
        const fields = choice.bandCandidates.map(id => {
            const control = select(objects.get(id)?.name ?? "Attacker", [
                ["0", "No band"], ...choice.bandCandidates.map((_, index) => [String(index + 1), "Band " + (index + 1)] as const),
            ], String((view.bands.findIndex(band => band.includes(id))) + 1));
            groups.append(control.field);
            return control;
        });
        groups.append(button("Confirm bands", () => {
            const bands = new Map<string, number[]>();
            fields.forEach((field, i) => {
                const group = field.value();
                if (group === "0") return;
                if (!bands.has(group)) bands.set(group, []);
                bands.get(group).push(choice.bandCandidates[i]);
            });
            submit({ bands: [...bands.values()] });
        }));
        panel.append(groups);
    }
    const advance = choice.options.findIndex(option => [ActionKind.Pass, ActionKind.Advance, ActionKind.Confirm].includes(option.kind));
    return {
        advance: advance >= 0 ? () => submit(advance) : undefined,
        focus: (kind, id) => {
            if (kind !== SubjectKind.Object || !choice.options.some(option => option.source === id)) return false;
            show(id);
            options.querySelectorAll("button")[1]?.focus();
            return true;
        },
    };
}

export function decisionControls(panel: HTMLElement, decision: PlayerDecision, view: View, submit: Submit): ChoiceControls {
    panel.append(element("h2", "sourceName" in decision && decision.sourceName ? decision.sourceName : "Your decision"));
    if ("prompt" in decision && decision.prompt) {
        const prompt = element("p");
        setCardText(prompt, decision.prompt);
        panel.append(prompt);
    }
    switch (decision.kind) {
        case DecisionKind.Actions: return actions(panel, decision, view, submit);
        case DecisionKind.Options:
            for (const [index, option] of decision.options.entries()) panel.append(button(option, () => submit(index)));
            break;
        case DecisionKind.Targets: {
            const objects = visibleObjects(view);
            panel.append(element("p", decision.effect ?? ("Choose " + decision.count + (decision.count === 1 ? " target." : " targets."))));
            const toggle = orderSelection(panel, decision.options.map(option => ({
                label: option.label,
                card: option.kind === SubjectKind.Object && "faceDown" in (objects.get(option.id) ?? {})
                    ? objects.get(option.id) as VisibleCard : undefined,
            })), decision.count, decision.count, submit, true);
            if (decision.cancellable) panel.append(button("Cancel", () => submit(null)));
            return { focus: (kind, id) => {
                const index = decision.options.findIndex(option => option.kind === kind && option.id === id);
                if (index < 0) return false;
                toggle(index);
                return true;
            } };
        }
        case DecisionKind.Cards:
            if (decision.presentation === CardChoicePresentation.Look) {
                const cards = element("div", undefined, "online-choice-list");
                for (const option of decision.options) {
                    const item = element("div", option.label);
                    const image = option.card && onlineCardImage(option.card);
                    if (image) item.append(image);
                    cards.append(item);
                }
                panel.append(cards, button("Done", () => submit([]), "online-primary"));
            } else {
                if (decision.earlierChoices?.length)
                    panel.append(element("p", decision.earlierChoices.map(choice => view.players[choice.player].name + " · " + choice.label).join(" · ")));
                const toggle = orderSelection(panel, decision.options, decision.min, decision.max, submit);
                if (decision.cancellable) panel.append(button("Cancel", () => submit(null)));
                return { focus: (kind, id) => {
                    const index = kind === SubjectKind.Object ? decision.options.findIndex(option => option.card?.id === id) : -1;
                    if (index < 0) return false;
                    toggle(index);
                    return true;
                } };
            }
            break;
        case DecisionKind.Number:
            numbers(panel, [{ name: decision.prompt || "Amount", min: decision.min, max: decision.max }], ([value]) => submit(value));
            break;
        case DecisionKind.ManaSpend:
            numbers(panel, [...cardColours.map(colour => colourNames[colour]), "Colorless"]
                .map(name => ({ name, max: decision.total })), submit, decision.total);
            break;
        case DecisionKind.DamageAllocation:
            numbers(panel, decision.hits.map(hit => ({ name: hit.sourceName + " → " + hit.recipientName, max: hit.max })),
                submit, decision.total);
            break;
        case DecisionKind.CombatDamage:
            if (decision.reassign) panel.append(element("p", "Reassign damage. A shared blocker received less than lethal damage."));
            numbers(panel, decision.recipients.map(recipient => ({ name: subjectName(view, recipient), max: decision.total })),
                submit, decision.total);
            break;
    }
    if ("cancellable" in decision && decision.cancellable) panel.append(button("Cancel", () => submit(null)));
    return {};
}
