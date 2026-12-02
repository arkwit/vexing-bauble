/**
 * The language numbers, prices and dates are written in, the same on the
 * server and in the browser. Without it, each side used its own default: the
 * Raspberry Pi's server wrote "393.75 €", a German browser "393,75 €", and
 * React threw the server's page away on every load (hydration error #418).
 * app/locale.test.ts checks that Node has this language's data.
 */
export const APP_LOCALE = "de-DE";

/**
 * Compares texts for sorting in APP_LOCALE's order, for the same reason: with
 * each side's default, a Swedish browser puts "Jötun Grunt" after "Jousting
 * Lance" and the server before it, and the grid's order would not match.
 */
export const compareText = new Intl.Collator(APP_LOCALE).compare;
