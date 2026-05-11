"use client";

import Image from "next/image";

interface Props {
  size?: "sm" | "lg";
  message?: string;
}

export function FerryLoader({ size = "sm", message }: Props) {
  const isLarge = size === "lg";

  return (
    <div
      className={`flex flex-col items-center justify-center gap-2 ${
        isLarge ? "py-12" : "py-1"
      }`}
    >
      <Image
        src="/dalaray.png"
        alt="M/B Dalaray"
        width={isLarge ? 120 : 48}
        height={isLarge ? 60 : 24}
        className="animate-[bob_2s_ease-in-out_infinite]"
      />

      {message && (
        <p
          className={`text-muted-foreground ${isLarge ? "text-sm" : "text-xs"}`}
        >
          {message}
        </p>
      )}
    </div>
  );
}
