export function BudgetProgressBar({ percent, label, over = false }: {
  percent: number;
  label: string;
  over?: boolean;
}) {
  const displayed = Math.max(0, Math.min(100, percent));
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={displayed}
      aria-valuetext={`${Math.round(percent)}%`}
      className="h-2 overflow-hidden rounded-full bg-surface-secondary"
    >
      <div className={`h-full rounded-full ${over ? "bg-danger" : "bg-primary"}`} style={{ width: `${displayed}%` }} />
    </div>
  );
}
