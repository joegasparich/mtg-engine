import type { GameLossReason } from "@engine/events/GameEvent_LoseGame";
import { countersOn } from "@engine/Counters";
import Card from "@engine/Card";
import { CardObject } from "@engine/GameObject";
import { Battlefield,Graveyard,Hand,Library } from "@engine/Zone";
import type { ManaAmount } from "@engine/mana";
import type { CardDef } from "~/defs";
import { cardData } from "~/index";

export enum AutoPassMode {
    None = "None",
    Smart = "Smart",
    All = "All",
}

export default class Player {
    id: number;

    get counters() { return countersOn(this); }
    autoPassMode = AutoPassMode.None;
    life = 20;
    lossReason?: GameLossReason;
    attemptedDrawFromEmptyLibrary = false;
    manaPool: ManaAmount = [0, 0, 0, 0, 0, 0];
    lastTurnStartedAt = -1;

    library: Library = new Library();
    hand: Hand = new Hand();
    battlefield: Battlefield = new Battlefield();
    graveyard: Graveyard = new Graveyard();

    zones = [
        this.library,
        this.hand,
        this.battlefield,
        this.graveyard,
    ];

    constructor(id: number, deck: readonly (number | CardDef)[], readonly name = `Player ${id}`) {
        this.id = id;
        for (const entry of deck)
            this.library.onEnter(new CardObject(new Card(typeof entry === "number" ? cardData[entry] : entry, this)));
    }

}
