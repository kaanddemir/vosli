let asked = false;

/**
 * Asks the browser to protect local data. Called once the learner has saved something worth keeping, never at
 * startup: Firefox asks them with a prompt, which means nothing before that, and other browsers decide by how much
 * the app is used. At most once per visit, and not again once granted. It may refuse silently, so backups stay the
 * real safety net.
 */
export async function requestPersistence(): Promise<void> {
  if (asked) return;
  asked = true;
  try {
    if (!(await navigator.storage?.persisted?.())) await navigator.storage?.persist?.();
  } catch {
    // Unsupported or refused: backups still protect the data.
  }
}
