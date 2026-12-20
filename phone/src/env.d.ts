/// <reference types="vite/client" />

/** The root package.json's version, put in by phone/vite.config.ts. */
declare const __APP_VERSION__: string;

/**
 * True when the app was built with a push project's config file, so it can
 * receive notifications (phone/vite.config.ts). Not defined at all under Vitest.
 */
declare const __PUSH_PROJECT__: boolean | undefined;

/** The dev server's made-up push plugin is switched on (phone/src/data/push-plugin.ts). Not defined under Vitest. */
declare const __PUSH_STANDIN__: boolean | undefined;
