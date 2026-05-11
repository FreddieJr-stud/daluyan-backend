"use client";

interface Props {
  visible: boolean;
  message: string;
  description?: string;
}

export function CalloutBanner({ visible, message, description }: Props) {
  if (!visible) return null;

  return (
    <div className="border-l-4 border-primary bg-primary/5 rounded-r-lg px-4 py-3">
      <p className="text-sm font-medium">{message}</p>
      {description && (
        <p className="text-xs text-muted-foreground mt-0.5">{description}</p>
      )}
    </div>
  );
}
