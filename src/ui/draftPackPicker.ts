import { boosterSets,type BoosterSet } from "~/draft/formats";

const storageKey = "mtg-engine.draftPacks";
const sets = Object.keys(boosterSets) as BoosterSet[];

function isBoosterSet(value: unknown): value is BoosterSet {
    return typeof value === "string" && Object.hasOwn(boosterSets, value);
}

export function createDraftPackPicker(fieldset: HTMLFieldSetElement, onChange: () => void,
    options?: { initial: readonly BoosterSet[]; maximum: number }) {
    const select = fieldset.querySelector("select");
    const add = fieldset.querySelector("button");
    const list = fieldset.querySelector("ol");
    const total = fieldset.querySelector("output");
    let rounds = [...options?.initial ?? []];
    if (!options) {
        try {
            const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
            if (Array.isArray(saved)) rounds = saved.filter(isBoosterSet);
        } catch { /* Use an empty list when storage is unavailable or invalid. */ }
    }

    for (const set of sets) {
        const option = document.createElement("option");
        option.value = set;
        option.textContent = boosterSets[set].label;
        select.append(option);
    }
    select.value = sets[0];

    function render() {
        list.replaceChildren(...rounds.map((set, index) => {
            const { label } = boosterSets[set];
            const row = document.createElement("li");
            const content = document.createElement("div");
            const name = document.createElement("span");
            name.textContent = label;
            const remove = document.createElement("button");
            remove.type = "button";
            remove.textContent = "Remove";
            remove.setAttribute("aria-label", `Remove pack ${index + 1}, ${label}`);
            remove.addEventListener("click", () => {
                rounds.splice(index, 1);
                update();
                const buttons = list.querySelectorAll("button");
                (buttons[index] ?? buttons[buttons.length - 1] ?? add).focus();
            });
            content.append(name, remove);
            row.append(content);
            return row;
        }));
        list.hidden = rounds.length === 0;
        if (options) add.disabled = rounds.length >= options.maximum;
        const picks = rounds.reduce((count, set) => boosterSets[set].slots.reduce((total, slots) => total + slots, count), 0);
        total.textContent = `${picks} total picks per player`;
    }

    function update() {
        render();
        if (!options) {
            try { localStorage.setItem(storageKey, JSON.stringify(rounds)); } catch { /* Apply for this draft. */ }
        }
        onChange();
    }

    add.addEventListener("click", () => {
        if (!isBoosterSet(select.value) || (options && rounds.length >= options.maximum)) return;
        rounds.push(select.value);
        update();
    });
    render();
    return (): readonly BoosterSet[] => rounds;
}
