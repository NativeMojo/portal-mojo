// What one account can choose from, and what it costs. Whoever may bill the
// account may read it, also where plans and shipping options cannot be listed.
import { useQuery } from '@tanstack/react-query';
import { money, type PlanInterval } from '../../billing';
import { mojoCall } from '../../client/runtime';
import type { BillingOptions, ShippingRule } from './types';

/** Prices are in the account's currency. Shipping options are those that serve its own address. */
export const useBillingOptions = (account: number | null) => useQuery({
    queryKey: ['/api/billing/options', account],
    queryFn: async () => (await mojoCall('/api/billing/options', { params: { account }, unscoped: true })).data as BillingOptions,
    enabled: account != null,
});

export const perUnit = (rule: ShippingRule) => rule === 'quantity' || rule === 'weight';
export function shippingPrice({ rule, amount, unit_amount }: { rule: ShippingRule; amount: number; unit_amount: number }, currency: string): string {
    if (rule === 'quoted') return 'Set on each bill';
    if (!perUnit(rule)) return money(amount, currency);
    return `${amount ? `${money(amount, currency)} + ` : ''}${money(unit_amount, currency)} for each ${rule === 'weight' ? 'unit of weight' : 'item'}`;
}
export const billedText = ({ interval, calendar_month }: { interval: PlanInterval; calendar_month: boolean }): string =>
    interval === 'year' ? 'Every year' : calendar_month ? 'On the 1st of each month' : 'Every month';
/** `$99.00 a month`. */
export const planPrice = (amount: number, currency: string, interval: PlanInterval): string => `${money(amount, currency)} a ${interval}`;
