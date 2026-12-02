import * as drawing from "@ui/drawUtility";
import { Container,Point,RenderLayer,Texture } from "pixi.js";
import { PlayerAction_PlayCard } from "@engine/actions/PlayerAction_PlayCard";
import { OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import { GameEvent_UntapForTurn } from "@engine/events/GameEvent_UntapForTurn";
import { makeAbility } from "@engine/abilities";
import Game,{ game } from "@engine/Game";
import { type CardObject } from "@engine/GameObject";
import { DamagePreventionKind,DamageRedirectionKind } from "@engine/effects/DamagePrevention";
import { CoinSide,DamageKind,GameEvent_CoinFlipped,GameEvent_DealDamage,GameEvent_DrawCards,GameEvent_PhaseIn,GameEvent_PhaseOut,GameEvent_RevealCard,GameEvent_TapCard,GameRecordType } from "@engine/events";
import type { ZoneChanged } from "@engine/events/GameRecord";
import gameEventManager from "@engine/events/GameEventManager";
import { addTestCard,FOREST,GRIZZLY_BEARS,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";
import UICard from "@ui/UICard";
import { uiRoot } from "@ui/UIRoot";
import { AnimationQueue,atPlayback } from "@ui/animationQueue";
import { UIKeywordReminders } from "@ui/UIKeywordReminders";
import { UICoinFlip } from "@ui/UICoinFlip";
import { BoardAnimations } from "@ui/boardAnimations";
import { faceDownCreature } from "@engine/effects/Layers";
import * as artwork from "@ui/cardFace";

vi.mock("@ui/UIRoot", () => ({
    uiRoot: { cardOverlay: new RenderLayer() },
    pixi: { screen: { width: 900, height: 700 } },
}));

function boardFixture(reducedMotion = false) {
    Game.init();
    const owner = game.addPlayer([]);
    const opponent = game.addPlayer([], "Maya");
    startMainPhase();
    const bear = () => addTestCard(cardData[GRIZZLY_BEARS], owner, owner.battlefield);
    const source = bear(), creature = bear();
    const queue = new AnimationQueue(() => reducedMotion);
    const stage = new Container();
    const views = new Map<CardObject, UICard>();
    const leave = vi.fn();
    const showPlayerImpact = vi.fn();
    const getCardView = (object: CardObject) => views.get(object);
    Object.assign(uiRoot, {
        animations: queue, getCardView, showPlayerImpact,
        playerStatusPosition: () => new Point(400, 100),
        getPileCardPosition: (): undefined => undefined,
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

test("a revealed card returns to its original board position when its zone stays the same", async () => {
    const { source, sourceView, board, queue } = boardFixture();
    const front = new Texture();
    vi.mocked(artwork.loadCardFace).mockResolvedValue({ texture: front, values: artwork.faceValues(source.def) } as artwork.CardFace);
    vi.spyOn(artwork, "loadCardBack").mockResolvedValue(Texture.WHITE);
    try {
        gameEventManager.addEvent(new GameEvent_RevealCard(source));
        await vi.waitFor(() => {
            queue.advance(0);
            expect(board.layer.children).toHaveLength(1);
        });
        expect(sourceView.renderable).toBe(false);
        const display = board.layer.children[0];
        queue.advance(1280);
        expect(display.position).toMatchObject({ x: 450, y: 350 });
        queue.advance(140);
        expect(display.position).toMatchObject({ x: 230, y: 195 });
        queue.advance(140);
        expect(board.layer.children).toHaveLength(0);
        expect(sourceView.renderable).toBe(true);
        expect(sourceView.position).toMatchObject({ x: 10, y: 40 });
    } finally { front.destroy(); }
});

test.each([
    { reducedMotion: false, result: CoinSide.Tails, outcome: "loses", angle: 1260 },
    { reducedMotion: true, result: CoinSide.Heads, outcome: "wins", angle: 1080 },
])("the queued coin flip reveals its recorded result with reduced motion $reducedMotion", ({ reducedMotion, result, outcome, angle }) => {
    class Element {
        readonly children: Element[] = [];
        readonly style = { transform: "" };
        hidden = false;
        textContent = "";
        setAttribute = vi.fn();
        append(...children: Element[]) { this.children.push(...children); }
    }
    const { opponent, queue } = boardFixture(reducedMotion);
    const body = new Element();
    vi.stubGlobal("document", { body, createElement: () => new Element() });
    try {
        Object.assign(uiRoot, { coinFlip: new UICoinFlip() });
        const [panel, announcement] = body.children;
        const [coin, source, caption] = panel.children;
        queue.enqueue({ duration: 100, reducedDuration: 100, start: () => () => {} });
        gameEventManager.addEvent(new GameEvent_CoinFlipped(opponent, "Ydwen Efreet", CoinSide.Heads, result));
        expect(panel.hidden).toBe(true);
        queue.advance(100);
        expect(panel.hidden).toBe(false);
        expect(source.textContent).toBe("Ydwen Efreet");
        if (!reducedMotion) {
            queue.advance(260);
            expect(coin.style.transform).not.toContain(`rotateX(${angle}deg)`);
            expect(caption.textContent).toBe("");
            queue.advance(260);
        }
        expect(coin.style.transform).toContain(`rotateX(${angle}deg)`);
        expect(caption.textContent).toBe(`${result} · Maya ${outcome} the flip`);
        expect(announcement.textContent).toBe(`Ydwen Efreet. ${caption.textContent}.`);
        queue.finish();
        expect(panel.hidden).toBe(true);
    } finally {
        vi.unstubAllGlobals();
    }
});

test("phased-out permanents stay on the board at half opacity", () => {
    const { creature, mount, queue } = boardFixture();
    const view = mount(creature, 100);
    const parent = view.parent;

    gameEventManager.addEvent(new GameEvent_PhaseOut(creature));
    queue.finish();
    view.onRender(undefined);
    expect(view.art.parent.alpha).toBe(0.5);
    expect(view.eventMode).toBe("none");
    expect(view.parent).toBe(parent);

    gameEventManager.addEvent(new GameEvent_PhaseIn(creature));
    queue.finish();
    view.onRender(undefined);
    expect(view.art.parent.alpha).toBe(1);
    expect(view.eventMode).toBe("static");
});

test("opening hands animate one card per player per round, then later draws play in order", () => {
    Game.init();
    const deck = Array<number>(10).fill(FOREST);
    const players = [game.addPlayer(deck), game.addPlayer(deck)];
    const queue = new AnimationQueue(() => false);
    const started: CardObject[] = [];
    const captured: CardObject[] = [];
    Object.assign(uiRoot, {
        animations: queue,
        zoneAnimation: ({ newObject }: ZoneChanged) => {
            captured.push(newObject);
            return { duration: 110, start: () => {
                started.push(newObject);
                return () => {};
            } };
        },
    });
    const board = new BoardAnimations(uiRoot);
    gameEventManager.records.onBatch(records => board.batch(records));
    game.startGame({ allowAutoSkip: false });
    const hands = players.map(player => player.hand.objects.slice());
    expect(hands.map(hand => hand.length)).toEqual([7, 7]);
    expect(captured).toEqual(hands.flat());

    // A normal draw for each player arrives while opening-hand playback is still pending.
    for (const player of players) gameEventManager.addEvent(new GameEvent_DrawCards(player, 1));
    const expected: CardObject[] = [];
    for (let i = 0; i < 7; i++) {
        queue.advance(i === 0 ? 0 : 110);
        expected.push(hands[0][i], hands[1][i]);
        expect(started).toEqual(expected);
    }
    for (const player of players) {
        queue.advance(110);
        expected.push(player.hand.objects[7]);
        expect(started).toEqual(expected);
    }
    queue.advance(110);
    expect(queue.busy).toBe(false);
});

test("mulligan returns animate together before the first redraw, including cards bottomed on keep", () => {
    Game.init();
    const player = game.addPlayer(Array<number>(12).fill(FOREST));
    const queue = new AnimationQueue(() => false);
    const started: ZoneChanged[] = [];
    Object.assign(uiRoot, {
        animations: queue,
        zoneAnimation: (move: ZoneChanged) => ({ duration: 100, start: () => {
            started.push(move);
            return () => {};
        } }),
    });
    const board = new BoardAnimations(uiRoot);
    gameEventManager.records.onBatch(records => board.batch(records));
    game.startGame({ allowAutoSkip: false, mulligans: true });
    queue.finish();
    for (let redraw = 0; redraw < 2; redraw++) {
        started.length = 0;
        const hand = [...player.hand.objects];
        game.pendingOptionalChoice.submit(player, OptionalDecision.Accept);
        queue.advance(0);
        expect(started.map(move => move.oldObject)).toEqual(hand);
        queue.advance(99);
        expect(started).toHaveLength(7);
        queue.advance(1);
        expect(started).toHaveLength(8);
        expect(started[7].newZone).toBe(player.hand);
        queue.finish();
    }
    started.length = 0;
    game.pendingOptionalChoice.submit(player, OptionalDecision.Decline);
    const selected = player.hand.objects.slice(0, 2);
    game.pendingResolutionChoice.submit(player, selected);
    queue.advance(0);
    expect(started.map(move => move.oldObject)).toEqual(selected);
    queue.advance(100);
    expect(queue.busy).toBe(false);
});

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
    expect(showPlayerImpact).toHaveBeenCalledExactlyOnceWith(opponent, "19");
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
    vi.spyOn(UIKeywordReminders.prototype, "update").mockImplementation(() => {});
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
        type: GameRecordType.BecomesBlockedBy, attacker: creature, attackerController: creature.controller, blocker, combatNumber: 1,
    })));
    queue.advance(120);
    expect(sourceView.animationOffset.x).toBeGreaterThan(0);
    expect(otherView.animationOffset.x).toBeLessThan(0);
    queue.finish();
    expect(sourceView.animationOffset.x).toBeCloseTo(0);
    expect(otherView.animationOffset.x).toBeCloseTo(0);
});

