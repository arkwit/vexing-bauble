/**
 * The language numbers, prices and dates are written in, the same on the
 * server and in the browser. Without it, each side used its own default: the
 * Raspberry Pi's server wrote "393.75 €", a German browser "393,75 €", and
 * React threw the server's page away on every load (hydration error #418).
 */
export const APP_LOCALE = "de-DE";
