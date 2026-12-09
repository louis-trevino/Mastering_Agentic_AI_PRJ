import { useEffect } from "react";

export interface ToastMessage {
  text: string;
  error?: boolean;
}

export default function Toast({ message, onDone }: { message: ToastMessage | null; onDone: () => void }) {
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(onDone, 3500);
    return () => clearTimeout(timer);
  }, [message, onDone]);

  if (!message) return null;
  return (
    <div className={`toast ${message.error ? "toast-error" : ""}`} role="status">
      {message.text}
    </div>
  );
}
