import { GameEvent,GameEventType } from "@engine/events/GameEventManager";
import { type AppendGameRecord,GameRecordType } from "./GameRecord";
import { game } from "@engine/Game";
import { type CardObject,Permanent } from "@engine/GameObject";
import Player from "@engine/Player";
import { Battlefield } from "@engine/Zone";
import { CardType } from "~/defs";

export type DamageRecipient = Permanent | Player;

// CR 120.2a–b: Only damage assigned and dealt by combat is combat damage.
export enum DamageKind {
    Combat = "Combat",
    Noncombat = "Noncombat",
}

export function canReceiveDamage(recipient: unknown): recipient is DamageRecipient {
    return recipient instanceof Player ? game.remainingPlayers.includes(recipient)
        : recipient instanceof Permanent && recipient.zone instanceof Battlefield && recipient.hasType(CardType.Creature);
}

export class GameEvent_DealDamage extends GameEvent {
    type = GameEventType.DealDamage;

    constructor(readonly source: CardObject, readonly recipient: DamageRecipient, readonly amount: number,
        readonly damageKind = DamageKind.Noncombat) {
        super();
        const recipientLogName = recipient instanceof Player ? this.recipientName : recipient.logName;
        this.label = `${source.logName} dealt ${amount} damage to ${recipientLogName}`;
    }

    get lifeLossRecipient(): Player | undefined {
        return this.recipient instanceof Player ? this.recipient : undefined;
    }

    get recipientName() {
        return this.getRecipientName();
    }

    get affectedPlayer() {
        return this.getAffectedPlayer();
    }

    getRecipientName(recipient = this.recipient): string {
        return recipient instanceof Player ? recipient.name : recipient.displayName;
    }

    getAffectedPlayer(recipient = this.recipient): Player {
        return recipient instanceof Player ? recipient : recipient.controller;
    }

    withAmount(amount: number): GameEvent_DealDamage {
        return this.withRecipient(this.recipient, amount);
    }

    withRecipient(recipient: DamageRecipient, amount: number): GameEvent_DealDamage {
        if (recipient === this.recipient && amount === this.amount)
            return this;

        const event = new GameEvent_DealDamage(this.source, recipient, amount, this.damageKind);
        event.isAction = this.isAction;
        event.effect = this.effect;
        event.callback = this.callback;
        return event;
    }

    perform(record: AppendGameRecord): boolean {
        if (!this.canDealDamage())
            return false;

        // 120.3a,e: Creature damage is marked here. Player damage contributes to the simultaneous life-loss result.
        if (this.recipient instanceof Permanent)
            this.recipient.damageTaken += this.amount;
        record({ type: GameRecordType.DamageDealt, source: this.source, sourceName: this.source.name,
            sourceTypes: [...this.source.types],
            recipient: this.recipient, amount: this.amount, cause: this });
        return true;
    }

    canDealDamage(recipient = this.recipient): boolean {
        return this.amount > 0 && Number.isSafeInteger(this.amount) && canReceiveDamage(recipient);
    }
}
