import { runAppleScript } from "./applescript.js";

export const EVENT_NOT_FOUND = "@@EVENT_NOT_FOUND@@";

/**
 * Find a Calendar.app event by its uid (iCal unique_identifier) across all calendars,
 * then execute an action script that has `foundEvent` and `foundCalendar` in scope.
 *
 * The action script should return a string result or "" on success.
 * Returns EVENT_NOT_FOUND sentinel if no event matches.
 */
export async function findEventAndAct(opts: {
  uid: string;
  actionScript: string;
  extraArgs?: Record<string, string>;
  timeoutMs?: number;
}): Promise<string> {
  const { uid, actionScript, extraArgs = {}, timeoutMs } = opts;

  const script = `
  tell application "Calendar"
    set foundEvent to missing value
    set foundCalendar to missing value
    repeat with c in every calendar
      try
        set matching to (every event of c whose uid = theUid)
        if (count of matching) > 0 then
          set foundEvent to item 1 of matching
          set foundCalendar to c
          exit repeat
        end if
      end try
    end repeat
    if foundEvent is missing value then
      return "${EVENT_NOT_FOUND}"
    end if
    ${actionScript}
  end tell
  `;

  return runAppleScript({
    script,
    args: { theUid: uid, ...extraArgs },
    ...(timeoutMs !== undefined && { timeoutMs }),
  });
}
