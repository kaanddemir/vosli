/**
 * The public address, in one place: the website, the app's page and the local preview all read it from here.
 * A move changes only ORIGIN and BASE. The domain itself is set in the repository's Pages settings, not in a file here.
 */
export const ORIGIN = 'https://vosli.app';
/** The folder the site lives in, with a slash at both ends. */
export const BASE = '/';
export const SITE_URL = `${ORIGIN}${BASE}`;

/** Only the deployment sets this. In every other build the website asks search engines to stay away, as the app always does. */
export const INDEXABLE = process.env.VOSLI_INDEX === 'true';

/**
 * The website without the app: it says so and links nowhere into it. Set by `npm run build:maintenance` alone. It closes
 * the website's ways in and nothing else: the app goes on where it is installed, and so does synchronization.
 */
export const MAINTENANCE = process.env.VOSLI_MAINTENANCE === 'true';
