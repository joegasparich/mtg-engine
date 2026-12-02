import { setCardText } from "@ui/cardSymbols";

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
}

export function button(text: string, action: () => void, className?: string) {
    const node = element("button", undefined, className);
    node.type = "button";
    if (text.includes("{")) setCardText(node, text);
    else node.textContent = text;
    node.onclick = action;
    return node;
}

export function select<T extends string>(label: string, options: readonly (readonly [T, string])[], selected: T) {
    const field = element("label", label);
    const input = element("select");
    for (const [value, name] of options) {
        const option = element("option", name);
        option.value = value;
        input.append(option);
    }
    input.value = selected;
    field.append(input);
    return { field, input, value: () => input.value as T };
}

export function checkbox(label: string, checked: boolean) {
    const field = element("label", label, "online-checkbox");
    const input = element("input");
    input.type = "checkbox";
    input.checked = checked;
    field.prepend(input);
    return { field, input };
}
