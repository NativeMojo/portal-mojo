import { currency as formatCurrency } from '../ui/format';

// ISO 4217, not `Intl`: `Intl` reports 0 decimals for HUF, IDR, COP and PKR,
// where ISO says 2, and its answer changes with the browser. Every currency
// that is not listed has 2.
const DECIMALS: Record<number, string> = {
    0: 'BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF',
    3: 'BHD IQD JOD KWD LYD OMR TND',
    4: 'CLF UYW',
};

/** How many of an amount's last digits are the currency's smaller unit. */
export function currencyDecimals(currency: string): number {
    const found = Object.keys(DECIMALS).find((digits) => DECIMALS[Number(digits)]!.split(' ').includes(currency));
    return found ? Number(found) : 2;
}

/** A billing `*_amount` as text: `money(3500, 'JPY')` is ¥3,500 and `money(3500, 'USD')` is $35.00. */
export function money(amount: number | null | undefined, currency: string): string {
    const decimals = currencyDecimals(currency);
    return formatCurrency(amount == null ? amount : amount / 10 ** decimals, currency, { unit: 'major', decimals });
}
