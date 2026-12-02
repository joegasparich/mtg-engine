import { AIMode,DecisionModel } from "~/ai/decisionModel.mjs";
import { DeckSet,deckSets } from "~/decks/deckCollections";
import { elderDragonDecks } from "~/decks/elderDragons";
import { createDraftPackPicker } from "@ui/draftPackPicker";
import { CommandKind,OnlineFormat,maxOnlineDraftPacks,seatCount,type OnlineCommand,type OnlineSetup,type TableSnapshot } from "./protocol";
import { button,checkbox,element,select } from "./dom";

export type CommandInput = OnlineCommand extends infer Command
    ? Command extends OnlineCommand ? Omit<Command, "match"> : never : never;
export type SendCommand = (command: CommandInput) => Promise<boolean>;

const formats: readonly (readonly [OnlineFormat, string])[] = [
    [OnlineFormat.DeckCollection, "Deck collection"],
    [OnlineFormat.Commander, "Commander (EDH)"],
    [OnlineFormat.Draft, "Booster Draft"],
    [OnlineFormat.QuickTest, "Quick Test"],
];

function commanderControl(root: HTMLElement, send: SendCommand) {
    const choices = [["", "Random"], ...elderDragonDecks.map(deck => [deck.commander, deck.commander] as const)] as const;
    const control = select("Your commander", choices, "");
    control.input.onchange = () => { void send({ kind: CommandKind.Commander, commander: control.value() }); };
    root.append(control.field);
    return (frame: TableSnapshot) => {
        control.field.hidden = frame.seat === null || frame.setup.format !== OnlineFormat.Commander || frame.setup.botsOnly;
        if (control.field.hidden) return;
        control.input.value = frame.seats[frame.seat].commander ?? "";
        for (const option of control.input.options) option.disabled = !!option.value
            && frame.seats.some((seat, i) => i !== frame.seat && seat.commander === option.value);
    };
}

export function setupView(root: HTMLElement, frame: TableSnapshot, send: SendCommand) {
    const form = element("form", undefined, "online-setup");
    if (!frame.host) {
        const section = element("section", undefined, "online-setup");
        section.append(element("p", frame.seat === null ? "The table is full. You’ll spectate when the host starts."
            : "You have a seat. Waiting for the host to start."));
        const updateCommander = commanderControl(section, send);
        root.replaceChildren(section);
        return updateCommander;
    }

    const setup = frame.setup;
    const format = select("Format", formats, setup.format);
    const count = select("Seats", [["2", "2 players"], ["4", "4 players"]], setup.playerCount === 4 ? "4" : "2");
    const collection = select("Deck collection",
        Object.values(DeckSet).map(set => [set, deckSets[set].label] as const), setup.deckSet);
    const draft = element("fieldset");
    draft.id = "draft-packs";
    const picker = element("div", undefined, "draft-pack-picker");
    const booster = element("label", "Booster set");
    booster.append(element("select"));
    const addBooster = element("button", "Add booster");
    addBooster.type = "button";
    picker.append(booster, addBooster);
    const packs = element("ol");
    packs.setAttribute("aria-label", "Pack order");
    draft.append(element("legend", "Draft packs"), picker, packs, element("output"));
    const getPacks = createDraftPackPicker(draft, update, { initial: setup.rounds, maximum: maxOnlineDraftPacks });
    const bots = checkbox("Bots only", setup.botsOnly);
    const chat = checkbox("Bot chat", setup.botChat);
    const aiMode = select("AI mode", Object.values(AIMode).map(mode => [mode, mode] as const), setup.aiMode);
    const model = select("Responses model", Object.values(DecisionModel).map(id => [id, id] as const), setup.model);

    const fields = element("div", undefined, "online-setup-fields");
    fields.append(format.field, count.field, collection.field, bots.field, chat.field, aiMode.field, model.field);
    const actions = element("div", undefined, "online-controls");
    const apply = button("Apply settings", () => { void save(); });
    const start = element("button", "Start match", "online-primary");
    start.type = "submit";
    actions.append(apply, start);
    form.append(element("h2", "Set up a match"), fields, draft);
    const updateCommander = commanderControl(form, send);
    form.append(actions);
    root.replaceChildren(form);

    function read(): OnlineSetup {
        return {
            format: format.value(), playerCount: count.value() === "2" ? 2 : 4, deckSet: collection.value(),
            rounds: getPacks(), botsOnly: bots.input.checked,
            botChat: chat.input.checked, aiMode: aiMode.value(), model: model.value(),
        };
    }

    let latest = frame;
    function update() {
        const next = read();
        const regular = next.format === OnlineFormat.DeckCollection;
        count.field.hidden = collection.field.hidden = !regular;
        draft.hidden = next.format !== OnlineFormat.Draft;
        chat.field.hidden = !next.botsOnly;
        aiMode.field.hidden = next.format === OnlineFormat.QuickTest;
        model.field.hidden = aiMode.field.hidden;
        const overCapacity = !next.botsOnly && latest.seats.filter(seat => seat.name !== "Open seat").length > seatCount(next);
        start.disabled = apply.disabled = overCapacity || (!draft.hidden && !next.rounds.length);
        start.title = overCapacity ? "There are more seated players than this format supports." : "";
    }

    async function save() { return send({ kind: CommandKind.Configure, setup: read() }); }
    fields.onchange = update;
    form.onsubmit = event => {
        event.preventDefault();
        const changed = JSON.stringify(read()) !== JSON.stringify(setup);
        void (async () => {
            if (!changed || await save()) await send({ kind: CommandKind.Start });
        })();
    };
    return (snapshot: TableSnapshot) => {
        latest = snapshot;
        updateCommander(snapshot);
        update();
    };
}
