import { MAX_SCRIPT_ID_LENGTH } from "@t3tools/contracts/keybindings";

const ACTION_HREF_PATTERN = /^t3-action:([a-z0-9][a-z0-9-]*)$/;

/** The script id a `t3-action:<id>` href names, or null. */
export function parseProjectActionHref(href: string): string | null {
  const id = ACTION_HREF_PATTERN.exec(href)?.[1];
  return id && id.length <= MAX_SCRIPT_ID_LENGTH ? id : null;
}
