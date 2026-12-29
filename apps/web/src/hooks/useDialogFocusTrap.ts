import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface DialogLayer {
  token: symbol;
  element: HTMLElement;
}

const dialogLayers: DialogLayer[] = [];
const backgroundState = new Map<HTMLElement, { inert: boolean; ariaHidden: string | null }>();

function restoreBackground() {
  backgroundState.forEach((state, element) => {
    element.inert = state.inert;
    element.toggleAttribute('inert', state.inert);
    if (state.ariaHidden === null) element.removeAttribute('aria-hidden');
    else element.setAttribute('aria-hidden', state.ariaHidden);
  });
  backgroundState.clear();
}

function hideBackgroundBehind(dialog: HTMLElement) {
  let branch: HTMLElement = dialog;
  let ancestor = branch.parentElement;
  while (ancestor) {
    [...ancestor.children].forEach((child) => {
      if (child === branch || !(child instanceof HTMLElement)) return;
      backgroundState.set(child, {
        inert: child.inert === true || child.hasAttribute('inert'),
        ariaHidden: child.getAttribute('aria-hidden'),
      });
      child.inert = true;
      child.setAttribute('inert', '');
      child.setAttribute('aria-hidden', 'true');
    });
    if (ancestor === document.body) break;
    branch = ancestor;
    ancestor = ancestor.parentElement;
  }
}

function syncDialogLayers() {
  restoreBackground();
  dialogLayers.forEach((layer, index) => {
    const isTopmost = index === dialogLayers.length - 1;
    layer.element.inert = !isTopmost;
    if (isTopmost) layer.element.removeAttribute('aria-hidden');
    else layer.element.setAttribute('aria-hidden', 'true');
  });
  const topmost = dialogLayers.at(-1)?.element;
  if (topmost) hideBackgroundBehind(topmost);
}

export function useDialogFocusTrap<T extends HTMLElement>(onClose: () => void, restoreFocusRef?: RefObject<boolean>) {
  const ref = useRef<T>(null);
  const onCloseRef = useRef(onClose);
  const restoreFocusStateRef = useRef(restoreFocusRef);

  useEffect(() => {
    onCloseRef.current = onClose;
    restoreFocusStateRef.current = restoreFocusRef;
  }, [onClose, restoreFocusRef]);

  useLayoutEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = ref.current;
    if (!dialog) return;
    const layerToken = Symbol('dialog-layer');
    dialogLayers.push({ token: layerToken, element: dialog });
    syncDialogLayers();
    const first = dialog.querySelector<HTMLElement>('[data-autofocus]') ?? dialog.querySelector<HTMLElement>(FOCUSABLE);
    requestAnimationFrame(() => first?.focus());

    const onKeyDown = (event: KeyboardEvent) => {
      if (dialogLayers.at(-1)?.token !== layerToken) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => !item.hidden);
      if (focusable.length === 0) return;
      const firstItem = focusable[0]!;
      const lastItem = focusable.at(-1)!;
      if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      const layerIndex = dialogLayers.findIndex((layer) => layer.token === layerToken);
      if (layerIndex >= 0) dialogLayers.splice(layerIndex, 1);
      syncDialogLayers();
      if (restoreFocusStateRef.current?.current !== false) {
        queueMicrotask(() => {
          requestAnimationFrame(() => {
            if (previous?.isConnected) previous.focus();
          });
        });
      }
    };
  }, []);

  return ref;
}
