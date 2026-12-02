import { RegisterAbilityPart } from "@engine/abilities/registry";
import { GameEvent_DealDamage } from "@engine/events/GameEvent_DealDamage";
import type { GameEvent_StepStart } from "@engine/events/GameEvent_Step";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { Permanent } from "@engine/GameObject";
import { StepIndex } from "@engine/Step";
import { AbilityPart_EventTrigger,type PrepareTrigger } from "../trigger/AbilityPart_EventTrigger";

@RegisterAbilityPart
export class AbilityPart_ErgRaiders extends AbilityPart_EventTrigger {
    protected subscribe(prepare: PrepareTrigger) {
        const { source } = this.ability;
        if (!(source instanceof Permanent)) return () => {};

        return gameEventManager.onGamePerformed<GameEvent_StepStart>(GameEventType.StepStart, ({ player }) => {
            const control = { gainedThisTurn: !source.controlledSinceTurnStart };
            if (!control.gainedThisTurn) {
                // 603.5: The exemption is checked on resolution. The same player can regain
                // control in response, even if they lose it again before the trigger resolves.
                const stop = source.onControlOrAttachmentChanged(() => {
                    if (source.controller === player && !source.controlledSinceTurnStart)
                        control.gainedThisTurn = true;
                });
                gameEventManager.onGamePerformed(GameEventType.StepEnd, stop, { once: true });
            }
            prepare({ CONTROL: [control] })();
        }, {
            // 603.4: Only the attack condition is an intervening if.
            matches: event => event.stepIndex === StepIndex.End && event.player === source.controller && !source.attackedThisTurn,
        });
    }

    onSignalFired(signal: string) {
        const { source,controller,slate } = this.ability;
        const control = slate.CONTROL?.[0] as { gainedThisTurn: boolean } | undefined;
        if (signal !== this.outSignal || !(source instanceof Permanent) || source.attackedThisTurn || !controller || control?.gainedThisTurn) return;

        gameEventManager.effects.resolveOneShot(this.ability, effect => effect.emit(new GameEvent_DealDamage(source, controller, 2)));
    }
}
