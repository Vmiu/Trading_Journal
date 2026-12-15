type Comparison = {
  available: boolean;
  reason?: string;
  quantity?: string | null;
  difference?: string | null;
  status?: string;
};
export type Revision<T> = {
  revision: number;
  recorded_at: string;
  basis: string;
  fact: T;
  comparisons?: Comparison[];
};
export type SnapshotRecord<T> = { id: string; revisions: Revision<T>[] };
export const shown = (value: string | null | undefined) =>
  value ?? "Not reported";
const pattern = "[0-9]{1,18}(\\.[0-9]{1,8})?";
export function Field({
  label,
  value,
  onChange,
  type = "text",
  required = false,
  money = false,
}: {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
  type?: string;
  required?: boolean;
  money?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        aria-label={label}
        value={value ?? ""}
        type={type}
        required={required}
        maxLength={type === "date" ? undefined : 2000}
        pattern={money ? pattern : undefined}
        inputMode={money ? "decimal" : undefined}
        onChange={(e) => onChange(e.target.value || null)}
      />
    </label>
  );
}
export function Details({
  values,
}: {
  values: [string, string | null | undefined][];
}) {
  return (
    <dl className="details">
      {values.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{shown(value)}</dd>
        </div>
      ))}
    </dl>
  );
}
