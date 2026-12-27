import { useEffect, useState } from "react";
import { MAX_STEP } from "../core/doc";

/** Lets the field be empty while typing; only real numbers are applied. */
export function NumberField(props: {
  label: string;
  id?: string;
  value: number;
  onChange: (value: number) => void;
  onDone?: () => void;
}) {
  const { label, id, value, onChange, onDone } = props;
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <label>
      {label}
      <input
        id={id}
        type="number"
        min={0}
        max={MAX_STEP}
        value={text}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setText(e.target.value);
          if (e.target.value !== "") onChange(Number(e.target.value));
        }}
        onBlur={() => setText(String(value))}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== "Escape") return;
          e.currentTarget.blur();
          onDone?.();
        }}
      />
    </label>
  );
}
