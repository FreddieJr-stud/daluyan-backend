"use client";

import { useState, useEffect, useRef, type FormEvent } from "react";
import Image from "next/image";

const STORAGE_KEY = "daluyan_auth";
const CORRECT_PIN = process.env.NEXT_PUBLIC_PIN ?? "pel";

export function PinLock({ children }: { children: React.ReactNode }) {
  const [authed, setAuthed] = useState<boolean | null>(null); // null = loading
  const [pin, setPin] = useState("");
  const [error, setError] = useState(false);
  const [fadeOut, setFadeOut] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Check sessionStorage on mount
  useEffect(() => {
    if (typeof window !== "undefined") {
      setAuthed(sessionStorage.getItem(STORAGE_KEY) === "1");
    }
  }, []);

  // Auto-focus input
  useEffect(() => {
    if (authed === false) {
      inputRef.current?.focus();
    }
  }, [authed]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (pin === CORRECT_PIN) {
      sessionStorage.setItem(STORAGE_KEY, "1");
      setFadeOut(true);
      setTimeout(() => setAuthed(true), 600);
    } else {
      setError(true);
      setPin("");
      setTimeout(() => setError(false), 600);
    }
  };

  // Still checking sessionStorage
  if (authed === null) return null;

  // Already authenticated — render app
  if (authed) return <>{children}</>;

  // Not authenticated — lock screen only, do NOT mount children
  // (mounting children would trigger Recharts animations → infinite setState loop)
  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center bg-gradient-to-b from-slate-900 via-blue-950 to-black ${
        fadeOut ? "animate-[fadeOut_600ms_ease-in-out_forwards]" : ""
      }`}
    >
      {/* Animated ferry image */}
      <div className="flex flex-col items-center mb-8">
        <Image
          src="/dalaray.png"
          alt="M/B Dalaray"
          width={240}
          height={120}
          className="animate-[bob_2.5s_ease-in-out_infinite] drop-shadow-[0_0_12px_rgba(59,130,246,0.3)]"
          priority
        />
      </div>

      {/* Title */}
      <h1 className="text-4xl font-bold text-blue-400 tracking-tight mb-1">
        Daluyan
      </h1>
      <p className="text-blue-300/60 text-sm mb-10">E-Ferry Digital Shadow</p>

      {/* PIN form */}
      <form onSubmit={handleSubmit} className="flex flex-col items-center gap-3 w-56">
        <input
          ref={inputRef}
          type="password"
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          placeholder="Enter passcode"
          className={`w-full px-4 py-2.5 rounded-lg bg-white/10 border text-center text-white placeholder-blue-300/40 focus:outline-none focus:ring-2 focus:ring-blue-400/50 transition-all ${
            error
              ? "border-red-500 animate-[shake_300ms_ease-in-out]"
              : "border-blue-400/20"
          }`}
        />
        <button
          type="submit"
          className="w-full px-4 py-2.5 rounded-lg bg-blue-500 hover:bg-blue-600 text-white font-medium transition-colors"
        >
          Enter
        </button>
        <div className="h-5">
          {error && (
            <p className="text-red-400 text-sm">Incorrect passcode</p>
          )}
        </div>
      </form>
    </div>
  );
}
