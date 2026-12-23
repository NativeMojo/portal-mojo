// The words about tax that the staff pages share.
import type { ZeroTaxReason } from '../../billing';
import { TextField } from './editing';
import type { TaxProblem } from './types';

/** After "No tax: ". A line that costs nothing needs no reason. */
export const NO_TAX: Record<ZeroTaxReason, string> = {
    not_registered: 'no registration or rate there', not_supported: 'unknown place', no_tax_here: 'nobody pays it there', nontaxable: 'this is not taxed',
    product_exempt: 'this is not taxed', customer_exempt: 'the customer is exempt', reverse_charge: 'the customer accounts for it', zero_rated: 'the rate is zero',
    too_small: 'too small', no_amount: '',
};

/** Why the tax of a draft is not worked out, and what to do. */
export const TAX_PROBLEMS: Record<TaxProblem, string> = {
    no_answer: 'The tax service does not answer. Billing asks again by itself.',
    not_set_up: 'The tax service is not set up. Someone must look at Setup.',
    address_incomplete: 'The address is not complete, or not known. Use codes, such as US and TX.',
    address_unknown: 'The address is not complete, or not known. Use codes, such as US and TX.',
    place_mismatch: 'The state and the postal code do not belong together.',
    tax_number_invalid: "The customer's tax number has the wrong form.",
    category_missing: 'A line has no tax category, or a wrong one. Set the usual one in Setup, or correct the plan or the line.',
    category_unknown: 'A line has no tax category, or a wrong one. Set the usual one in Setup, or correct the plan or the line.',
    refused: 'The tax service refused this bill. Check the address and the lines.',
};
/** Where it goes decides the tax. */
export const isPlaceProblem = (problem: '' | TaxProblem) => ['address_incomplete', 'address_unknown', 'place_mismatch'].includes(problem);

/** `Sales tax 8.25%`. */
export const taxName = ({ name, percent }: { name: string; percent: string }): string => `${name || 'Tax'} ${percent}%`;

export const CATEGORY_HELP = "A code from Stripe's list, or a word from your own rates. Type nontaxable for no tax. Empty uses the company's usual one.";
/** What is sold, for the tax. The same field on a plan and a shipping option. */
export const CategoryField = ({ value, onChange, help = CATEGORY_HELP }: { value: string; onChange: (value: string) => void; help?: string }) =>
    <TextField label="Tax category" maxLength={64} value={value} onChange={onChange} help={help} />;
