import { Container,FederatedPointerEvent,Graphics,Point } from "pixi.js";
import playerActionManager,{ TargetTypeKeys } from "@engine/actions/PlayerActionManager";
import Game,{ game } from "@engine/Game";
import { addTestCard,GRIZZLY_BEARS } from "@engine/tests/testData";
import { cardData } from "~/index";
import * as drawing from "@ui/drawUtility";
import type UICard from "@ui/UICard";
import { UIPlayer } from "@ui/UIPlayer";
import type UIRoot from "@ui/UIRoot";
import { pixi } from "@ui/UIRoot";
import { UITargeter } from "@ui/UITargeter";

test("targeting keeps an arrow on every selected card and player while the cursor moves", () => {
    Game.init();
    const caster = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const creature = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
    const cardView = new Container() as UICard;
    const layer = new Container();
    const source = layer.addChild(new Container()) as UICard;
    layer.addChild(cardView);
    const players = new Map([
        [caster, new UIPlayer(caster, new Point(200, 400), 0)],
        [opponent, new UIPlayer(opponent, new Point(200, 0), 180)],
    ]);
    const mousePos = new Point(100, 100);
    const root = { getCardView: (card: typeof creature) => card === creature ? cardView : source, playerToUIPlayer: players, mousePos } as UIRoot;
    const submit = vi.fn();
    const draw = vi.spyOn(drawing, "drawArrow");
    playerActionManager.startTargeting(addTestCard(cardData[GRIZZLY_BEARS], caster, caster.hand),
        [TargetTypeKeys.Permanent, TargetTypeKeys.Player], 3, targets => targets.length === 3, submit,
        undefined, { player: caster, candidates: () => [caster, opponent, creature], canSelectTarget: () => true });
    const picker = new UITargeter(root, game.pendingTargeter, () => {});
    const clickPlayer = (area: Graphics) => {
        const event = new FederatedPointerEvent(null);
        event.button = 0;
        event.target = area;
        area.emit("pointerup", event);
    };
    const endpoints = () => {
        draw.mockClear();
        for (const arrow of pixi.stage.children) arrow.onRender(undefined);
        return draw.mock.calls.map(([, start, tip]) => {
            expect(start).toEqual(source.getGlobalPosition());
            return [tip.x, tip.y];
        });
    };
    try {
        picker.cardSelection.toggle(creature);
        clickPlayer(picker.playerAreas[1]);
        mousePos.set(240, 180);
        source.position.set(70, 350);
        cardView.position.set(90, 45);
        expect(endpoints()).toEqual([[240, 180], [90, 45], [200, 22]]);

        picker.cardSelection.toggle(creature);
        expect(endpoints()).toEqual([[240, 180], [200, 22]]);
        picker.cardSelection.toggle(creature);
        clickPlayer(picker.playerAreas[0]);
        expect(submit).toHaveBeenCalledWith([opponent, creature, caster]);
        expect(endpoints()).toEqual([]);
    } finally {
        if (!submit.mock.calls.length) picker.remove();
        draw.mockRestore();
    }
});
