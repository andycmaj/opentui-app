// Toasts: a passing word (info, gone after its duration) and errors, which
// stay until dismissed with Esc, since one that fades on its own is often
// gone before it is read. Errors stack, oldest first: the toast shows the
// newest and how many wait under it, and each dismiss takes the newest. The
// same error again counts on the newest rather than stacking.

import {
  createMemo,
  createSignal,
  onCleanup,
  type Accessor,
  type ParentProps,
} from "solid-js";
import { createRequiredContext } from "./require-context";

export const ToastVariant = { info: "info", error: "error" } as const;
export type ToastVariant = (typeof ToastVariant)[keyof typeof ToastVariant];

export interface InfoToast {
  id: number;
  message: string;
  duration: number;
}

export interface ErrorToast {
  id: number;
  message: string;
  // How many times it was raised in a row (1 the first time).
  times: number;
}

// The single toast on top, in the shape of the old one-slot API.
export interface ToastMessage {
  id: number;
  message: string;
  duration: number;
  variant: ToastVariant;
}

export interface Toasts {
  info: Accessor<InfoToast | null>;
  // Oldest first: the last is the one shown, and the one dismissError takes.
  errors: Accessor<ErrorToast[]>;
  // The newest error, else the info toast. Kept for apps that render the
  // single slot themselves.
  toast: Accessor<ToastMessage | null>;
  // `duration` is the info toast's; an error ignores it.
  showToast: (
    message: string,
    duration?: number,
    variant?: ToastVariant,
  ) => void;
  // The newest error; false when none is up.
  dismissError: () => boolean;
  clearToast: () => void;
  dispose: () => void;
}

export type ToastContextValue = Toasts;

const INFO_MS = 2000;
// Past this many the oldest go: a loop raising errors must not grow it forever.
export const MAX_ERRORS = 20;

export function createToasts(): Toasts {
  const [info, setInfo] = createSignal<InfoToast | null>(null);
  const [errors, setErrors] = createSignal<ErrorToast[]>([]);
  let nextId = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stopTimer = (): void => {
    if (timer) {
      clearTimeout(timer);
    }
    timer = null;
  };

  const showToast = (
    message: string,
    duration = INFO_MS,
    variant: ToastVariant = ToastVariant.info,
  ): void => {
    const id = ++nextId;
    if (variant === ToastVariant.error) {
      setErrors((list) => {
        const top = list[list.length - 1];
        if (top?.message === message) {
          return [...list.slice(0, -1), { ...top, id, times: top.times + 1 }];
        }
        return [...list, { id, message, times: 1 }].slice(-MAX_ERRORS);
      });
      return;
    }
    stopTimer();
    setInfo({ id, message, duration });
    // Guard on the id so a stale timer never clears a newer toast.
    timer = setTimeout(() => {
      setInfo((now) => (now?.id === id ? null : now));
      timer = null;
    }, duration);
  };

  const dismissError = (): boolean => {
    if (errors().length === 0) {
      return false;
    }
    setErrors((list) => list.slice(0, -1));
    return true;
  };

  const clearToast = (): void => {
    stopTimer();
    setInfo(null);
    setErrors([]);
  };

  const toast = createMemo((): ToastMessage | null => {
    const error = errors().at(-1);
    if (error) {
      return {
        id: error.id,
        message: error.message,
        duration: 0,
        variant: ToastVariant.error,
      };
    }
    const now = info();
    return now ? { ...now, variant: ToastVariant.info } : null;
  });

  return {
    info,
    errors,
    toast,
    showToast,
    dismissError,
    clearToast,
    dispose: stopTimer,
  };
}

const [ToastContext, useToast] = createRequiredContext<Toasts>("Toast");

export { useToast };

export function ToastProvider(props: ParentProps) {
  const toasts = createToasts();
  onCleanup(toasts.dispose);
  return (
    <ToastContext.Provider value={toasts}>
      {props.children}
    </ToastContext.Provider>
  );
}