test("casting with two Forests animates both mana taps and source highlights together, then untaps both together", () => {
    const { owner, mount, board, queue } = boardFixture();
    const lands = [0, 1].map(() => addTestCard(cardData[FOREST], owner, owner.battlefield));
    const views = lands.map((land, index) => mount(land, 100 * index));
    const bears = addTestCard(cardData[GRIZZLY_BEARS], owner, owner.hand);
    const stop = gameEventManager.effects.onApplied(source => board.source(source));
    try {
        new PlayerAction_PlayCard(bears).perform(owner);
        expect(game.stack.objects[0]).toMatchObject({ card: bears.card });
        queue.advance(95);
        expect(views.map(view => view.angle)).toEqual([45, 45]);
        expect(board.layer.children).toHaveLength(2);
        queue.advance(145);
        expect(queue.busy).toBe(false);
        gameEventManager.addEvent(new GameEvent_UntapForTurn(owner));
        queue.advance(95);
        expect(views.map(view => view.angle)).toEqual([45, 45]);
        queue.advance(95);
        expect(views.map(view => view.angle)).toEqual([0, 0]);
    } finally { stop(); }
});

test("AI targeting shows every arrow for 500 ms of playback before continuing", async () => {
    const { creature, source, sourceView, opponent, mount, queue, board } = boardFixture();
    const target = mount(creature, 110);
    const seat = new Container().addChild(new Container());
    seat.position.set(420, 120);
    Object.assign(uiRoot, { playerToUIPlayer: new Map([[opponent, { targetAnchor: seat }]]) });
    const draw = vi.spyOn(drawing, "drawArrow");
    queue.enqueue({ duration: 120, start: () => () => {} });
    const done = vi.fn();
    const finished = board.previewTargets(source, [creature, opponent]).then(done);
    queue.advance(119);
    expect(draw).not.toHaveBeenCalled();
    queue.advance(1);
    expect(board.layer.children).toHaveLength(2);
    expect(draw.mock.calls.map(([, from, to]) => [from, to])).toEqual([
        [sourceView.getGlobalPosition(), target.getGlobalPosition()], [sourceView.getGlobalPosition(), seat.getGlobalPosition()],
    ]);
    seat.position.set(290, 80);
    queue.advance(499);
    await Promise.resolve();
    expect(draw.mock.lastCall[2]).toEqual(seat.getGlobalPosition());
    expect(done).not.toHaveBeenCalled();
    queue.advance(1);
    await finished;
    expect(done).toHaveBeenCalledOnce();
    expect(board.layer.children).toHaveLength(0);
});

test("simultaneous attackers lunge toward their own defenders on opposite sides", () => {
    const { source, sourceView, creature, opponent, mount, queue, board } = boardFixture();
    const otherDefender = game.addPlayer([]);
    const anchors = [new Container(), new Container()];
    anchors[0].position.set(-400, 40);
    anchors[1].position.set(800, 40);
    Object.assign(uiRoot, { playerToUIPlayer: new Map([[opponent, { targetAnchor: anchors[0] }], [otherDefender, { targetAnchor: anchors[1] }]]) });
    const secondView = mount(creature, 210);
    board.batch([
        { type: GameRecordType.Attacks, attacker: source, defender: opponent, combatNumber: 1 },
        { type: GameRecordType.Attacks, attacker: creature, defender: otherDefender, combatNumber: 1 },
    ]);
    queue.advance(120);
    expect(sourceView.animationOffset.x).toBeLessThan(-40);
    expect(secondView.animationOffset.x).toBeGreaterThan(40);
    queue.finish();
    expect(sourceView.animationOffset.x).toBeCloseTo(0);
    expect(secondView.animationOffset.x).toBeCloseTo(0);
});
