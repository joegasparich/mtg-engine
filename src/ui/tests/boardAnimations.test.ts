import { Container,Point,RenderLayer } from "pixi.js";
import { makeAbility } from "@engine/abilities";
import Game,{ game } from "@engine/Game";
import { type CardObject } from "@engine/GameObject";
import { DamagePreventionKind,DamageRedirectionKind } from "@engine/effects/DamagePrevention";
import { DamageKind,GameEvent_DealDamage,GameEvent_TapCard,GameRecordType } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import { addTestCard,GRIZZLY_BEARS,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";
import UICard from "@ui/UICard";
import { uiRoot } from "@ui/UIRoot";
import { AnimationQueue,atPlayback } from "@ui/animationQueue";
import { BoardAnimations } from "@ui/boardAnimations";
import { faceDownCreature } from "@engine/effects/Layers";
import * as artwork from "@ui/cardFace";

vi.mock("@ui/UIRoot", () => ({
    uiRoot: { cardOverlay: new RenderLayer() },
    pixi: { screen: { width: 900, height: 700 } },
}));

function boardFixture() {
    Game.init();
    const owner = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    startMainPhase();
    const bear = () => addTestCard(cardData[GRIZZLY_BEARS], owner, owner.battlefield);
    const source = bear(), creature = bear();
    const queue = new AnimationQueue(() => false);
    const stage = new Container();
    const views = new Map<CardObject, UICard>();
    const leave = vi.fn();
    const showPlayerImpact = vi.fn();
    const getCardView = (object: CardObject) => views.get(object);
    Object.assign(uiRoot, {
        animations: queue, getCardView, showPlayerImpact,
        playerStatusPosition: () => new Point(400, 100),
        stackAbilityPosition: (): undefined => undefined, zonePosition: (): undefined => undefined,
        zoneAnimation: () => atPlayback(leave),
    });
    const board = new BoardAnimations(uiRoot);
    const mount = (object: CardObject, x: number) => {
        const view = stage.addChild(new UICard(object));
        view.position.set(x, 40);
        view.layout(x, 40);
        views.set(object, view);
        return view;
    };
    vi.spyOn(artwork, "loadCardFace").mockResolvedValue(undefined);
    const sourceView = mount(source, 10);
    gameEventManager.records.onBatch(records => board.batch(records));
    return { source, sourceView, creature, owner, opponent, queue, board, mount, leave, showPlayerImpact };
}
afterEach(() => vi.restoreAllMocks());

test("a face-down permanent visibly reveals, taps, takes damage and leaves in order even when it is already dead", async () => {
    const { creature, source, queue, mount, leave, board } = boardFixture();
    creature.faceDown = true;
    const view = mount(creature, 110);
    const present = vi.spyOn(view, "present");
    creature.faceDown = false;
    gameEventManager.addEvent(new GameEvent_TapCard(creature));
    gameEventManager.addEvent(new GameEvent_DealDamage(source, creature, 3));
    expect(creature.retired).toBe(true);
    expect(leave).not.toHaveBeenCalled();
    await Promise.resolve();
    queue.advance(100);
    expect(view.animationOffset.scale.x).toBeLessThan(1);
    expect(present).not.toHaveBeenCalled();
    queue.advance(100);
    expect(present.mock.lastCall[0]).toMatchObject({ faceDown: false, damage: 0, tapped: false });
    queue.advance(160);
    expect(view.animationOffset.scale.x).toBe(1);
    expect(view.angle).toBe(0);
    queue.advance(95);
    expect(view.angle).toBeCloseTo(45);
    expect(board.layer.children).toHaveLength(0);
    queue.advance(95);
    expect(view.angle).toBe(90);
    expect(board.layer.children).toHaveLength(1);
    queue.advance(280);
    expect(present.mock.lastCall[0]).toMatchObject({ damage: 3 });
    expect(leave).not.toHaveBeenCalled();
    queue.finish();
    expect(leave).toHaveBeenCalledTimes(1);
    expect(board.layer.children).toHaveLength(0);
});

test("simultaneous noncombat hits fly together to the final recipients and a prevented hit creates no flight", () => {
    const { source, creature, opponent, owner, mount, queue, board, showPlayerImpact } = boardFixture();
    mount(creature, 110);
    const rules = gameEventManager.effects.damagePrevention;
    rules.register({ kind: DamageRedirectionKind.Points, recipient: creature, destination: opponent, amount: 1 }, { object: source });
    rules.register({ kind: DamagePreventionKind.Points, target: owner, amount: 2 }, { object: source });
    gameEventManager.performSimultaneous([
        new GameEvent_DealDamage(source, creature, 2), new GameEvent_DealDamage(source, owner, 2),
    ]);
    expect([creature.damageTaken, opponent.life, owner.life]).toEqual([1, 19, 20]);
    expect(board.layer.children).toHaveLength(2);
    expect(showPlayerImpact).not.toHaveBeenCalled();
    queue.advance(280);
    expect(showPlayerImpact).toHaveBeenCalledExactlyOnceWith(opponent, "Player 1 · 19 life");
    expect(board.layer.children.map(ring => ring.x).sort((a, b) => a - b)).toEqual([110, 400]);
    queue.finish();
    expect(board.layer.children).toHaveLength(0);
});

test("combat damage moves the source into contact and returns it as the recipient flashes", () => {
    const { creature, source, sourceView, queue, board, mount } = boardFixture();
    mount(creature, 110);
    gameEventManager.addEvent(new GameEvent_DealDamage(source, creature, 1, DamageKind.Combat));
    queue.advance(120);
    expect(sourceView.animationOffset.x).toBeGreaterThan(0);
    expect(board.layer.children).toHaveLength(0);
    queue.advance(120);
    expect(sourceView.animationOffset.x).toBeGreaterThan(0);
    expect(board.layer.children).toHaveLength(1);
    queue.finish();
    expect(sourceView.animationOffset.x).toBe(0);
});

test("a controller's inspected face cannot leak through the first half of a queued public reveal", async () => {
    const { creature, queue, mount } = boardFixture();
    creature.faceDown = true;
    const view = mount(creature, 110);
    Object.defineProperty(uiRoot, "viewingPlayer", { configurable: true, value: creature.controller });
    try {
        view.emit("pointerover", undefined);
        view.onRender(undefined);
        expect(vi.mocked(artwork.loadCardFace).mock.lastCall[0]).toBe(creature.card.def);
        creature.faceDown = false;
        await Promise.resolve();
        queue.advance(100);
        view.onRender(undefined);
        expect(vi.mocked(artwork.loadCardFace).mock.lastCall[0]).toBe(faceDownCreature);
        queue.advance(100);
        view.onRender(undefined);
        expect(vi.mocked(artwork.loadCardFace).mock.lastCall[0]).toBe(creature.card.def);
    } finally {
        Reflect.deleteProperty(uiRoot, "viewingPlayer");
    }
});

test("one resolution pulses the source once for all of its instructions, even after the source leaves", () => {
    const { source, sourceView, queue, board } = boardFixture();
    const sourcePosition = sourceView.getGlobalPosition();
    board.remember(source, sourcePosition);
    sourceView.removeFromParent();
    const observe = vi.fn(card => board.source(card));
    const effects = gameEventManager.effects;
    const stop = effects.onApplied(observe);
    try {
        const ability = makeAbility({ parts: {} }, source);
        effects.resolveFrom(source, () => {
            effects.resolveOneShot(ability, () => {});
            effects.resolveOneShot(ability, () => {});
        });
        expect(observe).toHaveBeenCalledExactlyOnceWith(source);
        expect(board.layer.children[0].position).toMatchObject({ x: sourcePosition.x, y: sourcePosition.y });
        queue.finish();
        expect(board.layer.children).toHaveLength(0);
    } finally { stop(); }
});

test("each blocker advances toward its attacker in the same declaration batch", () => {
    const { creature, source, sourceView, mount, queue, board } = boardFixture();
    const other = addTestCard(cardData[GRIZZLY_BEARS], creature.owner, creature.owner.battlefield);
    mount(creature, 110);
    const otherView = mount(other, 210);
    board.batch([source, other].map(blocker => ({
        type: GameRecordType.BecomesBlockedBy, attacker: creature, blocker, combatNumber: 1,
    })));
    queue.advance(120);
    expect(sourceView.animationOffset.x).toBeGreaterThan(0);
    expect(otherView.animationOffset.x).toBeLessThan(0);
    queue.finish();
    expect(sourceView.animationOffset.x).toBeCloseTo(0);
    expect(otherView.animationOffset.x).toBeCloseTo(0);
});
