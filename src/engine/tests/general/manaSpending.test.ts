import { ManaColour,type ManaAmount,type ManaCost } from "@engine/mana";
import { ManaSpending } from "@engine/ManaSpending";

const white: ManaAmount = [1, 0, 0, 0, 0, 0];
const red: ManaAmount = [0, 0, 0, 1, 0, 0];
const mixed: ManaAmount = [1, 0, 0, 1, 0, 0];

test("a spending permission is directional and a mana unit pays only one pip", () => {
    const spending = new ManaSpending();
    spending.allow(ManaColour.W, ManaColour.R);
    expect(spending.canPay([...red, 0], white)).toBe(true);
    expect(spending.canPay([...white, 0], red)).toBe(false);
    expect(spending.canPay([0, 0, 0, 0, 0, 1, 0], white)).toBe(false);
    expect(spending.canPay([...mixed, 0], white)).toBe(false);
    expect(spending.automaticPayment([...mixed, 0], [2, 0, 0, 0, 0, 0])).toEqual([2, 0, 0, 0, 0, 0]);
    expect(spending.isExactPayment([...red, 0], white, red)).toBe(false);
});

test("overlapping assignments offer each actual payment once and honour required production", () => {
    const spending = new ManaSpending();
    spending.allow(ManaColour.W, ManaColour.R);
    const cost: ManaCost = [...red, 1];
    expect([...spending.exactPayments(cost, mixed)]).toEqual([mixed]);
    expect([...spending.exactPayments([...red, 0], mixed, white)]).toEqual([white]);
    expect(spending.automaticPayment([...red, 0], mixed)).toEqual(red);
});

test.each([true, false])("as-though effects can enable one another in either order (%s)", reverse => {
    const spending = new ManaSpending();
    const links = [[ManaColour.W, ManaColour.R], [ManaColour.R, ManaColour.G]] as const;
    for (const [from, as] of reverse ? links.toReversed() : links) spending.allow(from, as);
    expect(spending.canPay([0, 0, 0, 0, 1, 0, 0], white)).toBe(true);
    expect(spending.canPay([0, 0, 0, 1, 1, 0, 0], white)).toBe(false);
});
