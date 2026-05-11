"use client";

interface Step {
  label: string;
  completed: boolean;
  active: boolean;
}

interface Props {
  steps: Step[];
}

export function StepIndicator({ steps }: Props) {
  return (
    <div className="flex items-center gap-0">
      {steps.map((step, i) => (
        <div key={i} className="flex items-center">
          {/* Step circle + label */}
          <div className="flex items-center gap-2">
            <div
              className={`flex items-center justify-center w-7 h-7 rounded-full text-xs font-bold transition-colors ${
                step.completed
                  ? "bg-primary text-primary-foreground"
                  : step.active
                    ? "ring-2 ring-primary text-primary bg-transparent"
                    : "bg-muted text-muted-foreground"
              }`}
            >
              {step.completed ? (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="3.5 8.5 6.5 11.5 12.5 5.5" />
                </svg>
              ) : (
                i + 1
              )}
            </div>
            <span
              className={`text-sm whitespace-nowrap ${
                step.completed
                  ? "text-foreground font-medium"
                  : step.active
                    ? "text-foreground font-medium"
                    : "text-muted-foreground"
              }`}
            >
              {step.label}
            </span>
          </div>
          {/* Connector line */}
          {i < steps.length - 1 && (
            <div
              className={`w-8 h-0.5 mx-2 ${
                step.completed ? "bg-primary" : "bg-muted"
              }`}
            />
          )}
        </div>
      ))}
    </div>
  );
}
