import type { CardObject,GameObject,Permanent } from "@engine/GameObject";
import { removeItem,shuffleArray } from "@utility/arrayUtility";

export enum ZoneKind {
    Library = "library",
    Hand = "hand",
    Battlefield = "battlefield",
    Graveyard = "graveyard",
    Exile = "exile",
    Stack = "stack",
    Command = "command",
}

export abstract class Zone<T extends GameObject = GameObject> {
    abstract readonly kind: ZoneKind;
    name: string;
    readonly objects: T[] = [];

    onEnter(object: T, index = this.objects.length) {
        if (object.physicalZone || object.retired)
            throw new Error("Only a fresh rules object can enter a zone");
        this.objects.splice(index, 0, object);
        object.enterZone(this);
    }

    onLeave(object: T) {
        const index = this.objects.indexOf(object);
        if (index < 0)
            return;
        object.captureBeforeLeaving?.();
        this.objects.splice(index, 1);
        object.retire();
    }
}

export class Library extends Zone<CardObject> {
    readonly kind = ZoneKind.Library;
    name = "Library";

    shuffle() {
        shuffleArray(this.objects);
    }

    getTopCard(): CardObject | undefined {
        return this.objects.at(-1);
    }

    getTopXCards(x: number): CardObject[] {
        return x > 0 ? this.objects.slice(-x) : [];
    }
}

export class Battlefield extends Zone<Permanent> {
    readonly kind = ZoneKind.Battlefield;
    name = "Battlefield";
    private readonly phasedPermanents = new Set<Permanent>();

    get phasedOutPermanents(): ReadonlySet<Permanent> { return this.phasedPermanents; }

    includePhasedOut() {
        return this.phasedPermanents.size ? [...this.objects, ...this.phasedPermanents] : this.objects;
    }

    setPhasedOut(permanent: Permanent, phasedOut: boolean) {
        if (phasedOut) {
            removeItem(this.objects, permanent);
            this.phasedPermanents.add(permanent);
        } else if (this.phasedPermanents.delete(permanent)) {
            this.objects.push(permanent);
        }
    }

    override onLeave(permanent: Permanent) {
        if (!this.phasedPermanents.delete(permanent)) return super.onLeave(permanent);
        permanent.captureBeforeLeaving();
        permanent.retire();
    }
}

export class Hand extends Zone<CardObject> {
    readonly kind = ZoneKind.Hand;
    name = "Hand";
}

export class Graveyard extends Zone<CardObject> {
    readonly kind = ZoneKind.Graveyard;
    name = "Graveyard";
}

export class Exile extends Zone<CardObject> {
    readonly kind = ZoneKind.Exile;
    name = "Exile";
}

export class CommandZone extends Zone<CardObject> {
    readonly kind = ZoneKind.Command;
    name = "Command zone";
}
