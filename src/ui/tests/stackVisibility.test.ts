import { CanvasTextMetrics, Point } from "pixi.js";
import type { Spell } from "@engine/GameObject";
import { PlayerActions } from "@engine/actions";
import { GameEvent_Advance, GameEvent_GoToStep } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import Game, { game } from "@engine/Game";
import { StepIndex } from "@engine/Step";
import { chooseTriggerOrder,addTestCard, FOREST, GRIZZLY_BEARS, passPriorityRound, startMainPhase } from "@engine/tests/testData";
import UICard from "@ui/UICard";
import { CARD_HEIGHT,CARD_WIDTH,HOVER_SCALE } from "@ui/cardDimensions";
import * as artwork from "@ui/cardFace";
import type UIRoot from "@ui/UIRoot";
import { cardData } from "~/index";
import { UIStack } from "@ui/UIStack";

vi.mock("@ui/UIRoot", () => ({ uiRoot: { get viewingPlayer() { return game.players[0]; } }, pixi: { screen: { width: 900, height: 700 } } }));

test("the stack stays hidden through both river choices and returns only if another object remains", () => {
    vi.stubGlobal("document", {
        createElement: () => ({ setAttribute: vi.fn(), getContext: (): null => null }), body: { append: vi.fn() },
    });
    vi.spyOn(CanvasTextMetrics, "measureText").mockReturnValue({ width: 60, height: 14 } as CanvasTextMetrics);
    vi.spyOn(artwork, "loadCardFace").mockResolvedValue(undefined);
    try {
        Game.init();
        const attacker = game.addPlayer([]);
        const defender = game.addPlayer([]);
        const river = cardData.find(card => card.name === "Raging River");
        addTestCard(river, attacker, attacker.battlefield);
        addTestCard(river, attacker, attacker.battlefield);
        const bears = addTestCard(cardData[GRIZZLY_BEARS], attacker, attacker.battlefield);
        const blocker = addTestCard(cardData[GRIZZLY_BEARS], defender, defender.battlefield);
        startMainPhase();
        const stack = new UIStack(game.stack, { getCardView: vi.fn() } as unknown as UIRoot);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        new PlayerActions.DeclareAttacker(bears).perform(attacker);
        gameEventManager.addEvent(new GameEvent_Advance(attacker));
        chooseTriggerOrder();
        expect(stack.visible).toBe(true);

        for (const remaining of [1, 0]) {
            passPriorityRound();
            expect(stack.visible).toBe(false);
            stack.layout();
            expect(stack.visible).toBe(false);
            game.pendingResolutionChoice.submit(defender, [blocker]);
            expect(stack.visible).toBe(false);
            game.pendingResolutionChoice.submit(attacker, [bears]);
            expect(game.stack.objects).toHaveLength(remaining);
            expect(stack.visible).toBe(remaining > 0);
        }
    } finally {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    }
});

test("a spell entering the stack casts its shadow only where the card is drawn", () => {
    vi.stubGlobal("document", {
        createElement: () => ({ setAttribute: vi.fn(), getContext: (): null => null }), body: { append: vi.fn() },
    });
    vi.spyOn(artwork, "loadCardFace").mockResolvedValue(undefined);
    try {
        Game.init();
        const player = game.addPlayer([]);
        const card = new UICard(addTestCard(cardData[GRIZZLY_BEARS], player, player.hand));
        const stack = new UIStack(game.stack, { targetingBoardOnly: false } as UIRoot);
        stack.addCard(card, new Point(30, 50));
        const travel = card.moveIntoPlace();
        for (const progress of [0, 0.25, 1]) {
            travel(progress);
            const bounds = stack.getLocalBounds();
            expect(bounds.minX).toBeCloseTo(card.x - CARD_WIDTH * card.scale.x / 2);
            expect(bounds.maxX).toBeCloseTo(card.x + CARD_WIDTH * card.scale.x / 2);
        }
        expect(card.art.getBounds().width).toBeCloseTo(CARD_WIDTH * HOVER_SCALE);
        expect(card.art.getBounds().height).toBeCloseTo(CARD_HEIGHT * HOVER_SCALE);
        stack.removeCard(card);
        expect(stack.visible).toBe(false);
    } finally {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    }
});

test("the stack fits above or beside the life totals while keeping the hover size", () => {
    vi.stubGlobal("document", {
        createElement: () => ({ setAttribute: vi.fn(), getContext: (): null => null }), body: { append: vi.fn() },
    });
    vi.spyOn(artwork, "loadCardFace").mockResolvedValue(undefined);
    try {
        Game.init();
        const player = game.addPlayer([]);
        const cards = Array.from({ length: 3 }, () => new UICard(addTestCard(cardData[GRIZZLY_BEARS], player, player.hand)));
        const lifeTotals = { top: 470, right: 546 };
        const stack = new UIStack(game.stack, { targetingBoardOnly: false } as UIRoot, undefined, () => lifeTotals);
        const origin = new Point(130, 46);
        for (const [index, card] of cards.entries()) {
            stack.addCard(card, origin);
            const start = card.getGlobalPosition();
            expect(start.x).toBeCloseTo(origin.x);
            expect(start.y).toBeCloseTo(origin.y);
            for (const view of cards.slice(0, index + 1)) view.moveIntoPlace()(1);
            expect(stack.getBounds().bottom).toBeLessThan(lifeTotals.top);
            expect(card.art.getBounds().height).toBeCloseTo(CARD_HEIGHT * HOVER_SCALE);
        }

        lifeTotals.top = 318;
        stack.layout();
        for (const card of cards) card.moveIntoPlace()(1);
        const bounds = stack.getBounds();
        expect(bounds.top).toBeGreaterThan(0);
        expect(bounds.left).toBeGreaterThan(lifeTotals.right);
        expect(bounds.right).toBeLessThan(900);
        expect(cards[0].art.getBounds().height).toBeCloseTo(CARD_HEIGHT * HOVER_SCALE);
    } finally {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    }
});

test("Balance stays face up beside the board while the opponent chooses lands to keep", () => {
    vi.stubGlobal("document", {
        createElement: () => ({ setAttribute: vi.fn(), getContext: (): null => null }), body: { append: vi.fn() },
    });
    vi.spyOn(artwork, "loadCardFace").mockResolvedValue(undefined);
    try {
        Game.init();
        const viewer = game.addPlayer([]);
        const caster = game.addPlayer([]);
        startMainPhase();
        for (const player of [caster, viewer, viewer]) addTestCard(cardData[FOREST], player, player.battlefield);
        const balance = addTestCard(cardData.find(def => def.name === "Balance"), caster, caster.hand);
        game.stack.spellCast(caster, balance);
        const stack = new UIStack(game.stack, { targetingBoardOnly: false } as UIRoot);
        const view = new UICard(game.stack.objects[0] as Spell);
        stack.addCard(view);
        passPriorityRound();
        expect(game.pendingResolutionChoice).toMatchObject({ player: viewer, count: 1 });
        expect(stack.visible && view.visible).toBe(true);
        expect(stack.x).toBeLessThan(450);
        expect(stack.eventMode).toBe("none");
        game.pendingResolutionChoice.submit(viewer, [viewer.battlefield.objects[0]]);
        expect(caster.graveyard.objects.at(-1).card).toBe(balance.card);
    } finally {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    }
});
