import Game,{ game } from "@engine/Game";
import { DecisionKind } from "@engine/PlayerDecision";
import { addTestCard,FOREST,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { UIResolutionChoice } from "@ui/UIResolutionChoice";
import * as artwork from "@ui/cardFace";
import { cardData } from "~/index";

test("Demonic Tutor shows each eligible library card as a tile and selects the clicked copy", () => {
    class Element extends EventTarget {
        className = "";
        classList = { add: vi.fn() };
        style = { setProperty: vi.fn(), width: "", height: "" };
        getBoundingClientRect = () => ({ left: 110, top: 80, width: 125, height: 175 });
        showPopover = vi.fn();
        remove = vi.fn();
        append = vi.fn();
        replaceChildren = vi.fn();
        setAttribute = vi.fn();
    }
    vi.stubGlobal("window", Object.assign(new EventTarget(), { innerWidth: 900, innerHeight: 700 }));
    const elements: Element[] = [];
    vi.stubGlobal("document", { createElement: () => {
        const element = new Element();
        elements.push(element);
        return element;
    } });
    const faces = vi.spyOn(artwork, "loadCardFace").mockResolvedValue(undefined);
    try {
        Game.init();
        const caster = game.addPlayer([]);
        const opponent = game.addPlayer([]);
        startMainPhase();
        const copies = [0, 1].map(() => addTestCard(cardData[FOREST], caster, caster.library));
        addTestCard(cardData.find(def => def.name === "Island"), opponent, opponent.library);
        const tutor = addTestCard(cardData.find(def => def.name === "Demonic Tutor"), caster, caster.hand);
        game.stack.spellCast(caster, tutor);
        passPriorityRound();
        const choice = game.currentDecision(caster);
        if (choice?.kind !== DecisionKind.Cards) throw new Error("Expected a library search");
        const panel = new UIResolutionChoice(undefined, choice, game.pendingResolutionChoice);
        const grid = elements.find(element => element.className === "card-pile-grid");
        const buttons = grid.append.mock.calls.map(([item]) => item.append.mock.calls[0][0] as Element);
        expect(buttons).toHaveLength(2);
        expect(faces.mock.calls.map(([def]) => def.name)).toEqual(["Forest", "Forest"]);
        const index = choice.options.findIndex(entry => entry.card.id === copies[1].id);
        const item = grid.append.mock.calls[index][0] as Element;
        item.dispatchEvent(new Event("pointerenter"));
        const preview = elements.find(el => el.className === "card-hover-preview");
        expect(preview.showPopover).toHaveBeenCalledOnce();
        expect(preview.style).toMatchObject({ width: "281.25px", height: "393.75px" });
        expect(grid.append.mock.calls).toHaveLength(2);
        buttons[index].dispatchEvent(new Event("click"));
        panel.close();
        expect(preview.remove).toHaveBeenCalledOnce();
        expect(caster.hand.objects.map(card => card.card)).toEqual([copies[1].card]);
    } finally {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    }
});
