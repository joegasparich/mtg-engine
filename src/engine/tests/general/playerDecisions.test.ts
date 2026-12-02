import { StepIndex } from "@engine/Step";
import Game,{ game } from "@engine/Game";
import { CardChoicePresentation,CardChoiceVisibility,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { ActionKind,DecisionKind } from "@engine/PlayerDecision";
import { SubjectKind } from "@engine/PlayerObservation";
import { addTestCard,FOREST,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";
import { prepareOpenAIDecision } from "~/ai/openaiDecisions";

const def = (name: string) => cardData.find(card => card.name === name);
beforeEach(() => Game.init());

test("a headless match reaches game over using only seat observations and serialized decisions", () => {
    for (let seat = 0; seat < 2; seat++) game.addPlayer(Array<number>(9).fill(FOREST));
    game.startGame();
    let count = 0;
    while (!game.observe(0).isOver) {
        const view = game.observe(0);
        const decision = game.currentDecision(view.chooser);
        expect(game.currentDecision(1 - view.chooser)).toBeNull();
        if (!decision || ++count > 300) throw new Error("Headless match stopped progressing");
        let answer: number | number[];
        if (decision.kind === DecisionKind.Actions) {
            let index = decision.options.findIndex(option => option.kind === ActionKind.Play);
            if (index < 0) index = decision.options.findIndex(option =>
                [ActionKind.Advance, ActionKind.Confirm, ActionKind.Pass].includes(option.kind));
            answer = index;
        } else if (decision.kind === DecisionKind.Cards) answer = decision.options.slice(0, decision.min).map((_, i) => i);
        else throw new Error(`Unexpected decision ${decision.kind}`);
        expect(game.submitDecision(view.chooser, decision.id, answer)).toBe(true);
        expect(game.submitDecision(view.chooser, decision.id, answer)).toBe(false);
    }
    expect(count).toBeGreaterThan(10);
    expect(game.currentDecision()).toBeNull();
    expect(game.observe(0).players.every(player => player.battlefield.length > 0)).toBe(true);
});

test("observations detach live state and respect private looks, blind choices and face-down cards", () => {
    const a = game.addPlayer([]);
    const b = game.addPlayer([]);
    startMainPhase();
    addTestCard(def("Chaos Orb"), b, b.library);
    const hand = addTestCard(def("Counterspell"), b, b.hand);
    const masked = addTestCard(def("Air Elemental"), b, b.battlefield);
    masked.faceDown = true;
    const snapshot = game.observe(a.id);
    expect(snapshot.players[b.id]).toMatchObject({ librarySize: 1, handSize: 1, battlefield: [{ power: 2, toughness: 2, faceDown: true }] });
    expect(JSON.stringify(snapshot)).not.toMatch(/Chaos Orb|Counterspell|Air Elemental/);
    expect(game.observe(b).players[b.id].battlefield[0].inspectedName).toBe("Air Elemental");
    const publicSnapshot = game.observe(null, true);
    expect(publicSnapshot.viewer).toBeNull();
    expect(publicSnapshot.players[b.id].battlefield[0].image).toBeUndefined();
    expect(JSON.stringify(publicSnapshot)).not.toMatch(/Chaos Orb|Counterspell|Air Elemental/);
    snapshot.players[b.id].manaPool.fill(5);
    expect(b.manaPool).toEqual([0, 0, 0, 0, 0, 0]);

    const details = { player: a, sourceName: "Test", prompt: "Choose", visibility: CardChoiceVisibility.Private as const, options: [hand] };
    game.requestResolutionChoice({ ...details, count: 1, presentation: CardChoicePresentation.SingleCardList,
        optionName: () => "Card 1" }, () => {});
    const blind = game.currentDecision(a);
    expect(JSON.stringify(blind)).not.toContain("Counterspell");
    if (blind.kind !== DecisionKind.Cards) throw new Error("Expected card choice");
    expect(blind.options[0].label).toBe("Card 1");
    expect(blind.options[0].card).toBeUndefined();
    expect(game.submitDecision(a, blind.id, [0])).toBe(true);
    game.requestResolutionChoice({ ...details, count: 0, presentation: CardChoicePresentation.Look, lookAtOptions: true }, () => {});
    const look = game.currentDecision(a);
    expect(game.observe(a).lookingAt.map(card => card.name)).toEqual(["Counterspell"]);
    expect(game.observe(null).lookingAt).toEqual([]);
    expect(game.currentDecision(b)).toBeNull();
    expect(game.submitDecision(b, look.id, [])).toBe(false);
    expect(game.submitDecision(a, look.id, [])).toBe(true);
    expect(game.observe(a).lookingAt).toEqual([]);
});

test("a Decisions API answer plays a spell and a second answer targets a legal recipient exactly once", () => {
    const a = game.addPlayer([]);
    const b = game.addPlayer([]);
    startMainPhase();
    addTestCard(def("Demonic Tutor"), b, b.hand);
    addTestCard(def("Lightning Bolt"), a, a.hand);
    game.infiniteMana = true;
    const decision = game.currentDecision(a);
    const prepared = prepareOpenAIDecision(game, a.id, decision.id);
    const request = JSON.parse(JSON.stringify(prepared.request)) as typeof prepared.request;
    expect(JSON.stringify(request)).not.toContain("Demonic Tutor");
    const question = request.questions[0];
    const bolt = question.choices.find(option => option.value.includes("Play Lightning Bolt"));
    expect(prepared.submitResponse({ answers: [{ type: "choice", name: "old", choice: bolt.value }] })).toBe(false);
    expect(prepared.submitResponse({ answers: [{ type: "choice", name: question.name, choice: "fabricated" }] })).toBe(false);
    const response = { answers: [{ type: "choice", name: question.name, choice: bolt.value }] };
    expect(prepared.submitResponse(response)).toBe(true);
    expect(prepared.submitResponse(response)).toBe(false);
    const targets = game.currentDecision(a);
    if (targets.kind !== DecisionKind.Targets) throw new Error("Expected target choice");
    expect(targets.options.map(option => option.kind)).toEqual([SubjectKind.Player, SubjectKind.Player]);
    const target = targets.options.findIndex(option => option.id === b.id);
    expect(game.submitDecision(a, targets.id, [target, target])).toBe(false);
    expect(game.submitDecision(b, targets.id, [target])).toBe(false);
    expect(game.submitDecision(a, targets.id, [target])).toBe(true);
    expect(game.observe(a).stack[0].targets).toEqual([{ kind: SubjectKind.Player, id: b.id }]);
    for (const seat of [a, b]) {
        const pass = game.currentDecision(seat);
        if (pass.kind !== DecisionKind.Actions) throw new Error("Expected priority");
        expect(game.submitDecision(seat, pass.id, pass.options.findIndex(option => option.kind === ActionKind.Pass))).toBe(true);
    }
    expect(game.observe(b).players[b.id].life).toBe(17);
});

test("bounded numeric and allocation candidates are validated locally before a remote choice", () => {
    const a = game.addPlayer([]);
    game.addPlayer([]);
    startMainPhase();
    const chosen = vi.fn();
    game.requestNumberChoice({ kind: ResolutionChoiceKind.X, player: a, sourceName: "X", max: Number.MAX_SAFE_INTEGER }, chosen, n => n === 4);
    const x = game.currentDecision(a);
    const only = prepareOpenAIDecision(game, a.id, x.id, { candidates: [{ label: "Three", answer: 3 }, { label: "Four", answer: 4 }] });
    expect(only.request).toBeNull();
    expect(only.submitOnlyChoice()).toBe(true);
    expect(chosen).toHaveBeenCalledExactlyOnceWith(4);
    const source = addTestCard(def("Grizzly Bears"), a, a.battlefield);
    game.requestCombatDamageChoice({ player: a, source, recipients: [source, a], total: 3 }, false, a => a[0] >= 2, chosen);
    const damage = game.currentDecision(a);
    expect(damage.kind).toBe(DecisionKind.CombatDamage);
    expect(game.canSubmitDecision(a, damage.id, [1, 2])).toBe(false);
    expect(game.submitDecision(a, damage.id, [2, 1])).toBe(true);
    expect(chosen).toHaveBeenLastCalledWith([2, 1]);
});

test("Word of Command routes the controlled player's required X and target decisions to the caster", () => {
    const caster = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    startMainPhase();
    const word = addTestCard(def("Word of Command"), caster, caster.hand);
    addTestCard(def("Howl from Beyond"), opponent, opponent.hand);
    const bears = addTestCard(def("Grizzly Bears"), caster, caster.battlefield);
    opponent.manaPool[2] = 3;
    caster.manaPool[2] = 2;
    expect(game.stack.spellCast(caster, word, [opponent])).toBe(true);
    for (const seat of [caster, opponent]) {
        const menu = game.currentDecision(seat);
        if (menu.kind !== DecisionKind.Actions) throw new Error("Expected priority");
        game.submitDecision(seat, menu.id, menu.options.findIndex(option => option.kind === ActionKind.Pass));
    }
    const hand = game.currentDecision(caster);
    expect(game.submitDecision(opponent, hand.id, [0])).toBe(false);
    expect(game.submitDecision(caster, hand.id, [0])).toBe(true);
    const x = game.currentDecision(caster);
    expect(x).toMatchObject({ kind: DecisionKind.Number, chooser: caster.id, player: opponent.id, cancellable: false });
    expect(game.observe(caster).players[opponent.id].hand.map(card => card.name)).toEqual(["Howl from Beyond"]);
    expect(game.currentDecision(opponent)).toBeNull();
    expect(game.submitDecision(caster, x.id, null)).toBe(false);
    expect(game.submitDecision(caster, x.id, 2)).toBe(true);
    const target = game.currentDecision(caster);
    if (target.kind !== DecisionKind.Targets) throw new Error("Expected target");
    expect(target.options.map(card => card.id)).toEqual([bears.id]);
    expect(game.submitDecision(caster, target.id, [0])).toBe(true);
    expect(game.observe(caster).players[opponent.id].hand).toBeUndefined();
});

test("combat declaration menus update after each edit, including bands, blocks and withdrawal", () => {
    const a = game.addPlayer([]);
    const b = game.addPlayer([]);
    const bander = addTestCard(def("Benalish Hero"), a, a.battlefield);
    const bear = addTestCard(def("Grizzly Bears"), a, a.battlefield);
    const blocker = addTestCard(def("Hill Giant"), b, b.battlefield);
    startMainPhase();
    const select = (kind: ActionKind, source?: number, target?: number) => {
        const d = game.currentDecision();
        if (d?.kind !== DecisionKind.Actions) throw new Error("Expected action menu");
        const index = d.options.findIndex(o => o.kind === kind && o.source === source && (target === undefined || target === o.target));
        expect(index).toBeGreaterThanOrEqual(0);
        expect(game.submitDecision(d.chooser, d.id, index)).toBe(true);
        expect(game.submitDecision(d.chooser, d.id, index)).toBe(false);
    };
    while (game.observe(a).step !== StepIndex.DeclareAttackers) select(ActionKind.Pass);
    select(ActionKind.Attack, bander.id);
    select(ActionKind.Attack, bear.id);
    const band = game.currentDecision(a);
    expect(game.submitDecision(a, band.id, { bands: [[bear.id, 999999]] })).toBe(false);
    expect(game.submitDecision(a, band.id, { bands: [[bander.id, bear.id]] })).toBe(true);
    expect(game.observe(b).bands).toEqual([[bander.id, bear.id]]);
    select(ActionKind.Confirm);
    while (game.observe(a).step !== StepIndex.DeclareBlockers) select(ActionKind.Pass);
    select(ActionKind.Block, blocker.id, bear.id);
    expect(game.observe(a).blocks).toHaveLength(2);
    select(ActionKind.Withdraw, blocker.id);
    expect(game.observe(a).blocks).toEqual([]);
    select(ActionKind.Block, blocker.id, bander.id);
    select(ActionKind.Confirm);
    expect(game.observe(a).priorityPlayer).toBe(a.id);
});
