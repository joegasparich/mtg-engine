import { RegisterAbilityPart } from "@engine/abilities/registry";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckManaSpending } from "@engine/events/GameEvent_CheckManaSpending";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import type { Spell } from "@engine/GameObject";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

const usedPermission = new WeakSet<Spell>();

@RegisterAbilityPart
export class AbilityPart_NorthStar extends AbilityPart_Effect {
    perform() {
        const { ability } = this;
        const player = ability.controller;
        // CR 609.4b: The permission changes the mana spent on a spell, not what type of mana was produced.
        const stopPermission = gameEventManager.effects.startContinuous(ability, {
            kind: ContinuousEffectKind.EventCheck, check: ({ events }) => {
                for (const event of events)
                    if (event instanceof GameEvent_CheckManaSpending && event.player === player && event.includeSpellOnly)
                        event.spending.allowAnyTypeForSpell();
            },
        });
        const stop = () => {
            stopPermission();
            stopWatching();
            stopCleanup();
        };
        const stopCleanup = gameEventManager.onGamePerformed(GameEventType.Cleanup, stop, { once: true });
        const stopWatching = gameEventManager.records.on(GameRecordType.SpellCast, ({ spell,manaPayment }) => {
            if (!manaPayment || usedPermission.has(spell)) return;
            const { cost,spent } = manaPayment;
            if (GameEvent_CheckManaSpending.forPlayer(player, false).canPay(cost, spent)) return;
            usedPermission.add(spell);
            stop();
        }, { matches: record => record.player === player });
    }
}
