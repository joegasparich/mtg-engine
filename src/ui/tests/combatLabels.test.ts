import { DecisionKind } from "@engine/PlayerDecision";
import { CanvasTextMetrics, Container, Point, Text } from "pixi.js";
import { PlayerActions } from "@engine/actions";
import { CombatManager } from "@engine/CombatManager";
import { CardChoiceVisibility, GameEvent_Advance, GameEvent_GoToStep } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import Game, { game } from "@engine/Game";
import type { CardObject } from "@engine/GameObject";
import { StepIndex } from "@engine/Step";
import { addTestCard, GRIZZLY_BEARS, passPriorityRound, startMainPhase } from "@engine/tests/testData";
import UIRoot, { pixi } from "@ui/UIRoot";
import { cardData } from "~/index";
import { UICombat } from "@ui/UICombat";
import { UIResolutionChoice } from "@ui/UIResolutionChoice";
import * as drawing from "@ui/drawUtility";

vi.mock("@ui/UIRoot", () => ({
    pixi: { stage: new Container(), renderer: { resolution: 1 }, ticker: { add: vi.fn() } },
}));

test("combat labels and the targeting arrow follow the current blocker selection", () => {
    const element = () => ({ append: vi.fn(), setAttribute: vi.fn(), addEventListener: vi.fn(), replaceChildren: vi.fn() });
    vi.stubGlobal("document", { createElement: element, body: element() });
    vi.stubGlobal("window", { addEventListener: vi.fn() });
    vi.spyOn(CanvasTextMetrics, "measureText").mockImplementation(text => ({
        width: text.length * 7, height: text.split("\n").length * 14,
    } as CanvasTextMetrics));
    try {
        Game.init();
        const attacker = game.addPlayer([]);
        const defender = game.addPlayer([]);
        const bears = addTestCard(cardData[GRIZZLY_BEARS], attacker, attacker.battlefield);
        const blocker = addTestCard(cardData[GRIZZLY_BEARS], defender, defender.battlefield);
        startMainPhase();
        const layer = new Container();
        const blockerView = Object.assign(layer.addChild(new Container()), { art: new Container(), setCombatDisplay: vi.fn() });
        blockerView.position.set(120, 80);
        const mousePos = new Point(240, 200);
        const root = { getCardView: (card: CardObject) => card === blocker ? blockerView : undefined,
            players: [{ player: attacker }], mousePos, focusCardSelection: vi.fn() } as unknown as UIRoot;
        const combat = new UICombat(root);
        const tick = vi.mocked(pixi.ticker.add).mock.lastCall[0];
        const draw = vi.spyOn(drawing, "drawArrow");
        const overlay = pixi.stage.children[0];
        const captions = () => overlay.children.flatMap(badge => badge.children.filter(child => child instanceof Text).map(t => t.text));

        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        new PlayerActions.DeclareAttacker(bears).perform(attacker);
        gameEventManager.addEvent(new GameEvent_Advance(attacker));
        CombatManager.setLabels(blocker, new Map([[blocker, "First label"]]));
        expect(captions()).toEqual(["Attack 1", "First label"]);
        const source = {};
        const assign = (selected: readonly CardObject[]) =>
            CombatManager.setLabels(source, new Map([[bears, selected.includes(bears) ? "Selected" : "Available"]]));
        game.requestResolutionChoice({
            player: attacker, sourceName: "Test choice", prompt: "Choose cards.", options: [bears, blocker],
            count: 2, minCount: 0, visibility: CardChoiceVisibility.Public, earlierChoices: [],
            preview: assign,
        }, assign);
        const choice = game.pendingResolutionChoice;
        const decision = game.currentDecision(attacker);
        if (decision?.kind !== DecisionKind.Cards) throw new Error("Expected card decision");
        const picker = new UIResolutionChoice(root, decision, choice);
        expect(captions()).toEqual(["Attack 1\nAvailable", "First label"]);
        picker.cardSelection.toggle(bears);
        expect(captions()).toEqual(["Attack 1\nSelected", "First label"]);
        choice.submit(attacker, []);
        expect(captions()).toEqual(["Attack 1\nAvailable", "First label"]);
        passPriorityRound();
        combat.handleBlockerClick(blocker);
        CombatManager.setLabels(bears, new Map([[blocker, "Second label"]]));
        expect(captions()).toEqual(["Block attack 1\nAvailable", "Choose target\nFirst label\nSecond label"]);
        tick(undefined);
        const arrow = draw.mock.lastCall[0];
        expect(draw).toHaveBeenLastCalledWith(arrow, new Point(120, 80), mousePos, drawing.targetingArrowStyle);
        mousePos.set(90, 45);
        blockerView.position.set(110, 70);
        tick(undefined);
        expect(draw).toHaveBeenLastCalledWith(arrow, new Point(110, 70), new Point(90, 45), drawing.targetingArrowStyle);
        combat.handleBlockerClick(blocker);
        tick(undefined);
        expect(arrow.visible).toBe(false);
        combat.handleBlockerClick(blocker);
        combat.handleBlockerClick(bears);
        tick(undefined);
        expect(CombatManager.blockingCreatures.get(blocker)?.has(bears)).toBe(true);
        expect(arrow.visible).toBe(false);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.SecondMain));
        expect(captions()).toEqual([]);
    } finally {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    }
});
