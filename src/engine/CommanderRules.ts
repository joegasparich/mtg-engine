import Card from "@engine/Card";
import type Game from "@engine/Game";
import { CardObject } from "@engine/GameObject";
import Player from "@engine/Player";
import { CommandZone,type Zone } from "@engine/Zone";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import { GameEvent_LoseGame,GameLossReason } from "@engine/events/GameEvent_LoseGame";
import { DamageKind } from "@engine/events/GameEvent_DealDamage";
import { OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import type { CardDef } from "~/defs";

export default class CommanderRules {
    // CR 400.1, 903.3: All seats share the zone. Designation belongs to the physical card.
    readonly zone = new CommandZone();
    private readonly commanders = new Map<Player, Card>();
    private readonly casts = new Map<Card, number>();
    private readonly damage = new Map<Player, Map<Card, number>>();
    private readonly recentMoves = new Set<CardObject>();

    constructor(private readonly game: Game) {}

    designate(player: Player, def: CardDef) {
        const card = new Card(def, player);
        this.commanders.set(player, card);
        // CR 903.6: The designated card starts face up in the command zone.
        this.zone.onEnter(new CardObject(card));
    }

    commanderFor(player: Player) {
        return this.commanders.get(player);
    }

    isCommander(card: Card) {
        return this.commanderFor(card.owner) === card;
    }

    canCast(player: Player, object: CardObject) {
        return object.zone === this.zone && object.owner === player && this.isCommander(object.card);
    }

    tax(card: Card) {
        return 2 * (this.casts.get(card) ?? 0);
    }

    onCast(card: Card, origin: Zone) {
        // CR 903.8: Count successful command-zone casts, including spells later countered.
        if (origin === this.zone && this.isCommander(card))
            this.casts.set(card, (this.casts.get(card) ?? 0) + 1);
    }

    damageTo(player: Player) {
        const totals = this.damage.get(player);
        return Array.from(totals ?? [], ([card, amount]) => ({ owner: card.owner.id, name: card.def.name, amount }));
    }

    lossFor(player: Player) {
        // CR 704.6c, 903.10a: Evaluate damage from each commander separately.
        if (this.damageTo(player).some(({ amount }) => amount >= 21))
            return new GameEvent_LoseGame(player, GameLossReason.CommanderDamage);
    }

    start() {
        if (this.game.players.length !== 4 || this.commanders.size !== this.game.players.length)
            throw new Error("Commander requires four players with one commander each");

        gameEventManager.onCheck({ playerOrdered: check => {
            const { event } = check;
            if (!(event instanceof GameEvent_ChangeCardZone) || event.failedCast || !event.canMove) return;
            const { oldObject, newZone } = event;
            const { owner, card } = oldObject;
            if (!this.isCommander(card) || (newZone !== owner.hand && newZone !== owner.library)) return;

            // CR 903.9b, 616.1: The affected controller orders replacements. The owner decides whether to use this one.
            check.replace(event, {
                player: oldObject.controller ?? owner,
                label: "Move commander to the command zone instead",
                repeatAfterApply: true,
                confirm: resume => this.chooseReturn(card, newZone, resume),
                onApply: () => { event.newZone = this.zone; },
            });
        } });

        gameEventManager.records.on(GameRecordType.ZoneChanged, ({ oldObject, newObject, newZone }) => {
            this.recentMoves.delete(oldObject);
            if (this.isCommander(newObject.card) && (newZone === newObject.owner.graveyard || newZone === this.game.exile))
                this.recentMoves.add(newObject);
        });
        gameEventManager.records.on(GameRecordType.DamageDealt, ({ source, recipient, amount, cause }) => {
            if (cause.damageKind !== DamageKind.Combat || !(recipient instanceof Player) || !this.isCommander(source.card)) return;
            let totals = this.damage.get(recipient);
            if (!totals) this.damage.set(recipient, totals = new Map());
            totals.set(source.card, (totals.get(source.card) ?? 0) + amount);
        });

        // CR 903.7: Set life totals before drawing the opening hands.
        for (const player of this.game.players) player.life = 40;
    }

    takeReturnChoices() {
        // CR 704.6d, 903.9a: Each new graveyard or exile object gets one opportunity.
        const cards = [...this.recentMoves].filter(card => !card.retired && card.owner.lossReason === undefined);
        this.recentMoves.clear();
        return cards;
    }

    chooseReturn(card: Card, zone: Zone, resume: (accepted: boolean) => void) {
        const destination = zone.name.toLowerCase();
        const alreadyMoved = zone === this.game.exile || zone === card.owner.graveyard;
        this.game.requestOptionalChoice({
            player: card.owner, sourceName: card.def.name,
            prompt: `Move ${card.def.name} to the command zone?`,
            acceptLabel: "Move to command zone",
            declineLabel: `${alreadyMoved ? "Leave in" : "Put in"} ${destination}`,
        }, decision => resume(decision === OptionalDecision.Accept));
    }
}
