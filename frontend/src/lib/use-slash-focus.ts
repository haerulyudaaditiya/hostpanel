import { useEffect, type RefObject } from "react";

/** Focuses a search input when the user presses `/` outside editable fields. */
export function useSlashFocus(inputRef: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) {
        return;
      }
      const input = inputRef.current;
      if (!input || input.disabled || input.offsetParent === null) {
        return;
      }
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [cmdk-root]') !== null) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          target.isContentEditable ||
          target.closest('[contenteditable="true"], [contenteditable=""], .cm-editor, .cm-content') !== null
        ) {
          return;
        }
      }
      event.preventDefault();
      input.focus();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [inputRef]);
}
