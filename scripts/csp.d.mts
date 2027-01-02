export type Policy = Readonly<Record<string, string>>;

export const SITE_POLICY: Policy;
export const APP_POLICY: Policy;
export function withPolicy(html: string, policy: Policy): string;
