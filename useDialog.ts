import { useLayoutEffect, useRef } from "react";

// Close before React detaches the dialog so the browser restores opener focus.
export function useDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Mobile keyboards can shrink only the visual viewport, leaving dvh intact.
    const viewport = window.visualViewport;
    function fit() {
      if (!viewport) return;
      const clipped = viewport.height < innerHeight - 1;
      dialog.style.maxHeight = clipped ? viewport.height * 0.9 + "px" : "";
      dialog.style.top = clipped ? viewport.offsetTop + "px" : "";
      dialog.style.bottom = clipped
        ? Math.max(0, innerHeight - viewport.height - viewport.offsetTop) + "px"
        : "";
      dialog.classList.toggle("compact", viewport.height < 430);
    }
    fit();
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    return () => {
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      dialog.close();
      document.body.style.overflow = old;
    };
  }, []);
  return ref;
}
