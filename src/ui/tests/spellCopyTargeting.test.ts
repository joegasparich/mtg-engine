import { Container,Graphics,Point } from "pixi.js";
import Game,{ game } from "@engine/Game";
import type { CardObject,Spell } from "@engine/GameObject";
import { addTestCard,moveTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";
import * as drawing from "@ui/drawUtility";
import UICard from "@ui/UICard";
import { UIPlayer } from "@ui/UIPlayer";
import { pixi,type default as UIRoot } from "@ui/UIRoot";
import { UITargeter } from "@ui/UITargeter";

vi.mock("@utility/imageUtility", () => ({ loadImageFromExternalUrl: async (): Promise<undefined> => undefined }));

test("Fork shows the off-stack copy, draws from it to board targets, and keeps an original target that left play", () => {
    class Control extends EventTarget {
        textContent = "";
        append = vi.fn();
        replaceChildren = vi.fn();
        remove = vi.fn();
        setAttribute = vi.fn();
    }
    const controls: Control[] = [];
    vi.stubGlobal("document", { body: new Control(), createElement: () => {
        const element = new Control();
        controls.push(element);
        return element;
    } });
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    vi.spyOn(pixi, "screen", "get").mockReturnValue({ width: 900, height: 700 } as typeof pixi.screen);
    const draw = vi.spyOn(drawing, "drawArrow");
    let picker: UITargeter;
    const closed = vi.fn();
    try {
        Game.init();
        const caster = game.addPlayer([]);
        const opponent = game.addPlayer([]);
        startMainPhase();
        const def = (name: string) => cardData.find(card => card.name === name);
        const ogre = addTestCard(def("Gray Ogre"), caster, caster.battlefield);
        const giant = addTestCard(def("Hill Giant"), caster, caster.battlefield);
        expect(game.stack.spellCast(opponent, addTestCard(def("Fireball"), opponent, opponent.hand), [caster, ogre], 4)).toBe(true);
        const [original] = game.stack.objects as Spell[];
        expect(game.stack.spellCast(caster, addTestCard(def("Fork"), caster, caster.hand), [original])).toBe(true);
        moveTestCard(ogre, caster.graveyard);
        passPriorityRound();
        const request = game.pendingTargeter;
        expect(request.required).toBe(true);
        expect(request.originalTargets).toEqual([caster, ogre]);
        expect(request.source.zone).toBeUndefined();

        const view = new Container().addChild(new Container()) as UICard;
        view.position.set(420, 300);
        const root = {
            getCardView: (card: CardObject) => card === giant ? view : undefined,
            playerToUIPlayer: new Map(game.players.map(player => [player, new UIPlayer(player, new Point(), 0)])),
            mousePos: new Point(101, 202),
        } as UIRoot;
        picker = new UITargeter(root, request, closed);
        expect(picker.source).toBeInstanceOf(UICard);
        expect(picker.source.object).toBe(request.source);
        expect(picker.source.parent).toBe(pixi.stage);
        expect(game.stack.objects).not.toContain(request.source);

        picker.cardSelection.toggle(giant);
        for (const arrow of pixi.stage.children.filter(child => child instanceof Graphics)) arrow.onRender(undefined);
        const start = picker.source.getGlobalPosition();
        expect(draw.mock.calls.map(([, from, to]) => [from, to])).toEqual([
            [start, root.mousePos], [start, view.getGlobalPosition()],
        ]);

        controls.find(control => control.textContent === "Keep Gray Ogre").dispatchEvent(new Event("click"));
        expect(closed).toHaveBeenCalledOnce();
        expect(picker.source.destroyed).toBe(true);
        expect(game.pendingTargeter).toBeNull();
        expect(game.stack.objects.at(-1)).toBe(request.source);
        expect((request.source as Spell).targets).toEqual([giant, ogre]);
        expect(original.targets).toEqual([caster, ogre]);
    } finally {
        if (picker && !closed.mock.calls.length) picker.remove();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    }
});
