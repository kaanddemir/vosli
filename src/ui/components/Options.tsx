import type { ComponentChildren } from 'preact';

export interface Option<T extends string> {
  value: T;
  title: string;
  detail?: ComponentChildren;
}

/** A choice between a few outcomes in a dialog, each with what it means in a line below it. */
export function Options<T extends string>({ name, label, options, value, disabled = false, onChange }: { name: string; /** Read, not shown: the dialog's title asks already. */ label: string; options: readonly Option<T>[]; value: T | null; disabled?: boolean; onChange: (value: T) => void }) {
  return (
    <fieldset class="delete-options">
      <legend class="visually-hidden">{label}</legend>
      {options.map((option) => (
        <label key={option.value} class="check-row">
          <input type="radio" name={name} value={option.value} checked={value === option.value} disabled={disabled} onChange={() => onChange(option.value)} />
          <span class="row-text">
            <span class="row-title">{option.title}</span>
            {option.detail && <span class="row-detail">{option.detail}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
