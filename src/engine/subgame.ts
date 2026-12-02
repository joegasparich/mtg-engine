import Card,{ CardKind } from "@engine/Card";
import Game,{ game } from "@engine/Game";
import { CardObject } from "@engine/GameObject";
import { ResolutionChoiceKind,type OptionChoice } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { GameEvent_LeaveGame,LeaveGameReason } from "@engine/events/GameEvent_LeaveGame";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import type Player from "@engine/Player";
import type { CardDef } from "~/defs";

// A trusted match driver runs each request in an isolated engine (CR 730.1b).
// Only seat numbers and printed definitions are needed to start the child game.
export type SubgameSetup = Pick<Subgame, "players" | "startingSeatChooser">;

export class Subgame {
    readonly players: readonly { parentSeat: number; name: string; deck: readonly CardDef[] }[];
    readonly startingSeatChooser: number;
    private readonly libraries: { player: Player; cards: Card[] }[];

    constructor(private readonly parent: Game, private readonly resume: (nonwinners: Player[]) => void) {
        // CR 730.2: Only surviving players transfer their libraries.
        const departures = parent.remainingPlayers.flatMap(player => player.library.objects.map(object =>
            new GameEvent_LeaveGame(object, LeaveGameReason.EnterSubgame)));
        gameEventManager.performSimultaneous(departures);
        this.libraries = parent.remainingPlayers.map(player => ({
            player, cards: departures.map(event => event.object).filter(object => object.retired
                && object.owner === player && object.card.kind === CardKind.Card).map(object => object.card),
        }));
        this.players = this.libraries.map(({ player, cards }) => ({
            parentSeat: player.id, name: player.name, deck: cards.map(card => card.def),
        }));
        this.startingSeatChooser = Math.floor(Math.random() * this.players.length);
    }

    finish(winner: number | null) {
        if (this.parent !== game || game.pendingSubgame !== this) return;
        if (winner !== null && (!Number.isInteger(winner) || !this.players[winner])) throw new Error("Unknown subgame winner");
        // CR 730.5: Return the physical cards, including those exiled in the subgame.
        // Tokens and spell copies created there never enter a main-game zone.
        this.parent.pendingSubgame = undefined;
        gameEventManager.continueResolution(() => {
            gameEventManager.addEvents(this.libraries.flatMap(({ cards }) => cards.map(card =>
                new GameEvent_ChangeCardZone(new CardObject(card), card.owner.library))));
            gameEventManager.continueResolution(() => {
                for (const { player } of this.libraries) player.library.shuffle();
                this.resume(this.libraries.filter((_, seat) => seat !== winner).map(({ player }) => player));
            });
        });
    }
}

// CR 103.1, 730.2: The randomly selected participant chooses who takes the first turn.
export function startSubgame(child: Game, request: SubgameSetup, options: Parameters<Game["startGame"]>[0], finish: (winner: number | null) => void) {
    gameEventManager.onGamePerformed(GameEventType.LoseGame, () => {
        const winner = child.winner?.id ?? null;
        // Leave the child after all notifications for the simultaneous loss batch have run.
        queueMicrotask(() => finish(winner));
    }, { once: true, matches: () => child.isOver });
    const choice: OptionChoice = {
        kind: ResolutionChoiceKind.Option, player: child.players[request.startingSeatChooser], sourceName: "Subgame",
        prompt: "Choose who takes the first turn.", options: child.players.map(player => player.name),
        submit: (player, seat) => child.submitResolutionChoice(choice, player,
            () => Number.isInteger(seat) && !!child.players[seat],
            () => queueMicrotask(() => child.startGame({ ...options, startingSeat: seat }))),
    };
    child.openResolutionChoice(choice);
}
