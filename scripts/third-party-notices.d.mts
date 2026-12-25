import type { Plugin } from 'vite';

export const NOTICES_FILE: string;
export function completeNotices(listed: string): string;
export function thirdPartyNotices(): Plugin;
