// The provider's own payment form, inside our page. Its script is loaded when the
// server has given a form to show, and not before.
import type { MyPayResult } from '../types';

export interface ProviderForm {
    /** `done`: the customer is finished with it. The server knows whether they paid. */
    mount(place: HTMLElement, done: () => void): void;
    /** Takes it off the page. It can be called again. */
    destroy(): void;
}

interface StripePage { mount(place: HTMLElement): void; destroy(): void }
type Stripe = (key: string) => {
    createEmbeddedCheckoutPage(options: { fetchClientSecret: () => Promise<string>; onComplete: () => void }): Promise<StripePage>;
};
// Not declared on Window: an app that has Stripe's own types does that already.
const stripe = () => (window as unknown as { Stripe?: Stripe }).Stripe;

let loading: Promise<void> | null = null;
function loadStripe(): Promise<void> {
    if (stripe()) return Promise.resolve();
    return loading ??= new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://js.stripe.com/endive/stripe.js';
        script.onload = () => resolve();
        script.onerror = () => {
            script.remove();
            loading = null;
            reject(new Error('The payment form did not load'));
        };
        document.head.append(script);
    });
}

/** Longer than this and the customer pays on the provider's page. */
const PATIENCE = 15_000;
/** The form on the page. Stripe refuses a second one. */
let current: ProviderForm | null = null;

/** Fails when this form cannot be shown here: an unknown provider, or a script that is blocked or slow. */
export async function openForm({ provider, client_secret, public_key }: NonNullable<MyPayResult['form']>): Promise<ProviderForm> {
    if (provider !== 'stripe') throw new Error(`No form for ${provider}`);
    // One that was ready only after the customer had left the page.
    current?.destroy();
    let done = () => {};
    const making = loadStripe().then(() => stripe()!(public_key).createEmbeddedCheckoutPage({
        fetchClientSecret: async () => client_secret, onComplete: () => done(),
    }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The payment form is too slow')), PATIENCE); });
    const page = await Promise.race([making, late]).catch((error: unknown) => {
        void making.then((slow) => slow.destroy(), () => {});
        throw error;
    }).finally(() => clearTimeout(timer));
    const form: ProviderForm = current = {
        mount(place, whenDone) {
            done = whenDone;
            page.mount(place);
        },
        destroy() {
            if (current !== form) return;
            current = null;
            done = () => {};
            page.destroy();
        },
    };
    return form;
}
