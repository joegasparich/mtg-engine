import { observeResult } from "@engine/ActionResult";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { DiscardCause,GameEvent_ChangeCardZone,GameEvent_DiscardCard,GameEvent_SacrificePermanent } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { type CardObject,Permanent } from "@engine/GameObject";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

enum VaultOperation {
    Exile = "Exile",
    Sacrifice = "Sacrifice",
    Clear = "Clear",
}

// CR 607.2a: Only cards put into exile by this specific object belong to its linked abilities.
const vaultContents = new WeakMap<Permanent, CardObject[]>();

@RegisterAbilityPart
export class AbilityPart_KnowledgeVault extends AbilityPart_Effect {
    operation: VaultOperation;

    perform(effect: OneShotEffect) {
        const { source,controller } = this.ability;
        if (!(source instanceof Permanent)) return;
        if (this.operation === VaultOperation.Exile) {
            const top = controller.library.getTopCard();
            if (!top) return;
            const exile = new GameEvent_ChangeCardZone(top, game.exile, { faceDown: { description: "Exiled card" } });
            exile.then(() => {
                if (exile.newObject?.zone !== game.exile) return;
                const contents = vaultContents.get(source) ?? [];
                contents.push(exile.newObject);
                vaultContents.set(source, contents);
            });
            return effect.emit(exile);
        }
        const clear = (where: "hand" | "graveyard") => {
            const cards = vaultContents.get(source)?.filter(card => card.zone === game.exile) ?? [];
            if (cards.length) effect.performSimultaneous(cards.map(card => new GameEvent_ChangeCardZone(card, card.owner[where])));
        };
        if (this.operation === VaultOperation.Clear) return clear("graveyard");
        const sacrifice = new GameEvent_SacrificePermanent(controller, source);
        sacrifice.effect = effect;
        observeResult(gameEventManager.performForPayment(sacrifice), success => {
            if (!success) return;
            const discards = controller.hand.objects.map(card => new GameEvent_DiscardCard(controller, card, DiscardCause.Effect));
            if (discards.length) effect.performSimultaneous(discards);
            effect.continueResolution(() => clear("hand"));
        });
    }
}
