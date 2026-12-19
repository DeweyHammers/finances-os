/// <reference types="vite/client" />

/** The root package.json's version, put in by phone/vite.config.ts. */
declare const __APP_VERSION__: string;

/**
 * The user's cloud job for the bank import spike (phone/vite.config.ts), or
 * "" where there is none. Not defined at all under Vitest.
 */
declare const __BANK_SPIKE_URL__: string | undefined;
